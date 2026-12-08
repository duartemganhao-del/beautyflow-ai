import type {
  AdminClinicOverview,
  Appointment,
  AppointmentStatus,
  BootstrapResponse,
  ChatApiRequest,
  ChatApiResponse,
  ClinicProfile,
  ClinicSummary,
  Lead,
  LeadFollowupResponse,
  StaffAlert,
  WhatsAppChecklistItem,
  WhatsAppConnectionStatus,
  WhatsAppWebhookEvent,
} from '../types';
import {
  generateLocalFallbackReply,
  generateLocalFollowupMessage,
} from '../utils/localAiFallback';

export interface AiEngineStatus {
  geminiConfigured: boolean;
  model: string;
}

export async function fetchBootstrap(): Promise<BootstrapResponse | null> {
  try {
    const res = await fetch('/api/bootstrap');
    if (!res.ok) return null;
    return (await res.json()) as BootstrapResponse;
  } catch {
    return null;
  }
}

export async function loginStaff(
  email: string,
  password: string
): Promise<{ data?: BootstrapResponse; error?: string }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const json = (await res.json()) as BootstrapResponse & { error?: string };
  if (!res.ok) return { error: json.error || 'Erro ao iniciar sessão.' };
  return { data: json };
}

export async function registerClinicAccountApi(payload: {
  email: string;
  password: string;
  clinicName: string;
  whatsappNumber: string;
}): Promise<{ data?: BootstrapResponse; error?: string }> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as BootstrapResponse & { error?: string };
  if (!res.ok) return { error: json.error || 'Erro ao criar conta da clínica.' };
  return { data: json };
}

export async function logoutAccount(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' });
}

export async function createAdditionalClinicApi(payload: {
  clinicName: string;
  phone: string;
  address: string;
  email: string;
}): Promise<{ data?: BootstrapResponse; error?: string }> {
  const res = await fetch('/api/clinics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as BootstrapResponse & { error?: string };
  if (!res.ok) return { error: json.error || 'Erro ao criar clínica.' };
  return { data: json };
}

export async function switchClinicApi(
  clinicId: string
): Promise<BootstrapResponse | null> {
  const res = await fetch('/api/clinics/switch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinicId }),
  });
  if (!res.ok) return null;
  return (await res.json()) as BootstrapResponse;
}

export async function persistClinicServer(clinic: ClinicProfile): Promise<void> {
  await fetch('/api/clinic', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(clinic),
  }).catch(() => {});
}

export async function updateClinicWhatsAppNumberApi(whatsappNumber: string): Promise<{
  clinic?: ClinicProfile;
  clinics?: ClinicSummary[];
  error?: string;
}> {
  try {
    const res = await fetch('/api/clinic/whatsapp-number', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ whatsappNumber }),
    });
    const json = (await res.json()) as {
      clinic?: ClinicProfile;
      clinics?: ClinicSummary[];
      error?: string;
    };
    if (!res.ok) {
      return { error: json.error || 'Não foi possível atualizar o número de WhatsApp.' };
    }
    return json;
  } catch {
    return { error: 'Erro de ligação ao servidor.' };
  }
}

export async function fetchAdminClinicsApi(): Promise<AdminClinicOverview[]> {
  try {
    const res = await fetch('/api/admin/clinics');
    if (!res.ok) return [];
    const json = (await res.json()) as { clinics?: AdminClinicOverview[] | null } | null;
    return Array.isArray(json?.clinics) ? json.clinics : [];
  } catch {
    return [];
  }
}

export async function updateAdminClinicWhatsAppApi(
  clinicId: string,
  payload: { whatsappPhoneNumberId?: string; whatsappActive: boolean }
): Promise<{
  clinic?: ClinicProfile;
  clinicsAdmin?: AdminClinicOverview[];
  clinics?: ClinicSummary[];
  error?: string;
}> {
  try {
    const res = await fetch(
      `/api/admin/clinics/${encodeURIComponent(clinicId)}/whatsapp`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    const json = (await res.json()) as {
      clinic?: ClinicProfile;
      clinicsAdmin?: AdminClinicOverview[];
      clinics?: ClinicSummary[];
      error?: string;
    };
    if (!res.ok) {
      return { error: json.error || 'Não foi possível atualizar o estado WhatsApp da clínica.' };
    }
    return json;
  } catch {
    return { error: 'Erro de ligação ao servidor.' };
  }
}

export async function persistAppointmentsServer(
  appointments: Appointment[]
): Promise<void> {
  await fetch('/api/appointments', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appointments }),
  }).catch(() => {});
}

export async function updateBookingStatusServer(
  id: string,
  status: AppointmentStatus
): Promise<{
  appointment?: Appointment;
  whatsapp?: { sent: boolean; warning?: string; message?: string };
  calendar?: { status: string; message: string; eventId?: string };
  error?: string;
}> {
  try {
    const res = await fetch(
      `/api/bookings/${encodeURIComponent(id)}/status`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      }
    );
    const json = (await res.json()) as {
      appointment?: Appointment;
      whatsapp?: { sent: boolean; warning?: string; message?: string };
      calendar?: { status: string; message: string; eventId?: string };
      error?: string;
    };
    if (!res.ok) {
      return { error: json.error || 'Não foi possível atualizar a marcação.' };
    }
    return json;
  } catch {
    return { error: 'Erro de ligação ao servidor.' };
  }
}

export async function persistLeadsServer(leads: Lead[]): Promise<void> {
  await fetch('/api/leads', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ leads }),
  }).catch(() => {});
}

export async function persistChecklistServer(
  checklist: WhatsAppChecklistItem[]
): Promise<void> {
  await fetch('/api/checklist', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ checklist }),
  }).catch(() => {});
}

export async function markAlertsReadServer(alertId?: string): Promise<StaffAlert[]> {
  try {
    const res = await fetch('/api/alerts/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alertId }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { alerts: StaffAlert[] };
    return data.alerts;
  } catch {
    return [];
  }
}

export async function fetchAiStatus(): Promise<AiEngineStatus> {
  try {
    const res = await fetch('/api/ai-status');
    if (!res.ok) {
      return { geminiConfigured: false, model: 'gemini-2.5-flash' };
    }
    return (await res.json()) as AiEngineStatus;
  } catch {
    return { geminiConfigured: false, model: 'gemini-2.5-flash' };
  }
}

export async function sendSimulatorMessage(
  payload: ChatApiRequest
): Promise<ChatApiResponse> {
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as ChatApiResponse;
  } catch (err) {
    const reason =
      err instanceof Error ? err.message : 'Servidor temporariamente indisponível.';
    const fb = generateLocalFallbackReply(
      payload.messages,
      payload.clinic,
      payload.appointments,
      payload.referenceDate,
      reason
    );
    return {
      reply: fb.reply,
      inspector: fb.inspector,
      source: fb.source,
      fallbackReason: fb.fallbackReason,
      createdAppointment: fb.createdAppointment
        ? {
            ...fb.createdAppointment,
            id: `apt-${Date.now().toString(36)}`,
            createdAt: new Date().toISOString(),
          }
        : undefined,
    };
  }
}

export async function generateLeadFollowupDraft(
  clinic: ClinicProfile,
  lead: Lead
): Promise<LeadFollowupResponse> {
  try {
    const res = await fetch('/api/lead-followup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clinic, lead }),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as LeadFollowupResponse;
  } catch (err) {
    const reason =
      err instanceof Error ? err.message : 'Servidor temporariamente indisponível.';
    return {
      message: generateLocalFollowupMessage(clinic, lead),
      source: 'local-fallback',
      fallbackReason: reason,
    };
  }
}

export interface SendLeadFollowupResponse {
  ok: boolean;
  lead?: Lead;
  delivered?: boolean;
  error?: string;
  windowExpired?: boolean;
  waUrl?: string;
}

export async function sendLeadFollowup(
  leadId: string,
  messageText: string
): Promise<SendLeadFollowupResponse> {
  const response = await fetch(`/api/leads/${encodeURIComponent(leadId)}/send-followup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messageText }),
  });
  const body = await response.json().catch(() => ({})) as SendLeadFollowupResponse;
  if (!response.ok) {
    return body;
  }
  return body;
}

export async function fetchWhatsAppStatus(): Promise<WhatsAppConnectionStatus | null> {
  try {
    const res = await fetch('/api/whatsapp/status');
    if (!res.ok) return null;
    const json = (await res.json()) as Partial<WhatsAppConnectionStatus> | null;
    if (!json) return null;
    const recentEvents = Array.isArray(json.recentEvents)
      ? json.recentEvents
      : Array.isArray(json.logs)
        ? json.logs
        : [];
    return {
      accessTokenConfigured: Boolean(json.accessTokenConfigured),
      phoneNumberIdConfigured: Boolean(json.phoneNumberIdConfigured),
      verifyTokenConfigured: Boolean(json.verifyTokenConfigured),
      appSecretConfigured: Boolean(json.appSecretConfigured),
      alertWebhookConfigured: Boolean(json.alertWebhookConfigured),
      webhookPath: json.webhookPath ?? '/api/whatsapp/webhook',
      publicWebhookUrl: json.publicWebhookUrl ?? json.webhookUrl ?? '',
      recentEvents,
      configured: Boolean(json.configured),
      verifyToken: json.verifyToken ?? '',
      webhookUrl: json.webhookUrl ?? json.publicWebhookUrl ?? '',
      logs: recentEvents,
      clinics: Array.isArray(json.clinics) ? json.clinics : [],
    };
  } catch {
    return null;
  }
}

export async function sendTestWhatsAppMessage(
  to: string,
  text: string
): Promise<{ ok: boolean; message?: string; error?: string }> {
  try {
    const res = await fetch('/api/whatsapp/test-send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, text }),
    });
    const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
    if (!res.ok) {
      return { ok: false, error: json.error || `Erro HTTP ${res.status}` };
    }
    return { ok: true, message: json.message };
  } catch {
    return { ok: false, error: 'Erro de ligação ao servidor.' };
  }
}

export async function simulateInboundWhatsAppWebhook(payload: {
  from: string;
  senderName: string;
  text: string;
}): Promise<{
  ok: boolean;
  bootstrap?: BootstrapResponse;
  recentEvents?: WhatsAppWebhookEvent[];
  error?: string;
}> {
  try {
    const res = await fetch('/api/whatsapp/simulate-inbound', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      bootstrap?: BootstrapResponse;
      recentEvents?: WhatsAppWebhookEvent[];
      error?: string;
    };
    if (!res.ok) {
      return { ok: false, error: json.error || `Erro HTTP ${res.status}` };
    }
    return {
      ok: true,
      bootstrap: json.bootstrap,
      recentEvents: json.recentEvents,
    };
  } catch {
    return { ok: false, error: 'Erro de ligação ao servidor.' };
  }
}
