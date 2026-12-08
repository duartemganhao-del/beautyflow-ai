import type {
  Appointment,
  ClinicProfile,
  DayKey,
  ExternalBusySlot,
  ServiceItem,
} from '../types.ts';

export const CLINIC_TIME_ZONE = 'Europe/Lisbon';

const zonedFormatterCache = new Map<string, Intl.DateTimeFormat>();

function zonedFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = zonedFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    zonedFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

/** Componentes de data/hora de um instante UTC vistos num fuso horário. */
export function getZonedParts(
  utcMs: number,
  timeZone = CLINIC_TIME_ZONE
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts: Record<string, number> = {};
  for (const part of zonedFormatter(timeZone).formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

function timeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = getZonedParts(utcMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * Converte uma data (AAAA-MM-DD) e hora (HH:MM) locais da clínica no instante UTC correspondente.
 */
export function zonedLocalToUtcMs(
  dateStr: string,
  timeStr = '00:00',
  timeZone = CLINIC_TIME_ZONE
): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const minutes = parseTimeToMinutes(timeStr);
  if (!dateMatch || minutes === null || !getDayKeyFromDate(dateStr)) return null;
  const guess = Date.UTC(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    Math.floor(minutes / 60),
    minutes % 60
  );
  const firstOffset = timeZoneOffsetMs(guess, timeZone);
  let utc = guess - firstOffset;
  const secondOffset = timeZoneOffsetMs(utc, timeZone);
  if (secondOffset !== firstOffset) utc = guess - secondOffset;
  return utc;
}

/** Formata um instante UTC como "AAAA-MM-DD HH:MM" no fuso da clínica. */
export function formatUtcAsClinicLocal(
  utcMs: number,
  timeZone = CLINIC_TIME_ZONE
): { date: string; time: string } {
  const p = getZonedParts(utcMs, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    time: `${pad(p.hour)}:${pad(p.minute)}`,
  };
}

/**
 * Devolve o primeiro intervalo ocupado da agenda externa que se sobrepõe ao horário pedido.
 */
export function findExternalBusyConflict(
  busySlots: ExternalBusySlot[] | undefined,
  dateStr: string,
  timeStr: string,
  durationMinutes: number
): ExternalBusySlot | undefined {
  if (!busySlots || busySlots.length === 0) return undefined;
  const start = zonedLocalToUtcMs(dateStr, timeStr);
  if (start === null) return undefined;
  const end = start + Math.max(1, durationMinutes || 60) * 60_000;
  return busySlots.find((slot) => {
    const slotStart = Date.parse(slot.start);
    const slotEnd = Date.parse(slot.end);
    if (!Number.isFinite(slotStart) || !Number.isFinite(slotEnd)) return false;
    return start < slotEnd && end > slotStart;
  });
}

const JS_DAY_TO_KEY: DayKey[] = [
  'domingo',
  'segunda',
  'terca',
  'quarta',
  'quinta',
  'sexta',
  'sabado',
];

export function parseTimeToMinutes(timeStr: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(timeStr.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

export function formatMinutesToTime(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getDayKeyFromDate(dateStr: string): DayKey | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return JS_DAY_TO_KEY[dt.getUTCDay()] ?? null;
}

export function findMatchingService(
  clinic: ClinicProfile,
  query: string
): ServiceItem | undefined {
  const normalized = normalizeText(query);
  if (!normalized) return undefined;

  // Exact or substring match first
  const direct = clinic.services.find((s) => {
    const sNorm = normalizeText(s.name);
    return sNorm === normalized || sNorm.includes(normalized) || normalized.includes(sNorm);
  });
  if (direct) return direct;

  // Keyword scoring match
  const tokens = normalized
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !['com', 'para', 'uma', 'dos', 'das'].includes(t));

  let bestService: ServiceItem | undefined;
  let bestScore = 0;

  for (const service of clinic.services) {
    const haystack = normalizeText(`${service.name} ${service.category} ${service.description}`);
    let score = 0;
    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestService = service;
    }
  }

  return bestScore >= 1 ? bestService : undefined;
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function isWithinClinicHours(
  clinic: ClinicProfile,
  dateStr: string,
  timeStr: string,
  durationMinutes = 30
): { valid: boolean; reason?: string } {
  const dayKey = getDayKeyFromDate(dateStr);
  if (!dayKey) {
    return {
      valid: false,
      reason: 'A data indicada não está num formato válido (AAAA-MM-DD).',
    };
  }

  const daySchedule = clinic.schedule.find((d) => d.dayKey === dayKey);
  if (!daySchedule) {
    return {
      valid: false,
      reason: 'Não foi possível validar o horário para o dia selecionado.',
    };
  }

  if (daySchedule.closed) {
    return {
      valid: false,
      reason: `A clínica encontra-se encerrada ao ${daySchedule.label.toLowerCase()}.`,
    };
  }

  const startMin = parseTimeToMinutes(timeStr);
  const openMin = parseTimeToMinutes(daySchedule.open);
  const closeMin = parseTimeToMinutes(daySchedule.close);

  if (startMin === null) {
    return {
      valid: false,
      reason: 'A hora indicada não é válida (utilize o formato HH:MM).',
    };
  }

  if (openMin === null || closeMin === null) {
    return {
      valid: false,
      reason: 'O horário configurado para este dia é inválido.',
    };
  }

  if (startMin < openMin) {
    return {
      valid: false,
      reason: `Às ${timeStr} ainda não estamos abertos. À ${daySchedule.label.toLowerCase()} abrimos às ${daySchedule.open}.`,
    };
  }

  if (startMin + durationMinutes > closeMin) {
    return {
      valid: false,
      reason: `O tratamento selecionado tem duração de ${durationMinutes} min e terminaria após o fecho às ${daySchedule.close} (${daySchedule.label}).`,
    };
  }

  return { valid: true };
}

export function hasAppointmentConflict(
  appointments: Appointment[],
  dateStr: string,
  timeStr: string,
  serviceName: string,
  excludeId?: string
): Appointment | undefined {
  const normalizedTargetService = normalizeText(serviceName);
  const targetStart = parseTimeToMinutes(timeStr);

  return appointments.find((apt) => {
    if (excludeId && apt.id === excludeId) return false;
    if (apt.status === 'Cancelado') return false;
    if (apt.date !== dateStr) return false;

    const sameTime = apt.time === timeStr;
    const sameService =
      normalizeText(apt.serviceName) === normalizedTargetService ||
      normalizeText(apt.serviceName).includes(normalizedTargetService) ||
      normalizedTargetService.includes(normalizeText(apt.serviceName));

    if (sameTime && sameService) return true;

    // Also check exact same slot time collision on overlapping duration for the same service
    if (sameService && targetStart !== null) {
      const existingStart = parseTimeToMinutes(apt.time);
      if (existingStart !== null) {
        const existingEnd = existingStart + apt.durationMinutes;
        if (targetStart >= existingStart && targetStart < existingEnd) {
          return true;
        }
      }
    }

    return false;
  });
}

export interface BookingValidationInput {
  serviceName: string;
  date: string;
  time: string;
  clientName: string;
  clientPhone: string;
}

export function validateBookingRequest(
  clinic: ClinicProfile,
  appointments: Appointment[],
  input: BookingValidationInput,
  externalBusySlots?: ExternalBusySlot[]
): {
  valid: boolean;
  error?: string;
  matchedService?: ServiceItem;
} {
  if (!input.clientName.trim() || input.clientName.trim().length < 2) {
    return {
      valid: false,
      error: 'Por favor, indique o nome completo do cliente.',
    };
  }

  const digits = input.clientPhone.replace(/\D/g, '');
  if (digits.length < 9) {
    return {
      valid: false,
      error: 'Por favor, indique um número de telemóvel válido (mínimo 9 dígitos).',
    };
  }

  const matchedService = findMatchingService(clinic, input.serviceName);
  if (!matchedService) {
    return {
      valid: false,
      error: `O serviço "${input.serviceName}" não consta no catálogo atual da clínica.`,
    };
  }

  const hoursCheck = isWithinClinicHours(
    clinic,
    input.date,
    input.time,
    matchedService.durationMinutes
  );
  if (!hoursCheck.valid) {
    return {
      valid: false,
      error: hoursCheck.reason,
      matchedService,
    };
  }

  const conflict = hasAppointmentConflict(
    appointments,
    input.date,
    input.time,
    matchedService.name
  );
  if (conflict) {
    return {
      valid: false,
      error: `Já existe uma marcação (${conflict.status}) para ${matchedService.name} no dia ${input.date} às ${conflict.time}. Por favor, escolha outro horário.`,
      matchedService,
    };
  }

  const externalConflict = findExternalBusyConflict(
    externalBusySlots,
    input.date,
    input.time,
    matchedService.durationMinutes
  );
  if (externalConflict) {
    const from = formatUtcAsClinicLocal(Date.parse(externalConflict.start));
    const to = formatUtcAsClinicLocal(Date.parse(externalConflict.end));
    const range =
      from.date === input.date && to.date === input.date
        ? `entre as ${from.time} e as ${to.time}`
        : 'nesse período';
    return {
      valid: false,
      error: `A agenda da clínica já está ocupada no dia ${input.date} ${range}. Por favor, escolha outro horário.`,
      matchedService,
    };
  }

  return {
    valid: true,
    matchedService,
  };
}

export function resolveUpcomingWeekdayDate(
  weekdayText: string,
  referenceDateStr = '2026-11-17'
): string | null {
  const explicitDate = /(\d{4})-(\d{2})-(\d{2})/.exec(weekdayText);
  if (explicitDate) return explicitDate[0];

  const slashDate = /(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/.exec(weekdayText);
  if (slashDate) {
    const refYear = Number(referenceDateStr.slice(0, 4));
    const day = Number(slashDate[1]);
    const month = Number(slashDate[2]);
    const year = slashDate[3] ? Number(slashDate[3]) : refYear;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const norm = normalizeText(weekdayText);
  const [ry, rm, rd] = referenceDateStr.split('-').map(Number);
  const refDate = new Date(Date.UTC(ry, rm - 1, rd));

  if (norm.includes('amanha')) {
    const next = new Date(refDate);
    next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 10);
  }

  if (norm.includes('hoje')) {
    return referenceDateStr;
  }

  const weekdayMap: Array<{ tokens: string[]; targetDay: number }> = [
    { tokens: ['domingo'], targetDay: 0 },
    { tokens: ['segunda'], targetDay: 1 },
    { tokens: ['terca'], targetDay: 2 },
    { tokens: ['quarta'], targetDay: 3 },
    { tokens: ['quinta'], targetDay: 4 },
    { tokens: ['sexta'], targetDay: 5 },
    { tokens: ['sabado'], targetDay: 6 },
  ];

  for (const entry of weekdayMap) {
    if (entry.tokens.some((t) => norm.includes(t))) {
      const currentDay = refDate.getUTCDay();
      let delta = (entry.targetDay - currentDay + 7) % 7;
      if (delta === 0) delta = 7;
      const target = new Date(refDate);
      target.setUTCDate(target.getUTCDate() + delta);
      return target.toISOString().slice(0, 10);
    }
  }

  return null;
}

export interface MetaCostBreakdown {
  freeServiceQuota: number;
  billableServiceConversations: number;
  serviceCostEur: number;
  followUpCostEur: number;
  totalEstimatedCostEur: number;
}

/**
 * Simulador transparente de custos estimados da WhatsApp Business Cloud API (Meta) para Portugal.
 * Conversas de serviço iniciadas pelo cliente têm quota gratuita mensal (1.000 conversas/mês).
 * Mensagens fora da janela de 24h (utilidade / marketing) têm custo unitário por mensagem/conversa em Portugal.
 */
export function calculateMetaCostEstimate(
  monthlyClientConversations: number,
  monthlyFollowupsOutOfWindow: number,
  unitPriceFollowupEur = 0.055
): MetaCostBreakdown {
  const freeQuota = 1000;
  const safeClient = Math.max(0, Math.floor(monthlyClientConversations));
  const safeFollowups = Math.max(0, Math.floor(monthlyFollowupsOutOfWindow));

  const billableService = Math.max(0, safeClient - freeQuota);
  const serviceCostEur = Number((billableService * 0.03).toFixed(2));
  const followUpCostEur = Number((safeFollowups * unitPriceFollowupEur).toFixed(2));
  const totalEstimatedCostEur = Number((serviceCostEur + followUpCostEur).toFixed(2));

  return {
    freeServiceQuota: freeQuota,
    billableServiceConversations: billableService,
    serviceCostEur,
    followUpCostEur,
    totalEstimatedCostEur,
  };
}
