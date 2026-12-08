import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  dispatchExternalStaffAlert,
  generateLeadFollowupWithAi,
  getServerGeminiApiKey,
  runClinicAiTurn,
} from './server/aiEngine.ts';
import {
  getSessionCookieName,
  parseCookieHeader,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './server/auth.ts';
import {
  buildClinicIcsFeed,
  calendarFeedTokenMatches,
  type CalendarWriteResult,
  deleteAppointmentEvent,
  getCalendarSyncStatus,
  updateAppointmentEvent,
  upsertConfirmedAppointmentEvent,
} from './server/calendarSync.ts';
import {
  addStaffAlert,
  addTenantAppointment,
  appendWhatsAppAssistantMessage,
  appendWhatsAppThreadTurn,
  createAdditionalClinicForUser,
  findTenantByPhoneNumberId,
  findUserByEmail,
  findUserById,
  getPublicUser,
  getTenant,
  getWhatsAppThread,
  hasProcessedWamid,
  initializeDatabase,
  listAllClinicsAdmin,
  listClinicsForUser,
  listWebhookEventsForClinic,
  markAlertRead,
  markAllAlertsRead,
  markLeadConvertedByPhone,
  recordProcessedWamid,
  recordWebhookEvent,
  registerClinicAccount,
  saveTenantAppointments,
  saveTenantChecklist,
  saveTenantLeads,
  setAppointmentExternalEventId,
  syncAbandonedWhatsAppThreadsToLeads,
  type StoredUser,
  tenantExists,
  updateClinicDisplayWhatsAppNumber,
  updateClinicWhatsAppActivation,
  updateTenantClinic,
  upsertLeadOptOutByPhone,
} from './server/store.ts';
import type {
  Appointment,
  AppointmentStatus,
  BootstrapResponse,
  ChatApiRequest,
  ChatApiResponse,
  ClinicProfile,
  Lead,
  LeadFollowupRequest,
  StaffAlert,
  WhatsAppChecklistItem,
  WhatsAppConnectionStatus,
} from './src/types.ts';
import {
  extractMetaWebhookMessages,
  isRgpdOptOutMessage,
  type ParsedMetaInboundMessage,
  verifyMetaSignature,
} from './src/utils/whatsappWebhook.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

process.on('unhandledRejection', (error) => {
  console.error('Unhandled promise rejection:', error);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});

interface RequestWithRawBody extends Request {
  rawBody?: Buffer;
}

function getWhatsAppEnvConfig() {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  const verifyToken =
    process.env.WHATSAPP_VERIFY_TOKEN?.trim() || 'beautyflow_verify_token';
  const appSecret = process.env.META_APP_SECRET?.trim() || '';
  return { accessToken, phoneNumberId, verifyToken, appSecret };
}

function setSessionCookie(res: Response, userId: string, activeClinicId: string): void {
  const token = signSessionToken({
    userId,
    activeClinicId,
    exp: Date.now() + SESSION_MAX_AGE_MS,
  });
  res.cookie(getSessionCookieName(), token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_MS,
  });
}

async function resolveSessionContext(req: Request): Promise<{
  user: StoredUser | null;
  activeClinicId: string;
  loggedOut: boolean;
}> {
  const cookies = parseCookieHeader(req.headers.cookie);
  const raw = cookies[getSessionCookieName()];
  if (!raw || raw === 'logged_out') {
    return { user: null, activeClinicId: '', loggedOut: true };
  }

  const parsed = verifySessionToken(raw);
  if (parsed) {
    const user = await findUserById(parsed.userId);
    if (user) {
      const canAccessRequested =
        user.role === 'admin'
          ? await tenantExists(parsed.activeClinicId)
          : user.clinicIds.includes(parsed.activeClinicId);

      const clinicId = canAccessRequested
        ? parsed.activeClinicId
        : user.clinicIds[0] || '';

      return { user, activeClinicId: clinicId, loggedOut: false };
    }
  }

  return { user: null, activeClinicId: '', loggedOut: true };
}

async function buildBootstrapPayload(
  user: StoredUser | null,
  activeClinicId: string
): Promise<BootstrapResponse> {
  if (user) {
    await syncAbandonedWhatsAppThreadsToLeads(
      user.role === 'admin' ? undefined : activeClinicId
    );
  }
  const tenant = await getTenant(activeClinicId);
  return {
    user: user ? getPublicUser(user) : null,
    activeClinicId: tenant.id,
    clinics: user ? await listClinicsForUser(user) : [],
    clinic: tenant.clinic,
    appointments: user ? tenant.appointments : [],
    leads: user ? tenant.leads : [],
    checklist: user?.role === 'admin' ? tenant.checklist : [],
    alerts: user ? tenant.alerts : [],
    geminiConfigured:
      user?.role === 'admin' ? Boolean(getServerGeminiApiKey()) : false,
    calendarSync: user ? getCalendarSyncStatus() : undefined,
  };
}

const UNCONFIRMED_STATUSES = new Set<AppointmentStatus>(['Pendente', 'Cancelado']);

/**
 * Reflete na Google Agenda da clínica a mudança de estado de uma marcação: cria o evento
 * quando passa a Confirmado e apaga-o quando volta a Pendente ou é cancelada. Atualiza
 * `appointment.externalEventId` (no objeto e na base de dados). Nunca lança erro.
 */
async function syncAppointmentStatusToGoogle(
  clinicId: string,
  clinic: ClinicProfile,
  appointment: Appointment
): Promise<CalendarWriteResult | undefined> {
  try {
    if (appointment.status === 'Confirmado' && !appointment.externalEventId) {
      const result = await upsertConfirmedAppointmentEvent(clinicId, clinic, appointment);
      if (result.eventId && (result.status === 'created' || result.status === 'updated')) {
        await setAppointmentExternalEventId(clinicId, appointment.id, result.eventId);
        appointment.externalEventId = result.eventId;
      }
      return result;
    }
    if (UNCONFIRMED_STATUSES.has(appointment.status) && appointment.externalEventId) {
      const result = await deleteAppointmentEvent(clinic, appointment);
      if (result.status === 'deleted') {
        await setAppointmentExternalEventId(clinicId, appointment.id, null);
        delete appointment.externalEventId;
      }
      return result;
    }
  } catch (error) {
    console.error(`[Calendar Sync] Erro ao sincronizar marcação ${appointment.id}:`, error);
    return { status: 'error', message: 'Erro interno ao sincronizar com a Google Agenda.' };
  }
  return undefined;
}

function calendarFieldsChanged(previous: Appointment, next: Appointment): boolean {
  return (
    previous.date !== next.date ||
    previous.time !== next.time ||
    previous.durationMinutes !== next.durationMinutes ||
    previous.serviceName !== next.serviceName ||
    previous.clientName !== next.clientName ||
    previous.clientPhone !== next.clientPhone ||
    (previous.notes ?? '') !== (next.notes ?? '')
  );
}

/**
 * Compara a lista gravada pelo painel com a anterior e propaga para a Google Agenda:
 * novas confirmações (ex.: marcação manual criada já como Confirmado), cancelamentos,
 * remoções e alterações de data/hora em marcações já sincronizadas.
 */
async function syncAppointmentListToGoogle(
  clinicId: string,
  clinic: ClinicProfile,
  previous: Appointment[],
  next: Appointment[]
): Promise<void> {
  const previousById = new Map(previous.map((appointment) => [appointment.id, appointment]));
  const nextIds = new Set(next.map((appointment) => appointment.id));

  for (const removed of previous) {
    if (!nextIds.has(removed.id) && removed.externalEventId) {
      await deleteAppointmentEvent(clinic, removed);
    }
  }

  for (const appointment of next) {
    const before = previousById.get(appointment.id);
    const becameConfirmed =
      appointment.status === 'Confirmado' && before?.status !== 'Confirmado';
    if (becameConfirmed || UNCONFIRMED_STATUSES.has(appointment.status)) {
      await syncAppointmentStatusToGoogle(clinicId, clinic, appointment);
    } else if (
      appointment.externalEventId &&
      before &&
      calendarFieldsChanged(before, appointment)
    ) {
      await updateAppointmentEvent(clinic, appointment);
    }
  }
}

async function sendMetaWhatsAppText(params: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  text: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(
      `https://graph.facebook.com/v22.0/${encodeURIComponent(params.phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: params.to,
          type: 'text',
          text: {
            preview_url: false,
            body: params.text,
          },
        }),
      }
    );

    if (!res.ok) {
      const errBody = await res.text();
      return { ok: false, error: `Meta Graph API ${res.status}: ${errBody.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro de rede ao contactar Meta Graph API.',
    };
  }
}

function normalizeInternationalPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (/^9\d{8}$/.test(digits)) return `351${digits}`;
  return digits;
}

function metaErrorCode(errorText: string): number | undefined {
  try {
    const parsed = JSON.parse(errorText) as {
      error?: { code?: number; error_subcode?: number };
    };
    return parsed.error?.code ?? parsed.error?.error_subcode;
  } catch {
    const match = errorText.match(/(?:#|code["':\\s]+)(131047)\b/i);
    return match ? 131047 : undefined;
  }
}

async function sendMetaWhatsAppTemplate(params: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  templateName: string;
  appointment: Appointment;
  clinicName: string;
  status: 'Confirmado' | 'Cancelado';
}): Promise<{ ok: boolean; error?: string }> {
  const statusText = params.status === 'Confirmado' ? 'CONFIRMADA' : 'CANCELADA';
  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(params.phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: params.to,
          type: 'template',
          template: {
            name: params.templateName,
            language: { code: 'pt_PT' },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: params.appointment.clientName },
                  { type: 'text', text: params.appointment.serviceName },
                  { type: 'text', text: params.clinicName },
                  { type: 'text', text: params.appointment.date },
                  { type: 'text', text: params.appointment.time },
                  { type: 'text', text: statusText },
                ],
              },
            ],
          },
        }),
      }
    );
    if (!res.ok) {
      const errBody = await res.text();
      return { ok: false, error: `Meta Graph API ${res.status}: ${errBody.slice(0, 300)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro de rede ao contactar Meta Graph API.',
    };
  }
}

async function processInboundWhatsAppMessages(
  inboundMessages: ParsedMetaInboundMessage[],
  options?: { isSimulation?: boolean; targetClinicId?: string }
): Promise<void> {
  const envWa = getWhatsAppEnvConfig();

  for (const msg of inboundMessages) {
    if (!options?.isSimulation && await hasProcessedWamid(msg.wamid)) {
      continue;
    }
    if (!options?.isSimulation) {
      await recordProcessedWamid(msg.wamid);
    }

    const tenant = options?.targetClinicId
      ? await getTenant(options.targetClinicId)
      : await findTenantByPhoneNumberId(msg.phoneNumberId);

    const effectivePhoneNumberId =
      msg.phoneNumberId || tenant.clinic.whatsappPhoneNumberId || envWa.phoneNumberId;

    const canSendLiveReply =
      !options?.isSimulation &&
      Boolean(tenant.clinic.whatsappActive) &&
      Boolean(envWa.accessToken) &&
      Boolean(effectivePhoneNumberId);

    // 1. Automatic RGPD Opt-Out check
    if (isRgpdOptOutMessage(msg.text)) {
      await upsertLeadOptOutByPhone(tenant.id, msg.from, msg.senderName);
      const optOutReply = `Registámos o seu pedido na ${tenant.clinic.name}. O seu contacto foi marcado como Não Contactar (Opt-Out RGPD) e não voltará a receber mensagens comerciais da nossa parte.`;

      const alert: StaffAlert = {
        id: `alert-${Date.now().toString(36)}`,
        clinicId: tenant.id,
        type: 'opt_out_rgpd',
        title: 'Opt-Out RGPD automático via WhatsApp',
        message: `${msg.senderName} (+${msg.from}) respondeu "${msg.text}" e foi bloqueado para seguimentos futuros.`,
        channel: 'WhatsApp Oficial',
        createdAt: new Date().toISOString(),
        read: false,
      };
      await addStaffAlert(alert);
      void dispatchExternalStaffAlert(alert);

      let deliveryStatus: 'enviado_meta' | 'simulado_local' | 'erro_envio' =
        'simulado_local';
      let deliveryError: string | undefined;

      if (canSendLiveReply) {
        const sent = await sendMetaWhatsAppText({
          phoneNumberId: effectivePhoneNumberId,
          accessToken: envWa.accessToken,
          to: msg.from,
          text: optOutReply,
        });
        deliveryStatus = sent.ok ? 'enviado_meta' : 'erro_envio';
        deliveryError = sent.error;
      }

      await recordWebhookEvent({
        id: `wh-${Date.now().toString(36)}`,
        clinicId: tenant.id,
        from: msg.from,
        senderName: msg.senderName,
        inboundText: msg.text,
        outboundReply: optOutReply,
        source: 'local-fallback',
        deliveryStatus,
        deliveryError,
        escalated: false,
        createdAt: new Date().toISOString(),
      });
      continue;
    }

    // 2. Normal multi-turn AI conversation
    const history = (await getWhatsAppThread(tenant.id, msg.from)).map((m) => ({
      role: m.role,
      text: m.text,
    }));
    const fullTurnMessages = [...history, { role: 'user' as const, text: msg.text }];

    const aiResult = await runClinicAiTurn({
      clinicId: tenant.id,
      messages: fullTurnMessages,
      clinic: tenant.clinic,
      appointments: tenant.appointments,
      origin: 'WhatsApp Oficial',
      clientPhone: `+${normalizeInternationalPhone(msg.from)}`,
    });

    await appendWhatsAppThreadTurn(tenant.id, msg.from, msg.text, aiResult.reply);

    if (aiResult.createdAppointment) {
      await addTenantAppointment(tenant.id, aiResult.createdAppointment);
      await markLeadConvertedByPhone(tenant.id, msg.from);
    }
    if (aiResult.createdAlert) {
      await addStaffAlert(aiResult.createdAlert);
      void dispatchExternalStaffAlert(aiResult.createdAlert);
    }

    let deliveryStatus: 'enviado_meta' | 'simulado_local' | 'erro_envio' =
      'simulado_local';
    let deliveryError: string | undefined;

    if (canSendLiveReply) {
      const sent = await sendMetaWhatsAppText({
        phoneNumberId: effectivePhoneNumberId,
        accessToken: envWa.accessToken,
        to: msg.from,
        text: aiResult.reply,
      });
      deliveryStatus = sent.ok ? 'enviado_meta' : 'erro_envio';
      deliveryError = sent.error;
    } else if (!options?.isSimulation && !tenant.clinic.whatsappActive) {
      deliveryError = 'WhatsApp da clínica aguarda ativação no painel Admin.';
    }

    await recordWebhookEvent({
      id: `wh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      clinicId: tenant.id,
      from: msg.from,
      senderName: msg.senderName,
      inboundText: msg.text,
      outboundReply: aiResult.reply,
      source: aiResult.source,
      deliveryStatus,
      deliveryError,
      escalated: aiResult.inspector.escalatedToHuman,
      bookingCreatedId: aiResult.createdAppointment?.id,
      createdAt: new Date().toISOString(),
    });
  }
}

async function startServer() {
  await initializeDatabase();
  try {
    await syncAbandonedWhatsAppThreadsToLeads();
  } catch (error) {
    console.error('Falha ao sincronizar leads abandonados do WhatsApp:', error);
  }
  const leadSyncInterval = setInterval(async () => {
    try {
      await syncAbandonedWhatsAppThreadsToLeads();
    } catch (error) {
      console.error('Falha ao sincronizar leads abandonados do WhatsApp:', error);
    }
  }, 2 * 60 * 1000);
  leadSyncInterval.unref();
  const app = express();

  app.get('/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as RequestWithRawBody).rawBody = buf;
      },
    })
  );

  // --- Bootstrap & Auth ---
  app.get('/api/bootstrap', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (ctx.loggedOut || !ctx.user) {
      res.json(await buildBootstrapPayload(null, ''));
      return;
    }

    res.json(await buildBootstrapPayload(ctx.user, ctx.activeClinicId));
  });

  app.post('/api/auth/login', async (req, res) => {
    const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Indique o email e a palavra-passe.' });
      return;
    }
    const user = await findUserByEmail(email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({
        error: 'Credenciais inválidas. Verifique o email e a palavra-passe.',
      });
      return;
    }
    const activeClinicId = user.clinicIds[0] || '';
    setSessionCookie(res, user.id, activeClinicId);
    res.json(await buildBootstrapPayload(user, activeClinicId));
  });

  app.post('/api/auth/register', async (req, res) => {
    const { email, password, clinicName, whatsappNumber } = (req.body ?? {}) as {
      email?: string;
      password?: string;
      clinicName?: string;
      whatsappNumber?: string;
    };

    if (
      !email?.trim() ||
      !password ||
      password.length < 6 ||
      !clinicName?.trim() ||
      !whatsappNumber?.trim()
    ) {
      res.status(400).json({
        error:
          'Preencha email, palavra-passe (mín. 6 caracteres), nome da clínica e número de WhatsApp pretendido.',
      });
      return;
    }

    if (await findUserByEmail(email)) {
      res.status(409).json({ error: 'Já existe uma conta registada com esse email.' });
      return;
    }

    const { user, tenant } = await registerClinicAccount({
      email,
      password,
      clinicName,
      whatsappNumber,
    });

    setSessionCookie(res, user.id, tenant.id);
    res.status(201).json(await buildBootstrapPayload(user, tenant.id));
  });

  app.post('/api/auth/logout', async (_req, res) => {
    res.cookie(getSessionCookieName(), 'logged_out', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_MS,
    });
    res.json({ ok: true });
  });

  // --- Multi-Clinic Management (Admin Only) ---
  app.post('/api/clinics', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    if (ctx.user.role !== 'admin') {
      res.status(403).json({ error: 'Apenas o administrador pode criar clínicas adicionais.' });
      return;
    }
    const { clinicName, phone, address, email } = (req.body ?? {}) as {
      clinicName?: string;
      phone?: string;
      address?: string;
      email?: string;
    };
    if (!clinicName?.trim()) {
      res.status(400).json({ error: 'Indique o nome da nova clínica.' });
      return;
    }
    const tenant = await createAdditionalClinicForUser(ctx.user.id, {
      clinicName,
      phone: phone || '',
      address: address || '',
      email: email || '',
    });
    setSessionCookie(res, ctx.user.id, tenant.id);
    res.status(201).json(await buildBootstrapPayload(ctx.user, tenant.id));
  });

  app.post('/api/clinics/switch', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    const { clinicId } = (req.body ?? {}) as { clinicId?: string };
    const allowed =
      ctx.user.role === 'admin'
        ? Boolean(clinicId && await tenantExists(clinicId))
        : Boolean(clinicId && ctx.user.clinicIds.includes(clinicId));

    if (!clinicId || !allowed) {
      res.status(403).json({ error: 'Clínica não associada a esta conta.' });
      return;
    }
    setSessionCookie(res, ctx.user.id, clinicId);
    res.json(await buildBootstrapPayload(ctx.user, clinicId));
  });

  // --- Public calendar feed (.ics) for Apple Calendar / Outlook / Google subscriptions ---
  app.get('/api/clinics/:id/calendar.ics', async (req, res) => {
    try {
      const tenant = await getTenant(req.params.id);
      if (
        !tenant.id ||
        !calendarFeedTokenMatches(tenant.clinic.calendarFeedToken, req.query.token)
      ) {
        res.status(404).type('text/plain').send('Agenda não encontrada.');
        return;
      }
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', `inline; filename="beautyflow-${tenant.id}.ics"`);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(buildClinicIcsFeed(tenant.id, tenant.clinic, tenant.appointments));
    } catch (error) {
      console.error('[Calendar Sync] Erro ao gerar feed .ics:', error);
      res.status(500).type('text/plain').send('Erro ao gerar a agenda.');
    }
  });

  // --- Admin Platform Endpoints ---
  app.get('/api/admin/clinics', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    if (ctx.user.role !== 'admin') {
      res.status(403).json({ error: 'Acesso reservado ao administrador da plataforma.' });
      return;
    }
    res.json({ clinics: await listAllClinicsAdmin() });
  });

  app.patch('/api/admin/clinics/:clinicId/whatsapp', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    if (ctx.user.role !== 'admin') {
      res.status(403).json({ error: 'Acesso reservado ao administrador da plataforma.' });
      return;
    }

    const { clinicId } = req.params;
    const { whatsappPhoneNumberId, whatsappActive } = (req.body ?? {}) as {
      whatsappPhoneNumberId?: string;
      whatsappActive?: boolean;
    };

    const updated = await updateClinicWhatsAppActivation(clinicId, {
      whatsappPhoneNumberId,
      whatsappActive: Boolean(whatsappActive),
    });

    if (!updated) {
      res.status(404).json({ error: 'Clínica não encontrada.' });
      return;
    }

    res.json({
      clinic: updated.clinic,
      clinicsAdmin: await listAllClinicsAdmin(),
      clinics: await listClinicsForUser(ctx.user),
    });
  });

  // --- Tenant Data Persistence ---
  app.put('/api/clinic', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    const clinic = req.body as ClinicProfile;
    if (!clinic?.name) {
      res.status(400).json({ error: 'Perfil da clínica inválido.' });
      return;
    }
    const updated = await updateTenantClinic(
      ctx.activeClinicId,
      clinic,
      ctx.user.role === 'admin'
    );
    res.json({ clinic: updated.clinic, clinics: await listClinicsForUser(ctx.user) });
  });

  app.patch('/api/clinic/whatsapp-number', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    const { whatsappNumber } = (req.body ?? {}) as { whatsappNumber?: string };
    if (!whatsappNumber?.trim()) {
      res.status(400).json({ error: 'Indique um número de WhatsApp válido.' });
      return;
    }
    const updated = await updateClinicDisplayWhatsAppNumber(
      ctx.activeClinicId,
      whatsappNumber
    );
    if (!updated) {
      res.status(404).json({ error: 'Clínica não encontrada.' });
      return;
    }
    res.json({ clinic: updated.clinic, clinics: await listClinicsForUser(ctx.user) });
  });

  app.put('/api/appointments', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    const { appointments } = (req.body ?? {}) as { appointments?: Appointment[] };
    if (!Array.isArray(appointments)) {
      res.status(400).json({ error: 'Lista de marcações inválida.' });
      return;
    }
    const tenant = await getTenant(ctx.activeClinicId);
    const previousById = new Map(
      tenant.appointments.map((appointment) => [appointment.id, appointment])
    );
    const normalizedAppointments: Appointment[] = appointments.map((appointment) => {
      // O externalEventId é gerido pelo servidor: a cópia do painel pode estar desatualizada.
      const { externalEventId: _clientEventId, ...rest } = appointment;
      const storedEventId = previousById.get(appointment.id)?.externalEventId;
      return {
        ...rest,
        clientPhone: normalizeInternationalPhone(appointment.clientPhone),
        ...(storedEventId ? { externalEventId: storedEventId } : {}),
      };
    });
    await saveTenantAppointments(ctx.activeClinicId, normalizedAppointments);
    await syncAppointmentListToGoogle(
      ctx.activeClinicId,
      tenant.clinic,
      tenant.appointments,
      normalizedAppointments
    );
    res.json({ ok: true });
  });

  app.patch('/api/bookings/:id/status', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }

    const tenant = await getTenant(ctx.activeClinicId);
    const requestedStatus = String((req.body ?? {}).status ?? '').trim();
    const status: AppointmentStatus =
      requestedStatus === 'Confirmada' || requestedStatus === 'Confirmado'
        ? 'Confirmado'
        : requestedStatus === 'Cancelada' || requestedStatus === 'Cancelado'
          ? 'Cancelado'
          : requestedStatus as AppointmentStatus;

    if (!['Pendente', 'Confirmado', 'Concluído', 'Cancelado'].includes(status)) {
      res.status(400).json({ error: 'Estado de marcação inválido.' });
      return;
    }

    const existing = tenant.appointments.find((appointment) => appointment.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Marcação não encontrada.' });
      return;
    }

    const updatedAppointment: Appointment = {
      ...existing,
      clientPhone: normalizeInternationalPhone(existing.clientPhone),
      status,
    };
    const nextAppointments = tenant.appointments.map((appointment) =>
      appointment.id === updatedAppointment.id ? updatedAppointment : appointment
    );
    await saveTenantAppointments(ctx.activeClinicId, nextAppointments);
    if (status === 'Confirmado' || status === 'Concluído') {
      await markLeadConvertedByPhone(ctx.activeClinicId, updatedAppointment.clientPhone);
    }

    const calendar = await syncAppointmentStatusToGoogle(
      ctx.activeClinicId,
      tenant.clinic,
      updatedAppointment
    );

    if (status !== 'Confirmado' && status !== 'Cancelado') {
      res.json({
        ok: true,
        appointment: updatedAppointment,
        calendar,
        whatsapp: { sent: false, warning: 'Estado atualizado sem envio de WhatsApp.' },
      });
      return;
    }

    const envWa = getWhatsAppEnvConfig();
    const phoneNumberId =
      tenant.clinic.whatsappPhoneNumberId?.trim() || envWa.phoneNumberId;
    const canSend =
      Boolean(tenant.clinic.whatsappActive) &&
      Boolean(envWa.accessToken) &&
      Boolean(phoneNumberId);

    if (!canSend) {
      const warning =
        'Estado atualizado. WhatsApp não enviado: WhatsApp inativo ou configuração Meta em falta.';
      await recordWebhookEvent({
        id: `wh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        clinicId: tenant.id,
        from: updatedAppointment.clientPhone,
        senderName: updatedAppointment.clientName,
        inboundText: `Alteração de estado para ${status}`,
        outboundReply: '',
        source: 'local-fallback',
        deliveryStatus: 'erro_envio',
        deliveryError: 'WhatsApp inativo ou WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID em falta.',
        escalated: false,
        bookingCreatedId: updatedAppointment.id,
        createdAt: new Date().toISOString(),
      });
      res.json({
        ok: true,
        appointment: updatedAppointment,
        calendar,
        whatsapp: { sent: false, warning },
      });
      return;
    }

    const statusText = status === 'Confirmado' ? 'CONFIRMADA' : 'CANCELADA';
    const message =
      `Olá ${updatedAppointment.clientName}, a sua marcação de ${updatedAppointment.serviceName} ` +
      `na ${tenant.clinic.name} para o dia ${updatedAppointment.date} às ${updatedAppointment.time} ` +
      `foi ${statusText}. ` +
      (status === 'Confirmado' ? 'Esperamos por si!' : 'Para qualquer dúvida, contacte a clínica.');

    let sent = await sendMetaWhatsAppText({
      phoneNumberId,
      accessToken: envWa.accessToken,
      to: updatedAppointment.clientPhone,
      text: message,
    });

    let templateUsed = false;
    let warning: string | undefined;
    if (!sent.ok) {
      const rawError = sent.error ?? '';
      const outside24h =
        rawError.includes('131047') ||
        rawError.toLowerCase().includes('24 hour') ||
        rawError.toLowerCase().includes('24-hour') ||
        metaErrorCode(rawError) === 131047;

      if (outside24h) {
        const templateName =
          status === 'Confirmado'
            ? process.env.WHATSAPP_TEMPLATE_CONFIRMATION?.trim() || 'confirmacao_marcacao'
            : process.env.WHATSAPP_TEMPLATE_CANCELLATION?.trim() || 'cancelamento_marcacao';
        sent = await sendMetaWhatsAppTemplate({
          phoneNumberId,
          accessToken: envWa.accessToken,
          to: updatedAppointment.clientPhone,
          templateName,
          appointment: updatedAppointment,
          clinicName: tenant.clinic.name,
          status,
        });
        templateUsed = sent.ok;
        if (!sent.ok) {
          warning =
            'A janela de 24 horas do WhatsApp expirou e o template de utilidade não pôde ser enviado.';
        }
      }
    }

    if (sent.ok) {
      await recordWebhookEvent({
        id: `wh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        clinicId: tenant.id,
        from: updatedAppointment.clientPhone,
        senderName: updatedAppointment.clientName,
        inboundText: `Alteração de estado para ${status}`,
        outboundReply: templateUsed ? `[Template WhatsApp] ${message}` : message,
        source: 'local-fallback',
        deliveryStatus: 'enviado_meta',
        escalated: false,
        bookingCreatedId: updatedAppointment.id,
        createdAt: new Date().toISOString(),
      });
      res.json({
        ok: true,
        appointment: updatedAppointment,
        calendar,
        whatsapp: {
          sent: true,
          templateUsed,
          message: templateUsed
            ? 'Marcação atualizada e mensagem enviada por template WhatsApp'
            : status === 'Confirmado'
              ? 'Marcação confirmada e mensagem enviada por WhatsApp'
              : 'Marcação cancelada e mensagem enviada por WhatsApp',
        },
      });
      return;
    }

    const deliveryError =
      warning || sent.error || 'Meta recusou o envio da mensagem de WhatsApp.';
    await recordWebhookEvent({
      id: `wh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      clinicId: tenant.id,
      from: updatedAppointment.clientPhone,
      senderName: updatedAppointment.clientName,
      inboundText: `Alteração de estado para ${status}`,
      outboundReply: message,
      source: 'local-fallback',
      deliveryStatus: 'erro_envio',
      deliveryError,
      escalated: false,
      bookingCreatedId: updatedAppointment.id,
      createdAt: new Date().toISOString(),
    });
    res.json({
      ok: true,
      appointment: updatedAppointment,
      calendar,
      whatsapp: { sent: false, warning: deliveryError },
    });
  });

  app.get('/api/leads', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    await syncAbandonedWhatsAppThreadsToLeads(
      ctx.user.role === 'admin' ? undefined : ctx.activeClinicId
    );
    const tenant = await getTenant(ctx.activeClinicId);
    res.json({ leads: tenant.leads });
  });

  app.put('/api/leads', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    const { leads } = (req.body ?? {}) as { leads?: Lead[] };
    if (!Array.isArray(leads)) {
      res.status(400).json({ error: 'Lista de leads inválida.' });
      return;
    }
    await saveTenantLeads(ctx.activeClinicId, leads);
    res.json({ ok: true });
  });

  app.put('/api/checklist', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    if (ctx.user.role !== 'admin') {
      res.status(403).json({ error: 'Acesso reservado ao administrador.' });
      return;
    }
    const { checklist } = (req.body ?? {}) as { checklist?: WhatsAppChecklistItem[] };
    if (!Array.isArray(checklist)) {
      res.status(400).json({ error: 'Checklist inválida.' });
      return;
    }
    await saveTenantChecklist(ctx.activeClinicId, checklist);
    res.json({ ok: true });
  });

  app.post('/api/alerts/read', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    const { alertId } = (req.body ?? {}) as { alertId?: string };
    const alerts = alertId
      ? await markAlertRead(ctx.activeClinicId, alertId)
      : await markAllAlertsRead(ctx.activeClinicId);
    res.json({ alerts });
  });

  // --- AI Status, Simulator Chat & Lead Follow-up ---
  app.get('/api/ai-status', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (ctx.user?.role !== 'admin') {
      res.json({ geminiConfigured: false, model: 'gemini-2.5-flash' });
      return;
    }
    res.json({
      geminiConfigured: Boolean(getServerGeminiApiKey()),
      model: 'gemini-2.5-flash',
    });
  });

  app.post('/api/chat', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user || ctx.user.role !== 'admin') {
      res.status(403).json({ error: 'Simulador disponível apenas para o administrador.' });
      return;
    }
    const body = req.body as ChatApiRequest;
    if (!body || !Array.isArray(body.messages) || !body.clinic) {
      res.status(400).json({ error: 'Pedido inválido: faltam mensagens ou dados da clínica.' });
      return;
    }

    const clinicId = body.clinicId || ctx.activeClinicId;
    const appointments = Array.isArray(body.appointments) ? body.appointments : [];

    const result = await runClinicAiTurn({
      clinicId,
      messages: body.messages,
      clinic: body.clinic,
      appointments,
      origin: 'Assistente IA',
      referenceDate: body.referenceDate,
    });

    if (result.createdAppointment) {
      await addTenantAppointment(clinicId, result.createdAppointment);
    }
    if (result.createdAlert) {
      await addStaffAlert(result.createdAlert);
      void dispatchExternalStaffAlert(result.createdAlert);
    }

    const responsePayload: ChatApiResponse = {
      reply: result.reply,
      inspector: result.inspector,
      createdAppointment: result.createdAppointment,
      createdAlert: result.createdAlert,
      source: result.source,
      fallbackReason: result.fallbackReason,
    };
    res.json(responsePayload);
  });

  app.post('/api/lead-followup', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    const body = req.body as LeadFollowupRequest;
    if (!body || !body.clinic || !body.lead) {
      res.status(400).json({ error: 'Dados em falta para gerar mensagem.' });
      return;
    }

    if (body.lead.rgpdOptOut) {
      res.status(403).json({
        error: 'Este contacto tem Opt-Out RGPD ativo e não pode receber seguimentos.',
      });
      return;
    }

    const result = await generateLeadFollowupWithAi(body.clinic, body.lead);
    res.json(result);
  });

  app.post('/api/leads/:id/send-followup', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user) {
      res.status(401).json({ error: 'Sessão expirada.' });
      return;
    }
    if (ctx.user.role !== 'admin' && !ctx.user.clinicIds.includes(ctx.activeClinicId)) {
      res.status(403).json({ error: 'Sem acesso a esta clínica.' });
      return;
    }

    const leadId = String(req.params.id ?? '').trim();
    const messageText = String((req.body as { messageText?: unknown })?.messageText ?? '').trim();
    if (!leadId || !messageText) {
      res.status(400).json({ error: 'Dados em falta para enviar o seguimento.' });
      return;
    }

    const tenant = await getTenant(ctx.activeClinicId);
    const lead = tenant.leads.find((item) => item.id === leadId);
    if (!lead) {
      res.status(404).json({ error: 'Lead não encontrado.' });
      return;
    }
    if (lead.rgpdOptOut) {
      res.status(403).json({
        error: 'Este contacto tem Opt-Out RGPD ativo e não pode receber seguimentos.',
      });
      return;
    }

    const phoneNumberId = tenant.clinic.whatsappPhoneNumberId?.trim() || '';
    const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
    if (!phoneNumberId || !accessToken) {
      res.status(400).json({
        error: 'WhatsApp não configurado: falta o phone_number_id da clínica ou o WHATSAPP_ACCESS_TOKEN.',
      });
      return;
    }

    const phone = normalizeInternationalPhone(lead.contact);
    if (!phone) {
      res.status(400).json({ error: 'O lead não tem um número de WhatsApp válido.' });
      return;
    }

    const sent = await sendMetaWhatsAppText({
      phoneNumberId,
      accessToken,
      to: phone,
      text: messageText,
    });
    if (!sent.ok) {
      const metaCode = sent.error ? metaErrorCode(sent.error) : undefined;
      if (metaCode === 131047) {
        const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(messageText)}`;
        res.status(400).json({
          error: 'A janela de 24 horas da Meta expirou. Não é possível enviar esta mensagem pela API.',
          windowExpired: true,
          waUrl,
        });
        return;
      }
      res.status(502).json({
        error: sent.error || 'Falha ao enviar mensagem pela API da Meta.',
      });
      return;
    }

    const now = new Date();
    const approvedAt = now.toISOString();
    const updatedLead: Lead = {
      ...lead,
      status: 'Contactado',
      lastContactDate: now.toISOString().slice(0, 10),
      lastApprovedFollowup: {
        message: messageText,
        approvedAt,
        approvedBy: ctx.user.name,
      },
    };
    await saveTenantLeads(ctx.activeClinicId, [
      updatedLead,
      ...tenant.leads.filter((item) => item.id !== leadId),
    ]);
    await appendWhatsAppAssistantMessage(ctx.activeClinicId, phone, messageText);

    res.json({
      ok: true,
      lead: updatedLead,
      delivered: true,
    });
  });

  // --- Official Meta WhatsApp Business Cloud API Webhooks & Diagnostics (Admin) ---
  app.get('/api/whatsapp/status', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user || ctx.user.role !== 'admin') {
      res.status(403).json({ error: 'Acesso reservado ao administrador.' });
      return;
    }
    const envWa = getWhatsAppEnvConfig();
    const baseUrl =
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL.replace(/\/$/, '')
        : `${req.protocol}://${req.get('host')}`;
    const recentEvents = await listWebhookEventsForClinic(ctx.activeClinicId);
    const clinics = await listAllClinicsAdmin();
    const accessTokenConfigured = Boolean(envWa.accessToken);
    const phoneNumberIdConfigured = Boolean(envWa.phoneNumberId);
    const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim() ?? '';

    const statusPayload: WhatsAppConnectionStatus = {
      accessTokenConfigured,
      phoneNumberIdConfigured,
      verifyTokenConfigured: Boolean(verifyToken),
      appSecretConfigured: Boolean(envWa.appSecret),
      alertWebhookConfigured: Boolean(process.env.CLINIC_ALERT_WEBHOOK_URL?.trim()),
      webhookPath: '/api/whatsapp/webhook',
      publicWebhookUrl: `${baseUrl}/api/whatsapp/webhook`,
      recentEvents,
      configured: accessTokenConfigured && phoneNumberIdConfigured,
      verifyToken,
      webhookUrl: `${baseUrl}/api/whatsapp/webhook`,
      logs: recentEvents,
      clinics,
    };
    res.json(statusPayload);
  });

  app.get('/api/whatsapp/webhook', async (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const envWa = getWhatsAppEnvConfig();

    if (mode === 'subscribe' && token === envWa.verifyToken && typeof challenge === 'string') {
      res.status(200).send(challenge);
      return;
    }
    res.status(403).send('Forbidden: verify_token inválido.');
  });

  app.post('/api/whatsapp/webhook', async (req, res) => {
    const envWa = getWhatsAppEnvConfig();
    const rawReq = req as RequestWithRawBody;
    const signature = req.header('x-hub-signature-256');

    if (
      envWa.appSecret &&
      !verifyMetaSignature(rawReq.rawBody ?? JSON.stringify(req.body), signature, envWa.appSecret)
    ) {
      res.status(401).json({ error: 'Assinatura Meta inválida.' });
      return;
    }

    const inboundMessages = extractMetaWebhookMessages(req.body);
    if (inboundMessages.length > 0) {
      try {
        await processInboundWhatsAppMessages(inboundMessages, { isSimulation: false });
      } catch (err) {
        console.error('Erro ao processar mensagem webhook WhatsApp:', err);
      }
    }

    res.status(200).json({ status: 'EVENT_RECEIVED', processed: inboundMessages.length });
  });

  app.post('/api/whatsapp/test-send', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user || ctx.user.role !== 'admin') {
      res.status(403).json({ error: 'Acesso reservado ao administrador.' });
      return;
    }
    const { to, text } = (req.body ?? {}) as { to?: string; text?: string };
    const envWa = getWhatsAppEnvConfig();

    if (!to?.trim() || !text?.trim()) {
      res.status(400).json({ error: 'Indique o número de destino e o texto da mensagem.' });
      return;
    }

    if (!envWa.accessToken || !envWa.phoneNumberId) {
      res.status(400).json({
        error:
          'Variáveis WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID ainda não configuradas no ambiente do servidor.',
      });
      return;
    }

    const cleanPhone = to.replace(/\D/g, '');
    const result = await sendMetaWhatsAppText({
      phoneNumberId: envWa.phoneNumberId,
      accessToken: envWa.accessToken,
      to: cleanPhone,
      text: text.trim(),
    });

    if (!result.ok) {
      res.status(502).json({ error: result.error });
      return;
    }
    res.json({ ok: true, message: 'Mensagem enviada através da Meta WhatsApp Cloud API.' });
  });

  app.post('/api/whatsapp/simulate-inbound', async (req, res) => {
    const ctx = await resolveSessionContext(req);
    if (!ctx.user || ctx.user.role !== 'admin') {
      res.status(403).json({ error: 'Acesso reservado ao administrador.' });
      return;
    }
    const { from, senderName, text } = (req.body ?? {}) as {
      from?: string;
      senderName?: string;
      text?: string;
    };

    if (!text?.trim()) {
      res.status(400).json({ error: 'Escreva uma mensagem para simular o webhook.' });
      return;
    }

    const cleanFrom = (from || '351912345678').replace(/\D/g, '');
    const simulatedPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'SIMULATED_WABA',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: {
                  phone_number_id:
                    (await getTenant(ctx.activeClinicId)).clinic.whatsappPhoneNumberId || 'SIM_PHONE_ID',
                },
                contacts: [
                  {
                    wa_id: cleanFrom,
                    profile: { name: senderName?.trim() || 'Cliente Teste WhatsApp' },
                  },
                ],
                messages: [
                  {
                    from: cleanFrom,
                    id: `wamid.sim.${Date.now()}`,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: 'text',
                    text: { body: text.trim() },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const parsed = extractMetaWebhookMessages(simulatedPayload);
    await processInboundWhatsAppMessages(parsed, {
      isSimulation: true,
      targetClinicId: ctx.activeClinicId,
    });

    res.json({
      ok: true,
      bootstrap: await buildBootstrapPayload(ctx.user, ctx.activeClinicId),
      recentEvents: await listWebhookEventsForClinic(ctx.activeClinicId),
    });
  });

  // --- Vite / Static SPA ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`BeautyFlow server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
