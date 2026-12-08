import crypto from 'node:crypto';
import ical, { type CalendarResponse, type ParameterValue, type VEvent } from 'node-ical';
import type { calendar_v3 } from 'googleapis';
import type {
  Appointment,
  CalendarSyncStatus,
  ClinicProfile,
  ExternalBusySlot,
} from '../src/types.ts';
import {
  CLINIC_TIME_ZONE,
  formatUtcAsClinicLocal,
  zonedLocalToUtcMs,
} from '../src/utils/scheduling.ts';

/* -------------------------------------------------------------------------- */
/*  Leitura de horários ocupados a partir de um link .ics externo             */
/* -------------------------------------------------------------------------- */

const ICS_CACHE_TTL_MS = 2 * 60 * 1000;
const ICS_FETCH_TIMEOUT_MS = 5000;
const ICS_MAX_BYTES = 5 * 1024 * 1024;
const MAX_BUSY_SLOTS = 2000;
const BEAUTYFLOW_EVENT_PREFIX = '[BeautyFlow]';

interface CachedCalendar {
  fetchedAt: number;
  data: CalendarResponse;
}

const icsCache = new Map<string, CachedCalendar>();
const icsInFlight = new Map<string, Promise<CalendarResponse>>();

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    return true;
  }
  if (host.includes(':')) {
    return host === '::1' || host === '::' || /^(fc|fd|fe80|::ffff:)/.test(host);
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/**
 * Normaliza um link de agenda (aceita webcal://) e rejeita protocolos ou anfitriões não públicos.
 */
export function normalizeIcsUrl(raw: string | undefined | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const withProtocol = trimmed.replace(/^webcals?:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (isPrivateHostname(parsed.hostname)) return null;
  return parsed.toString();
}

async function downloadCalendar(url: string): Promise<CalendarResponse> {
  const res = await fetch(url, {
    headers: { Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5' },
    redirect: 'follow',
    signal: AbortSignal.timeout(ICS_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Agenda externa respondeu HTTP ${res.status}.`);
  }
  const declaredLength = Number(res.headers.get('content-length') ?? 0);
  if (declaredLength > ICS_MAX_BYTES) {
    throw new Error('Ficheiro .ics demasiado grande.');
  }
  const body = await res.text();
  if (body.length > ICS_MAX_BYTES) {
    throw new Error('Ficheiro .ics demasiado grande.');
  }
  if (!body.includes('BEGIN:VCALENDAR')) {
    throw new Error('O link indicado não devolveu um ficheiro .ics válido.');
  }
  return ical.sync.parseICS(body);
}

async function loadCalendar(url: string): Promise<CalendarResponse> {
  const cached = icsCache.get(url);
  if (cached && Date.now() - cached.fetchedAt < ICS_CACHE_TTL_MS) {
    return cached.data;
  }

  const pending = icsInFlight.get(url);
  if (pending) return pending;

  const request = downloadCalendar(url)
    .then((data) => {
      icsCache.set(url, { fetchedAt: Date.now(), data });
      return data;
    })
    .catch((error) => {
      // Com a agenda externa em baixo, usa a última cópia conhecida em vez de falhar.
      if (cached) {
        console.warn(
          '[Calendar Sync] Falha ao atualizar .ics externo; a usar cópia em cache:',
          error instanceof Error ? error.message : error
        );
        return cached.data;
      }
      throw error;
    })
    .finally(() => {
      icsInFlight.delete(url);
    });

  icsInFlight.set(url, request);
  return request;
}

function parameterText(value: ParameterValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  return typeof value.val === 'string' ? value.val : String(value.val ?? '');
}

function addDaysToDateString(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function toDate(value: Date | string): Date {
  if (value instanceof Date) return value;
  const asLocalDate = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? zonedLocalToUtcMs(value, '00:00')
    : Date.parse(value);
  return new Date(asLocalDate ?? Number.NaN);
}

function isEventFree(event: Pick<VEvent, 'status' | 'transparency'>): boolean {
  return event.status === 'CANCELLED' || event.transparency === 'TRANSPARENT';
}

/**
 * Lê o .ics externo da clínica e devolve os intervalos ocupados (incluindo ocorrências de
 * eventos recorrentes) entre `startDate` e `endDate`. Datas "AAAA-MM-DD" são interpretadas
 * em hora de Lisboa. Nunca lança erro: com o .ics indisponível devolve uma lista vazia,
 * para não bloquear o atendimento no WhatsApp.
 */
export async function getExternalBusySlots(
  icsUrl: string | undefined | null,
  startDate: Date | string,
  endDate: Date | string
): Promise<ExternalBusySlot[]> {
  const url = normalizeIcsUrl(icsUrl);
  if (!url) {
    if (icsUrl?.trim()) {
      console.warn('[Calendar Sync] Link .ics externo inválido ou não permitido; ignorado.');
    }
    return [];
  }

  const from = toDate(startDate);
  const to = toDate(endDate);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from) {
    return [];
  }

  let data: CalendarResponse;
  try {
    data = await loadCalendar(url);
  } catch (error) {
    console.warn(
      '[Calendar Sync] Não foi possível ler o .ics externo:',
      error instanceof Error ? error.message : error
    );
    return [];
  }

  const fromMs = from.getTime();
  const toMs = to.getTime();
  const slots: ExternalBusySlot[] = [];

  for (const component of Object.values(data)) {
    if (!component || typeof component !== 'object' || component.type !== 'VEVENT') continue;
    const event = component as VEvent;
    // As alterações pontuais (RECURRENCE-ID) já são aplicadas na expansão do evento base.
    if (event.recurrenceid || !event.start || isEventFree(event)) continue;

    let instances: ReturnType<typeof ical.expandRecurringEvent>;
    try {
      instances = ical.expandRecurringEvent(event, {
        from,
        to,
        expandOngoing: true,
      });
    } catch (error) {
      console.warn(
        `[Calendar Sync] Evento ${event.uid} ignorado:`,
        error instanceof Error ? error.message : error
      );
      continue;
    }

    for (const instance of instances) {
      if (isEventFree(instance.event)) continue;
      const summary = parameterText(instance.summary ?? instance.event.summary).trim();
      // Eventos escritos pelo próprio BeautyFlow já contam como marcações internas.
      if (summary.startsWith(BEAUTYFLOW_EVENT_PREFIX)) continue;

      let startMs: number | null;
      let endMs: number | null;
      if (instance.isFullDay) {
        const startDay = formatUtcAsClinicLocal(
          instance.start.getTime(),
          instance.start.tz || CLINIC_TIME_ZONE
        ).date;
        const spanDays = instance.end
          ? Math.max(1, Math.round((instance.end.getTime() - instance.start.getTime()) / 86_400_000))
          : 1;
        startMs = zonedLocalToUtcMs(startDay, '00:00');
        endMs = zonedLocalToUtcMs(addDaysToDateString(startDay, spanDays), '00:00');
      } else {
        startMs = instance.start.getTime();
        endMs = instance.end ? instance.end.getTime() : startMs;
      }

      if (startMs === null || endMs === null || endMs <= startMs) continue;
      if (endMs <= fromMs || startMs >= toMs) continue;

      slots.push({
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
        summary: summary || 'Ocupado',
      });
      if (slots.length >= MAX_BUSY_SLOTS) break;
    }
    if (slots.length >= MAX_BUSY_SLOTS) break;
  }

  return slots.sort((a, b) => a.start.localeCompare(b.start));
}

/* -------------------------------------------------------------------------- */
/*  Escrita na Google Agenda da clínica (Service Account)                     */
/* -------------------------------------------------------------------------- */

interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
}

let parsedCredentials: { raw: string; value: ServiceAccountCredentials | null } | null = null;
let calendarClient: { raw: string; client: Promise<calendar_v3.Calendar> } | null = null;

function getServiceAccountCredentials(): ServiceAccountCredentials | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() ?? '';
  if (!raw) return null;
  if (parsedCredentials?.raw === raw) return parsedCredentials.value;

  let value: ServiceAccountCredentials | null = null;
  try {
    const json = JSON.parse(raw) as Partial<ServiceAccountCredentials>;
    if (typeof json.client_email === 'string' && typeof json.private_key === 'string') {
      value = {
        client_email: json.client_email,
        private_key: json.private_key.replace(/\\n/g, '\n'),
      };
    }
  } catch {
    value = null;
  }
  if (!value) {
    console.warn(
      '[Calendar Sync] GOOGLE_SERVICE_ACCOUNT_JSON inválido: faltam client_email/private_key ou o JSON está mal formado.'
    );
  }
  parsedCredentials = { raw, value };
  return value;
}

export function getCalendarSyncStatus(): CalendarSyncStatus {
  const credentials = getServiceAccountCredentials();
  return {
    googleWriteConfigured: Boolean(credentials),
    serviceAccountEmail: credentials?.client_email,
  };
}

async function getCalendarClient(credentials: ServiceAccountCredentials): Promise<calendar_v3.Calendar> {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() ?? '';
  if (calendarClient?.raw === raw) return calendarClient.client;
  const client = import('googleapis').then(({ google }) => {
    const auth = new google.auth.JWT({
      email: credentials.client_email,
      key: credentials.private_key,
      scopes: ['https://www.googleapis.com/auth/calendar.events'],
    });
    return google.calendar({ version: 'v3', auth });
  });
  calendarClient = { raw, client };
  client.catch(() => {
    if (calendarClient?.client === client) calendarClient = null;
  });
  return client;
}

/**
 * ID determinístico do evento Google (base32hex: 0-9 e a-v). Dois cliques em "Confirmar"
 * geram o mesmo ID e a Google rejeita o segundo insert com 409 em vez de duplicar o evento.
 */
export function googleEventIdForAppointment(clinicId: string, appointmentId: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${clinicId}:${appointmentId}`)
    .digest('hex');
  return `bf${digest.slice(0, 40)}`;
}

function formatClientPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits ? `+${digits}` : '';
}

function appointmentWindow(appointment: Appointment): { startMs: number; endMs: number } | null {
  const startMs = zonedLocalToUtcMs(appointment.date, appointment.time);
  if (startMs === null) return null;
  const duration =
    Number.isFinite(appointment.durationMinutes) && appointment.durationMinutes > 0
      ? appointment.durationMinutes
      : 60;
  return { startMs, endMs: startMs + duration * 60_000 };
}

function appointmentTitle(appointment: Appointment): string {
  return `${BEAUTYFLOW_EVENT_PREFIX} ${appointment.serviceName} — ${appointment.clientName}`;
}

function appointmentDescription(appointment: Appointment): string {
  return [
    `Cliente: ${appointment.clientName}`,
    `Telemóvel: ${formatClientPhone(appointment.clientPhone) || '—'}`,
    `Serviço: ${appointment.serviceName}`,
    appointment.notes?.trim() ? `Notas: ${appointment.notes.trim()}` : '',
    `Origem: ${appointment.origin}`,
    `Marcação BeautyFlow: ${appointment.id}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildGoogleEventBody(
  clinic: ClinicProfile,
  appointment: Appointment
): calendar_v3.Schema$Event | null {
  const window = appointmentWindow(appointment);
  if (!window) return null;
  const toLocal = (ms: number) => {
    const local = formatUtcAsClinicLocal(ms);
    return `${local.date}T${local.time}:00`;
  };
  return {
    summary: appointmentTitle(appointment),
    description: appointmentDescription(appointment),
    location: clinic.address?.trim() || undefined,
    start: { dateTime: toLocal(window.startMs), timeZone: CLINIC_TIME_ZONE },
    end: { dateTime: toLocal(window.endMs), timeZone: CLINIC_TIME_ZONE },
    status: 'confirmed',
    extendedProperties: {
      private: { beautyflowAppointmentId: appointment.id },
    },
  };
}

function googleErrorCode(error: unknown): number | undefined {
  const candidate = error as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  const code = Number(candidate?.code ?? candidate?.status ?? candidate?.response?.status);
  return Number.isFinite(code) ? code : undefined;
}

function googleErrorMessage(error: unknown): string {
  const code = googleErrorCode(error);
  if (code === 403 || code === 404) {
    const status = getCalendarSyncStatus();
    return `Sem acesso à Google Agenda indicada. Partilhe a agenda com ${
      status.serviceAccountEmail ?? 'a Service Account'
    } com a permissão "Fazer alterações a eventos".`;
  }
  return error instanceof Error ? error.message : 'Erro desconhecido na Google Calendar API.';
}

export type CalendarWriteStatus =
  | 'created'
  | 'updated'
  | 'deleted'
  | 'already_synced'
  | 'skipped'
  | 'error';

export interface CalendarWriteResult {
  status: CalendarWriteStatus;
  eventId?: string;
  message: string;
}

function resolveGoogleTarget(
  clinic: ClinicProfile
): { calendarId: string; credentials: ServiceAccountCredentials } | CalendarWriteResult {
  const calendarId = clinic.googleCalendarId?.trim();
  if (!calendarId) {
    return { status: 'skipped', message: 'Google Calendar ID da clínica não configurado.' };
  }
  const credentials = getServiceAccountCredentials();
  if (!credentials) {
    return {
      status: 'skipped',
      message: 'GOOGLE_SERVICE_ACCOUNT_JSON não está configurado no servidor.',
    };
  }
  return { calendarId, credentials };
}

/**
 * Cria o evento da marcação confirmada na Google Agenda da clínica. Se a marcação já tiver
 * `externalEventId`, não volta a criar. Se o ID determinístico já existir na Google (duplo
 * clique, ou reconfirmação depois de um cancelamento), o evento existente é reativado.
 */
export async function upsertConfirmedAppointmentEvent(
  clinicId: string,
  clinic: ClinicProfile,
  appointment: Appointment
): Promise<CalendarWriteResult> {
  if (appointment.externalEventId) {
    return {
      status: 'already_synced',
      eventId: appointment.externalEventId,
      message: 'A marcação já existe na Google Agenda.',
    };
  }
  const target = resolveGoogleTarget(clinic);
  if ('status' in target) return target;

  const requestBody = buildGoogleEventBody(clinic, appointment);
  if (!requestBody) {
    return { status: 'error', message: 'Data ou hora da marcação inválida.' };
  }

  const eventId = googleEventIdForAppointment(clinicId, appointment.id);
  try {
    const calendar = await getCalendarClient(target.credentials);
    try {
      await calendar.events.insert({
        calendarId: target.calendarId,
        requestBody: { ...requestBody, id: eventId },
      });
      return { status: 'created', eventId, message: 'Evento criado na Google Agenda da clínica.' };
    } catch (error) {
      if (googleErrorCode(error) !== 409) throw error;
      await calendar.events.update({
        calendarId: target.calendarId,
        eventId,
        requestBody,
      });
      return { status: 'updated', eventId, message: 'Evento já existente na Google Agenda atualizado.' };
    }
  } catch (error) {
    const message = googleErrorMessage(error);
    console.warn(`[Calendar Sync] Falha ao gravar marcação ${appointment.id} na Google Agenda:`, message);
    return { status: 'error', message };
  }
}

/** Atualiza data/hora/dados do evento Google de uma marcação confirmada. */
export async function updateAppointmentEvent(
  clinic: ClinicProfile,
  appointment: Appointment
): Promise<CalendarWriteResult> {
  if (!appointment.externalEventId) {
    return { status: 'skipped', message: 'A marcação não tem evento na Google Agenda.' };
  }
  const target = resolveGoogleTarget(clinic);
  if ('status' in target) return target;
  const requestBody = buildGoogleEventBody(clinic, appointment);
  if (!requestBody) {
    return { status: 'error', message: 'Data ou hora da marcação inválida.' };
  }
  try {
    const calendar = await getCalendarClient(target.credentials);
    await calendar.events.patch({
      calendarId: target.calendarId,
      eventId: appointment.externalEventId,
      requestBody,
    });
    return {
      status: 'updated',
      eventId: appointment.externalEventId,
      message: 'Evento atualizado na Google Agenda da clínica.',
    };
  } catch (error) {
    const message = googleErrorMessage(error);
    console.warn(`[Calendar Sync] Falha ao atualizar evento da marcação ${appointment.id}:`, message);
    return { status: 'error', message };
  }
}

/** Apaga o evento Google de uma marcação cancelada ou removida no painel. */
export async function deleteAppointmentEvent(
  clinic: ClinicProfile,
  appointment: Appointment
): Promise<CalendarWriteResult> {
  if (!appointment.externalEventId) {
    return { status: 'skipped', message: 'A marcação não tem evento na Google Agenda.' };
  }
  const target = resolveGoogleTarget(clinic);
  if ('status' in target) return target;
  try {
    const calendar = await getCalendarClient(target.credentials);
    await calendar.events.delete({
      calendarId: target.calendarId,
      eventId: appointment.externalEventId,
    });
    return { status: 'deleted', message: 'Evento removido da Google Agenda da clínica.' };
  } catch (error) {
    const code = googleErrorCode(error);
    if (code === 404 || code === 410) {
      return { status: 'deleted', message: 'O evento já não existia na Google Agenda.' };
    }
    const message = googleErrorMessage(error);
    console.warn(`[Calendar Sync] Falha ao apagar evento da marcação ${appointment.id}:`, message);
    return { status: 'error', message };
  }
}

/* -------------------------------------------------------------------------- */
/*  Feed .ics de saída do BeautyFlow                                          */
/* -------------------------------------------------------------------------- */

export function generateCalendarFeedToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function calendarFeedTokenMatches(expected: string | undefined, provided: unknown): boolean {
  if (!expected || typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Dobra linhas com mais de 75 octetos (RFC 5545 §3.1) sem partir caracteres UTF-8. */
function foldIcsLine(line: string): string {
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const char of line) {
    const charBytes = Buffer.byteLength(char);
    const limit = parts.length === 0 ? 75 : 74;
    if (currentBytes + charBytes > limit) {
      parts.push(current);
      current = '';
      currentBytes = 0;
    }
    current += char;
    currentBytes += charBytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function formatIcsUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

const FEED_STATUSES = new Set<Appointment['status']>(['Confirmado', 'Concluído']);

export function buildClinicIcsFeed(
  clinicId: string,
  clinic: ClinicProfile,
  appointments: Appointment[]
): string {
  const now = formatIcsUtc(Date.now());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BeautyFlow//Agenda da Clinica//PT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(`BeautyFlow — ${clinic.name || 'Clínica'}`)}`,
    `X-WR-TIMEZONE:${CLINIC_TIME_ZONE}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
    'X-PUBLISHED-TTL:PT15M',
  ];

  for (const appointment of appointments) {
    if (!FEED_STATUSES.has(appointment.status)) continue;
    const window = appointmentWindow(appointment);
    if (!window) continue;
    const createdMs = Date.parse(appointment.createdAt);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeIcsText(`${appointment.id}.${clinicId}@beautyflow`)}`,
      `DTSTAMP:${Number.isFinite(createdMs) ? formatIcsUtc(createdMs) : now}`,
      `DTSTART:${formatIcsUtc(window.startMs)}`,
      `DTEND:${formatIcsUtc(window.endMs)}`,
      `SUMMARY:${escapeIcsText(appointmentTitle(appointment))}`,
      `DESCRIPTION:${escapeIcsText(appointmentDescription(appointment))}`,
      ...(clinic.address?.trim() ? [`LOCATION:${escapeIcsText(clinic.address.trim())}`] : []),
      'STATUS:CONFIRMED',
      'TRANSP:OPAQUE',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}
