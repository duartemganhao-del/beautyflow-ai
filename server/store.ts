import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import type {
  AdminClinicOverview,
  Appointment,
  AuthUserPublic,
  ClinicProfile,
  ClinicSummary,
  Lead,
  StaffAlert,
  WhatsAppChecklistItem,
  WhatsAppWebhookEvent,
} from '../src/types.ts';
import { DEFAULT_WEEKLY_SCHEDULE } from '../src/types.ts';
import { hashPassword } from './auth.ts';
import { generateCalendarFeedToken } from './calendarSync.ts';

export const ADMIN_USER_ID = 'user-platform-admin';

export interface StoredUser extends AuthUserPublic {
  passwordHash: string;
}

export interface WhatsAppThreadMessage {
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

export interface ClinicTenantRecord {
  id: string;
  ownerEmail?: string;
  clinic: ClinicProfile;
  appointments: Appointment[];
  leads: Lead[];
  checklist: WhatsAppChecklistItem[];
  alerts: StaffAlert[];
  whatsappThreads: Record<string, WhatsAppThreadMessage[]>;
}

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.warn(
    'DATABASE_URL não está definido. Configure a ligação PostgreSQL/Supabase antes de usar a persistência.'
  );
}

export const pool = databaseUrl
  ? new Pool({
      connectionString: databaseUrl,
      ssl: { rejectUnauthorized: false },
    })
  : null;

const EMPTY_CLINIC: ClinicProfile = {
  name: '',
  address: '',
  phone: '',
  email: '',
  schedule: DEFAULT_WEEKLY_SCHEDULE.map((day) => ({ ...day })),
  services: [],
  faqs: [],
  cancellationPolicy: '',
  escalationRules: [],
  holidayNote: '',
  whatsappActive: false,
};

function emptyTenant(): ClinicTenantRecord {
  return {
    id: '',
    clinic: { ...EMPTY_CLINIC },
    appointments: [],
    leads: [],
    checklist: [],
    alerts: [],
    whatsappThreads: {},
  };
}

function normalizeClinicProfile(profile: ClinicProfile | null | undefined): ClinicProfile {
  const base = profile ?? EMPTY_CLINIC;
  return {
    ...base,
    schedule:
      Array.isArray(base.schedule) && base.schedule.length === 7
        ? base.schedule
        : DEFAULT_WEEKLY_SCHEDULE.map((day) => ({ ...day })),
  };
}

function requirePool(): Pool {
  if (!pool) {
    throw new Error('DATABASE_URL não está definido; persistência PostgreSQL indisponível.');
  }
  return pool;
}

function serializeJsonParam(value: unknown): string {
  return JSON.stringify(value ?? null);
}

function parseJsonValue<T>(value: T | string | null | undefined, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
  client?: PoolClient
): Promise<T[]> {
  const result = await (client ?? requirePool()).query<T>(text, values);
  return result.rows;
}

function rowToUser(row: {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: 'admin' | 'clinic';
  clinic_ids: string[] | null;
  is_demo_account: boolean | null;
}): StoredUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    clinicIds: row.clinic_ids ?? [],
    isDemoAccount: row.is_demo_account ?? undefined,
  };
}

function createAdminUser(): StoredUser {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('ADMIN_EMAIL e ADMIN_PASSWORD são obrigatórios para iniciar o servidor.');
  }
  return {
    id: ADMIN_USER_ID,
    name: 'Administrador',
    email,
    passwordHash: hashPassword(password),
    role: 'admin',
    clinicIds: [],
  };
}

export async function initializeDatabase(): Promise<void> {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'clinic')),
      clinic_ids TEXT[] NOT NULL DEFAULT '{}',
      is_demo_account BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS clinics (
      id TEXT PRIMARY KEY,
      owner_email TEXT,
      profile JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ
    );
    ALTER TABLE appointments
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;
    ALTER TABLE appointments
      ALTER COLUMN created_at DROP DEFAULT;
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ
    );
    ALTER TABLE bookings
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;
    ALTER TABLE bookings
      ALTER COLUMN created_at DROP DEFAULT;
    CREATE INDEX IF NOT EXISTS appointments_clinic_id_idx ON appointments(clinic_id);
    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS leads_clinic_id_idx ON leads(clinic_id);
    CREATE TABLE IF NOT EXISTS checklists (
      clinic_id TEXT PRIMARY KEY REFERENCES clinics(id) ON DELETE CASCADE,
      payload JSONB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS alerts_clinic_id_idx ON alerts(clinic_id);
    CREATE TABLE IF NOT EXISTS whatsapp_threads (
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (clinic_id, phone)
    );
    ALTER TABLE whatsapp_threads
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    CREATE TABLE IF NOT EXISTS webhook_events (
      id TEXT PRIMARY KEY,
      clinic_id TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS webhook_events_clinic_id_idx ON webhook_events(clinic_id);
    CREATE TABLE IF NOT EXISTS processed_wamids (
      wamid TEXT PRIMARY KEY,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const admin = createAdminUser();
  await pool.query(
    `INSERT INTO users (id, name, email, password_hash, role, clinic_ids, is_demo_account)
     VALUES ($1, $2, $3, $4, 'admin', '{}', FALSE)
     ON CONFLICT (email) DO UPDATE SET
       id = EXCLUDED.id,
       name = EXCLUDED.name,
       password_hash = EXCLUDED.password_hash,
       role = 'admin',
       clinic_ids = '{}',
       is_demo_account = FALSE`,
    [admin.id, admin.name, admin.email, admin.passwordHash]
  );
  await pool.query(
    `DELETE FROM users WHERE role = 'admin' AND email <> $1`,
    [admin.email]
  );
}

export function getPublicUser(user: StoredUser): AuthUserPublic {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    clinicIds: user.clinicIds,
    isDemoAccount: user.isDemoAccount,
  };
}

export async function findUserById(userId: string): Promise<StoredUser | undefined> {
  const rows = await query<{
    id: string; name: string; email: string; password_hash: string;
    role: 'admin' | 'clinic'; clinic_ids: string[] | null; is_demo_account: boolean | null;
  }>(
    'SELECT id, name, email, password_hash, role, clinic_ids, is_demo_account FROM users WHERE id = $1',
    [userId]
  );
  return rows[0] ? rowToUser(rows[0]) : undefined;
}

export async function findUserByEmail(email: string): Promise<StoredUser | undefined> {
  const rows = await query<{
    id: string; name: string; email: string; password_hash: string;
    role: 'admin' | 'clinic'; clinic_ids: string[] | null; is_demo_account: boolean | null;
  }>(
    'SELECT id, name, email, password_hash, role, clinic_ids, is_demo_account FROM users WHERE LOWER(email) = LOWER($1)',
    [email.trim()]
  );
  return rows[0] ? rowToUser(rows[0]) : undefined;
}

export async function getAdminUser(): Promise<StoredUser> {
  const admin = await findUserByEmail(process.env.ADMIN_EMAIL ?? '');
  if (!admin) throw new Error('A conta de administrador não está inicializada.');
  return admin;
}

function newClinicProfile(
  name: string,
  phone: string,
  address = '',
  email = ''
): ClinicProfile {
  return {
    ...EMPTY_CLINIC,
    name: name.trim(),
    phone: phone.trim(),
    email: email.trim(),
    address: address.trim(),
    whatsappDisplayNumber: phone.trim(),
    calendarFeedToken: generateCalendarFeedToken(),
  };
}

/**
 * Garante que a clínica tem um token para o link .ics de saída. Clínicas criadas antes desta
 * funcionalidade recebem um token na primeira leitura; o UPDATE condicional evita que dois
 * pedidos em simultâneo gravem tokens diferentes.
 */
async function ensureCalendarFeedToken(clinicId: string, profile: ClinicProfile): Promise<ClinicProfile> {
  if (profile.calendarFeedToken) return profile;
  const updated = await query<{ token: string | null }>(
    `UPDATE clinics
     SET profile = jsonb_set(profile, '{calendarFeedToken}', to_jsonb($1::text))
     WHERE id = $2 AND COALESCE(profile->>'calendarFeedToken', '') = ''
     RETURNING profile->>'calendarFeedToken' AS token`,
    [generateCalendarFeedToken(), clinicId]
  );
  const token =
    updated[0]?.token ??
    (await query<{ token: string | null }>(
      `SELECT profile->>'calendarFeedToken' AS token FROM clinics WHERE id = $1`,
      [clinicId]
    ))[0]?.token;
  return token ? { ...profile, calendarFeedToken: token } : profile;
}

export async function registerClinicAccount(input: {
  email: string;
  password: string;
  clinicName: string;
  whatsappNumber: string;
}): Promise<{ user: StoredUser; tenant: ClinicTenantRecord }> {
  const db = requirePool();
  const client = await db.connect();
  const cleanEmail = input.email.trim().toLowerCase();
  const clinicId = `clinic-${Date.now().toString(36)}`;
  const userId = `user-${Date.now().toString(36)}`;
  const tenant: ClinicTenantRecord = {
    id: clinicId,
    ownerEmail: cleanEmail,
    clinic: newClinicProfile(input.clinicName, input.whatsappNumber, '', cleanEmail),
    appointments: [],
    leads: [],
    checklist: [],
    alerts: [],
    whatsappThreads: {},
  };
  const user: StoredUser = {
    id: userId,
    name: input.clinicName.trim(),
    email: cleanEmail,
    passwordHash: hashPassword(input.password),
    role: 'clinic',
    clinicIds: [clinicId],
  };

  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO clinics (id, owner_email, profile) VALUES ($1, $2, $3)`,
      [clinicId, cleanEmail, serializeJsonParam(tenant.clinic)]
    );
    await client.query(
      `INSERT INTO users (id, name, email, password_hash, role, clinic_ids, is_demo_account)
       VALUES ($1, $2, $3, $4, 'clinic', $5, FALSE)`,
      [user.id, user.name, user.email, user.passwordHash, user.clinicIds]
    );
    await client.query('COMMIT');
    return { user, tenant };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function createAdditionalClinicForUser(
  userId: string,
  input: { clinicName: string; phone: string; address: string; email: string }
): Promise<ClinicTenantRecord> {
  const clinicId = `clinic-${Date.now().toString(36)}`;
  const cleanPhone = input.phone.trim();
  const tenant: ClinicTenantRecord = {
    id: clinicId,
    ownerEmail: input.email.trim() || undefined,
    clinic: newClinicProfile(input.clinicName, cleanPhone, input.address, input.email),
    appointments: [],
    leads: [],
    checklist: [],
    alerts: [],
    whatsappThreads: {},
  };
  const user = await findUserById(userId);
  if (!user) throw new Error('Utilizador não encontrado.');
  await query(
    `INSERT INTO clinics (id, owner_email, profile) VALUES ($1, $2, $3)`,
    [clinicId, tenant.ownerEmail ?? null, serializeJsonParam(tenant.clinic)]
  );
  const clinicIds = [...new Set([...user.clinicIds, clinicId])];
  await query('UPDATE users SET clinic_ids = $1 WHERE id = $2', [clinicIds, userId]);
  return tenant;
}

async function getTenantRows(clinicId: string): Promise<ClinicTenantRecord | null> {
  if (!clinicId) return null;
  const clinics = await query<{ id: string; owner_email: string | null; profile: ClinicProfile }>(
    'SELECT id, owner_email, profile FROM clinics WHERE id = $1',
    [clinicId]
  );
  const clinic = clinics[0];
  if (!clinic) return null;
  const [appointments, leads, checklist, alerts, threads] = await Promise.all([
    query<{ payload: Appointment }>('SELECT payload FROM appointments WHERE clinic_id = $1 ORDER BY created_at DESC', [clinicId]),
    query<{ payload: Lead }>('SELECT payload FROM leads WHERE clinic_id = $1 ORDER BY created_at DESC', [clinicId]),
    query<{ payload: WhatsAppChecklistItem[] }>('SELECT payload FROM checklists WHERE clinic_id = $1', [clinicId]),
    query<{ payload: StaffAlert }>('SELECT payload FROM alerts WHERE clinic_id = $1 ORDER BY created_at DESC LIMIT 50', [clinicId]),
    query<{ phone: string; payload: WhatsAppThreadMessage[] }>('SELECT phone, payload FROM whatsapp_threads WHERE clinic_id = $1', [clinicId]),
  ]);
  const profile = await ensureCalendarFeedToken(
    clinic.id,
    normalizeClinicProfile(parseJsonValue<ClinicProfile>(clinic.profile, EMPTY_CLINIC))
  );
  return {
    id: clinic.id,
    ownerEmail: clinic.owner_email ?? undefined,
    clinic: profile,
    appointments: appointments.map((row) =>
      parseJsonValue<Appointment>(row.payload, {} as Appointment)
    ).filter((appointment) => Boolean(appointment?.id)),
    leads: leads.map((row) =>
      parseJsonValue<Lead>(row.payload, {} as Lead)
    ).filter((lead) => Boolean(lead?.id)),
    checklist: parseJsonValue<WhatsAppChecklistItem[]>(
      checklist[0]?.payload,
      []
    ),
    alerts: alerts.map((row) =>
      parseJsonValue<StaffAlert>(row.payload, {} as StaffAlert)
    ).filter((alert) => Boolean(alert?.id)),
    whatsappThreads: Object.fromEntries(
      threads.map((row) => [
        row.phone,
        parseJsonValue<WhatsAppThreadMessage[]>(row.payload, []),
      ])
    ),
  };
}

export async function getTenant(clinicId: string): Promise<ClinicTenantRecord> {
  return (await getTenantRows(clinicId)) ?? emptyTenant();
}

export async function tenantExists(clinicId: string): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM clinics WHERE id = $1) AS exists',
    [clinicId]
  );
  return Boolean(rows[0]?.exists);
}

export async function findTenantByPhoneNumberId(
  phoneNumberId: string
): Promise<ClinicTenantRecord> {
  const rows = await query<{ id: string }>(
    `SELECT id FROM clinics WHERE profile->>'whatsappPhoneNumberId' = $1 LIMIT 1`,
    [phoneNumberId]
  );
  return getTenant(rows[0]?.id ?? '');
}

async function clinicSummaries(where = '', values: unknown[] = []): Promise<ClinicSummary[]> {
  const rows = await query<{
    id: string; name: string; phone: string; email: string;
    whatsapp_display_number: string | null; whatsapp_phone_number_id: string | null;
    whatsapp_active: boolean | null;
  }>(
    `SELECT id, profile->>'name' AS name, profile->>'phone' AS phone,
      profile->>'email' AS email, profile->>'whatsappDisplayNumber' AS whatsapp_display_number,
      profile->>'whatsappPhoneNumberId' AS whatsapp_phone_number_id,
      COALESCE((profile->>'whatsappActive')::boolean, FALSE) AS whatsapp_active
     FROM clinics ${where}`,
    values
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    whatsappDisplayNumber: row.whatsapp_display_number ?? row.phone,
    whatsappPhoneNumberId: row.whatsapp_phone_number_id ?? undefined,
    whatsappActive: Boolean(row.whatsapp_active),
  }));
}

export async function listClinicsForUser(user: StoredUser): Promise<ClinicSummary[]> {
  if (user.role === 'admin') return clinicSummaries('ORDER BY created_at ASC');
  if (user.clinicIds.length === 0) return [];
  return clinicSummaries('WHERE id = ANY($1) ORDER BY created_at ASC', [user.clinicIds]);
}

export async function listAllClinicsAdmin(): Promise<AdminClinicOverview[]> {
  const rows = await query<{
    id: string; owner_email: string | null; name: string | null; phone: string | null; email: string | null;
    whatsapp_display_number: string | null; whatsapp_phone_number_id: string | null;
    whatsapp_active: boolean | null; appointments_count: string; leads_count: string;
  }>(
    `SELECT c.id, c.owner_email, c.profile->>'name' AS name, c.profile->>'phone' AS phone,
      c.profile->>'email' AS email, c.profile->>'whatsappDisplayNumber' AS whatsapp_display_number,
      c.profile->>'whatsappPhoneNumberId' AS whatsapp_phone_number_id,
      COALESCE((c.profile->>'whatsappActive')::boolean, FALSE) AS whatsapp_active,
      (SELECT COUNT(*) FROM appointments a WHERE a.clinic_id = c.id) AS appointments_count,
      (SELECT COUNT(*) FROM leads l WHERE l.clinic_id = c.id) AS leads_count
     FROM clinics c ORDER BY c.created_at ASC`
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name ?? '',
    phone: row.phone ?? '',
    email: row.email ?? '',
    ownerEmail: row.owner_email ?? undefined,
    whatsappDisplayNumber: row.whatsapp_display_number ?? row.phone ?? '',
    whatsappPhoneNumberId: row.whatsapp_phone_number_id ?? undefined,
    whatsappActive: Boolean(row.whatsapp_active),
    whatsappConnected: Boolean(row.whatsapp_active && row.whatsapp_phone_number_id),
    appointmentsCount: Number(row.appointments_count),
    leadsCount: Number(row.leads_count),
  }));
}

export async function updateClinicWhatsAppActivation(
  clinicId: string,
  patch: { whatsappPhoneNumberId?: string; whatsappActive: boolean }
): Promise<ClinicTenantRecord | null> {
  const tenant = await getTenantRows(clinicId);
  if (!tenant) return null;
  tenant.clinic = {
    ...tenant.clinic,
    whatsappPhoneNumberId: patch.whatsappPhoneNumberId?.trim() || undefined,
    whatsappActive: patch.whatsappActive,
  };
  await query('UPDATE clinics SET profile = $1 WHERE id = $2', [serializeJsonParam(tenant.clinic), clinicId]);
  return tenant;
}

export async function updateClinicDisplayWhatsAppNumber(
  clinicId: string,
  whatsappNumber: string
): Promise<ClinicTenantRecord | null> {
  const tenant = await getTenantRows(clinicId);
  if (!tenant) return null;
  tenant.clinic = { ...tenant.clinic, whatsappDisplayNumber: whatsappNumber.trim() };
  await query('UPDATE clinics SET profile = $1 WHERE id = $2', [serializeJsonParam(tenant.clinic), clinicId]);
  return tenant;
}

export async function updateTenantClinic(
  clinicId: string,
  clinic: ClinicProfile,
  allowAdminFields: boolean
): Promise<ClinicTenantRecord> {
  const tenant = await getTenant(clinicId);
  const next = normalizeClinicProfile(clinic);
  if (!allowAdminFields) {
    next.whatsappPhoneNumberId = tenant.clinic.whatsappPhoneNumberId;
    next.whatsappActive = tenant.clinic.whatsappActive;
  }
  // O token do feed .ics é gerido apenas pelo servidor.
  next.calendarFeedToken = tenant.clinic.calendarFeedToken;
  next.externalIcsUrl = clinic.externalIcsUrl?.trim() || undefined;
  next.googleCalendarId = clinic.googleCalendarId?.trim() || undefined;
  await query('UPDATE clinics SET profile = $1 WHERE id = $2', [serializeJsonParam(next), clinicId]);
  return { ...tenant, clinic: next };
}

function normalizeAppointment(appointment: Appointment): Appointment {
  const digits = appointment.clientPhone.replace(/\D/g, '');
  const normalizedDigits = /^9\d{8}$/.test(digits)
    ? `351${digits}`
    : digits;
  return {
    ...appointment,
    clientPhone: normalizedDigits ? `+${normalizedDigits}` : '',
  };
}

export async function saveTenantAppointments(
  clinicId: string,
  appointments: Appointment[]
): Promise<void> {
  const normalized = appointments.map(normalizeAppointment);
  const client = await requirePool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM appointments WHERE clinic_id = $1', [clinicId]);
    for (const appointment of normalized) {
      const createdAt =
        parseActivityTimestamp(appointment.createdAt)
          ? new Date(parseActivityTimestamp(appointment.createdAt)).toISOString()
          : new Date().toISOString();
      await client.query(
        'INSERT INTO appointments (id, clinic_id, payload, created_at) VALUES ($1, $2, $3, $4)',
        [appointment.id, clinicId, serializeJsonParam(appointment), createdAt]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function addTenantAppointment(
  clinicId: string,
  appointment: Appointment
): Promise<void> {
  const normalized = normalizeAppointment(appointment);
  const createdAt = new Date().toISOString();
  await query(
    `INSERT INTO appointments (id, clinic_id, payload, created_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE
     SET payload = EXCLUDED.payload,
         created_at = COALESCE(appointments.created_at, EXCLUDED.created_at)`,
    [normalized.id, clinicId, serializeJsonParam(normalized), createdAt]
  );
}

/** Grava (ou remove, com `null`) o ID do evento externo de uma marcação. */
export async function setAppointmentExternalEventId(
  clinicId: string,
  appointmentId: string,
  externalEventId: string | null
): Promise<void> {
  if (externalEventId) {
    await query(
      `UPDATE appointments
       SET payload = jsonb_set(payload, '{externalEventId}', to_jsonb($1::text))
       WHERE id = $2 AND clinic_id = $3`,
      [externalEventId, appointmentId, clinicId]
    );
    return;
  }
  await query(
    `UPDATE appointments SET payload = payload - 'externalEventId'
     WHERE id = $1 AND clinic_id = $2`,
    [appointmentId, clinicId]
  );
}

export async function saveTenantLeads(clinicId: string, leads: Lead[]): Promise<void> {
  const client = await requirePool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM leads WHERE clinic_id = $1', [clinicId]);
    for (const lead of leads) {
      await client.query('INSERT INTO leads (id, clinic_id, payload) VALUES ($1, $2, $3)', [
        lead.id, clinicId, serializeJsonParam(lead),
      ]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function upsertLeadOptOutByPhone(
  clinicId: string,
  phone: string,
  senderName: string
): Promise<Lead> {
  const tenant = await getTenant(clinicId);
  const digits = phone.replace(/\D/g, '').slice(-9);
  const existing = tenant.leads.find(
    (lead) => lead.contact.replace(/\D/g, '').slice(-9) === digits
  );
  const today = new Date().toISOString().slice(0, 10);
  if (existing) {
    const updated = {
      ...existing,
      rgpdOptOut: true,
      status: 'Não Contactar (RGPD)' as const,
      lastContactDate: today,
      notes: `${existing.notes} | Pedido automático de Opt-Out via WhatsApp.`,
    };
    await query('UPDATE leads SET payload = $1 WHERE id = $2 AND clinic_id = $3', [
      serializeJsonParam(updated), updated.id, clinicId,
    ]);
    return updated;
  }
  const created: Lead = {
    id: `lead-${Date.now().toString(36)}`,
    name: senderName,
    contact: `+${phone.replace(/^\+/, '')}`,
    source: 'WhatsApp',
    serviceOfInterest: 'Atendimento Geral WhatsApp',
    lastContactDate: today,
    notes: 'Solicitou Opt-Out RGPD diretamente por mensagem WhatsApp.',
    status: 'Não Contactar (RGPD)',
    rgpdOptOut: true,
  };
  await query('INSERT INTO leads (id, clinic_id, payload) VALUES ($1, $2, $3)', [
    created.id, clinicId, serializeJsonParam(created),
  ]);
  return created;
}

export async function saveTenantChecklist(
  clinicId: string,
  checklist: WhatsAppChecklistItem[]
): Promise<void> {
  await query(
    `INSERT INTO checklists (clinic_id, payload) VALUES ($1, $2)
     ON CONFLICT (clinic_id) DO UPDATE SET payload = EXCLUDED.payload`,
    [clinicId, serializeJsonParam(checklist)]
  );
}

export async function addStaffAlert(alert: StaffAlert): Promise<void> {
  await query('INSERT INTO alerts (id, clinic_id, payload) VALUES ($1, $2, $3)', [
    alert.id, alert.clinicId, serializeJsonParam(alert),
  ]);
}

export async function markAllAlertsRead(clinicId: string): Promise<StaffAlert[]> {
  const tenant = await getTenant(clinicId);
  const alerts = tenant.alerts.map((alert) => ({ ...alert, read: true }));
  for (const alert of alerts) {
    await query('UPDATE alerts SET payload = $1 WHERE id = $2 AND clinic_id = $3', [
      serializeJsonParam(alert), alert.id, clinicId,
    ]);
  }
  return alerts;
}

export async function markAlertRead(clinicId: string, alertId: string): Promise<StaffAlert[]> {
  const tenant = await getTenant(clinicId);
  const alerts = tenant.alerts.map((alert) =>
    alert.id === alertId ? { ...alert, read: true } : alert
  );
  const target = alerts.find((alert) => alert.id === alertId);
  if (target) {
    await query('UPDATE alerts SET payload = $1 WHERE id = $2 AND clinic_id = $3', [
      serializeJsonParam(target), target.id, clinicId,
    ]);
  }
  return alerts;
}

export async function appendWhatsAppThreadTurn(
  clinicId: string,
  phone: string,
  userText: string,
  assistantReply: string
): Promise<void> {
  const tenant = await getTenant(clinicId);
  const thread = tenant.whatsappThreads[phone] ?? [];
  const now = new Date().toISOString();
  const updated = [
    ...thread,
    { role: 'user' as const, text: userText, timestamp: now },
    { role: 'assistant' as const, text: assistantReply, timestamp: now },
  ].slice(-20);
  await query(
    `INSERT INTO whatsapp_threads (clinic_id, phone, payload) VALUES ($1, $2, $3)
     ON CONFLICT (clinic_id, phone) DO UPDATE
     SET payload = EXCLUDED.payload, updated_at = NOW()`,
    [clinicId, phone, serializeJsonParam(updated)]
  );
}

export async function appendWhatsAppAssistantMessage(
  clinicId: string,
  phone: string,
  assistantText: string
): Promise<void> {
  const tenant = await getTenant(clinicId);
  const thread = tenant.whatsappThreads[phone] ?? [];
  const now = new Date().toISOString();
  const updated = [
    ...thread,
    { role: 'assistant' as const, text: assistantText, timestamp: now },
  ].slice(-20);
  await query(
    `INSERT INTO whatsapp_threads (clinic_id, phone, payload) VALUES ($1, $2, $3)
     ON CONFLICT (clinic_id, phone) DO UPDATE
     SET payload = EXCLUDED.payload, updated_at = NOW()`,
    [clinicId, phone, serializeJsonParam(updated)]
  );
  await query(
    'UPDATE whatsapp_threads SET updated_at = NOW() WHERE clinic_id = $1 AND phone = $2',
    [clinicId, phone]
  );
}

export async function getWhatsAppThread(
  clinicId: string,
  phone: string
): Promise<WhatsAppThreadMessage[]> {
  const rows = await query<{ payload: WhatsAppThreadMessage[] | string | null }>(
    'SELECT payload FROM whatsapp_threads WHERE clinic_id = $1 AND phone = $2',
    [clinicId, phone]
  );
  return parseJsonValue<WhatsAppThreadMessage[]>(rows[0]?.payload, []);
}

function normalizeLeadPhone(phone: string): string {
  let digits = phone.trim().replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^3519\d{8}$/.test(digits)) return digits;
  if (/^9\d{8}$/.test(digits)) return `351${digits}`;
  return digits;
}

function leadPhoneSuffix(phone: string): string {
  const normalized = normalizeLeadPhone(phone);
  return normalized.length > 9 ? normalized.slice(-9) : normalized;
}

function leadPhonesMatch(left: string, right: string): boolean {
  const normalizedLeft = normalizeLeadPhone(left);
  const normalizedRight = normalizeLeadPhone(right);
  if (!normalizedLeft || !normalizedRight) return false;
  return normalizedLeft === normalizedRight;
}

function parseActivityTimestamp(value: unknown): number {
  if (typeof value !== 'string' && typeof value !== 'number') return 0;
  const text = String(value).trim();
  if (!text) return 0;

  const numericTimestamp = Number(text);
  if (Number.isFinite(numericTimestamp)) {
    const milliseconds =
      numericTimestamp < 100000000000
        ? numericTimestamp * 1000
        : numericTimestamp;
    return milliseconds;
  }

  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function extractThreadClientName(messages: WhatsAppThreadMessage[], phone: string): string {
  for (const message of messages) {
    if (message.role !== 'user') continue;
    const text = message.text.trim();
    const explicit =
      /(?:chamo[\s-]*me|o meu nome (?:e|é)|nome(?: e apelido)?[:\s]+|sou)\s+([A-Za-zÀ-ÿ]+(?:\s+[A-Za-zÀ-ÿ]+){0,3})/iu.exec(text);
    if (explicit) {
      const name = explicit[1]
        .trim()
        .replace(/[.!?]+$/, '')
        .split(/\s+/)[0];
      if (name) return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    }
  }

  for (const message of messages) {
    if (message.role !== 'user') continue;
    const text = message.text.trim();
    if (/^[A-Za-zÀ-ÿ]+(?:\s+[A-Za-zÀ-ÿ]+){0,2}[.!?]?$/u.test(text) && text.length <= 50) {
      return text.replace(/[.!?]$/, '').trim();
    }
  }
  return `Cliente WhatsApp ${phone.replace(/^351/, '').slice(-9)}`;
}

export async function syncAbandonedWhatsAppThreadsToLeads(
  clinicId?: string
): Promise<number> {
  let found = 0;
  let created = 0;
  let updated = 0;
  try {
    const clinicRows = await query<{
      id: string;
      profile: ClinicProfile | string | null;
    }>('SELECT id, profile FROM clinics');

    const clinicById = new Map<string, ClinicProfile>();
    const clinicByPhoneNumberId = new Map<string, string>();
    const activeClinicIds: string[] = [];

    for (const clinicRow of clinicRows) {
      const id = clinicRow.id.trim();
      const profile = parseJsonValue<ClinicProfile>(clinicRow.profile, {} as ClinicProfile);
      clinicById.set(id, profile);
      if (profile?.whatsappActive === true) activeClinicIds.push(id);

      const phoneNumberId = profile?.whatsappPhoneNumberId?.trim();
      if (phoneNumberId) {
        clinicByPhoneNumberId.set(phoneNumberId.replace(/\D/g, ''), id);
      }
    }

    const uniqueActiveClinicId =
      activeClinicIds.length === 1 ? activeClinicIds[0] : undefined;

    const allThreadRows = await query<{
      clinic_id: string;
      phone: string;
      payload: WhatsAppThreadMessage[] | string | null;
      updated_at: string | Date | null;
    }>('SELECT clinic_id, phone, payload, updated_at FROM whatsapp_threads');

    const resolvedScope = clinicId?.trim()
      ? clinicById.has(clinicId.trim())
        ? clinicId.trim()
        : clinicByPhoneNumberId.get(clinicId.trim().replace(/\D/g, '')) ??
          uniqueActiveClinicId
      : undefined;

    const threadRows = allThreadRows.filter((threadRow) => {
      if (!resolvedScope) return !clinicId?.trim();

      const rawClinicId = threadRow.clinic_id?.trim();
      if (!rawClinicId) return false;
      if (rawClinicId === resolvedScope) return true;
      return clinicByPhoneNumberId.get(rawClinicId.replace(/\D/g, '')) === resolvedScope;
    });

    found = threadRows.length;
    const cutoff = Date.now() - 12 * 60 * 60 * 1000;

    for (const threadRow of threadRows) {
      const thread = parseJsonValue<WhatsAppThreadMessage[]>(threadRow.payload, []);
      if (thread.length === 0) {
        console.log(
          `[WhatsApp Lead Sync] skipped thread=${threadRow.phone} reason=empty_message_payload`
        );
        continue;
      }

      const phone = normalizeLeadPhone(threadRow.phone);
      if (!phone) {
        console.log(
          `[WhatsApp Lead Sync] skipped thread=${threadRow.phone} reason=invalid_phone_number`
        );
        continue;
      }
      const phoneSuffix = leadPhoneSuffix(phone);

      const rawClinicId = threadRow.clinic_id?.trim();
      let resolvedClinicId =
        rawClinicId && clinicById.has(rawClinicId)
          ? rawClinicId
          : clinicByPhoneNumberId.get(rawClinicId?.replace(/\D/g, '') ?? '');
      if (!resolvedClinicId && uniqueActiveClinicId) {
        resolvedClinicId = uniqueActiveClinicId;
      }

      if (!resolvedClinicId) {
        console.log(
          `[WhatsApp Lead Sync] skipped thread=${threadRow.phone} reason=clinic_not_resolved; threadClinicId=${rawClinicId || 'empty'}`
        );
        continue;
      }

      const [tenant, appointments, leadRows] = await Promise.all([
        getTenant(resolvedClinicId),
        query<{ payload: Appointment | string | null; created_at: string | Date | null }>(
          'SELECT payload, created_at FROM appointments WHERE clinic_id = $1',
          [resolvedClinicId]
        ),
        query<{ payload: Lead | string | null }>(
          'SELECT payload FROM leads WHERE clinic_id = $1',
          [resolvedClinicId]
        ),
      ]);

      let latestBookingTimestamp = 0;
      for (const row of appointments) {
        const appointment = parseJsonValue<Appointment>(row.payload, {} as Appointment);
        if (
          !appointment?.clientPhone ||
          !leadPhonesMatch(appointment.clientPhone, phone)
        ) {
          continue;
        }

        const payloadCreatedAt = (
          appointment as Appointment & { created_at?: string; timestamp?: string }
        ).createdAt ??
          (appointment as Appointment & { created_at?: string; timestamp?: string }).created_at ??
          (appointment as Appointment & { created_at?: string; timestamp?: string }).timestamp;
        const bookingCreatedTimestamp =
          parseActivityTimestamp(row.created_at) ||
          parseActivityTimestamp(payloadCreatedAt);
        if (bookingCreatedTimestamp > latestBookingTimestamp) {
          latestBookingTimestamp = bookingCreatedTimestamp;
        }
      }

      let recentThread = thread;
      if (latestBookingTimestamp) {
        recentThread = thread.filter((message) =>
          parseActivityTimestamp(message.timestamp) > latestBookingTimestamp
        );
        if (recentThread.length === 0) {
          console.log(
            `[WhatsApp Lead Sync] skipped thread=${threadRow.phone} reason=existing_booking; clinic=${resolvedClinicId}`
          );
          continue;
        }
      } else {
        const cutoff48h = Date.now() - 48 * 60 * 60 * 1000;
        const recent48h = thread.filter((message) => {
          const timestamp = parseActivityTimestamp(message.timestamp);
          return !timestamp || timestamp >= cutoff48h;
        });
        if (recent48h.length > 0) recentThread = recent48h;
      }

      const latestUserMessage = [...recentThread]
        .reverse()
        .find((message) => message.role === 'user');
      const latestUserTimestamp = parseActivityTimestamp(latestUserMessage?.timestamp);

      if (!latestUserTimestamp) {
        console.log(
          `[WhatsApp Lead Sync] skipped thread=${threadRow.phone} reason=no_valid_activity_timestamp`
        );
        continue;
      }
      if (latestUserTimestamp > cutoff) {
        console.log(
          `[WhatsApp Lead Sync] skipped thread=${threadRow.phone} reason=activity_less_than_12_hours; lastActivity=${new Date(latestUserTimestamp).toISOString()}`
        );
        continue;
      }

      const allUserText = recentThread
        .filter((message) => message.role === 'user')
        .map((message) => message.text)
        .join(' ');
      const normalizedText = allUserText
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

      const matchingLeadRow = leadRows.find((row) => {
        const lead = parseJsonValue<Lead>(row.payload, {} as Lead);
        return Boolean(lead?.contact && leadPhonesMatch(lead.contact, phone));
      });
      const existingLead = matchingLeadRow
        ? parseJsonValue<Lead & {
            updated_at?: string;
            updatedAt?: string;
            last_contact_at?: string;
          }>(matchingLeadRow.payload, {} as Lead)
        : undefined;
      const preciseLeadActivity = existingLead?.last_contact_at ??
        existingLead?.lastContactAt ??
        existingLead?.updated_at ??
        existingLead?.updatedAt;
      const lastContactDate = existingLead?.lastContactDate;
      const leadActivityTimestamp = parseActivityTimestamp(
        preciseLeadActivity ?? lastContactDate
      );
      const isDateOnly = Boolean(
        !preciseLeadActivity && lastContactDate && /^\d{4}-\d{2}-\d{2}$/.test(lastContactDate)
      );
      const isNewConversation = existingLead
        ? isDateOnly && lastContactDate
          ? new Date(latestUserTimestamp).toISOString().slice(0, 10) > lastContactDate
          : latestUserTimestamp > leadActivityTimestamp
        : true;

      if (existingLead?.rgpdOptOut || existingLead?.status === 'Não Contactar (RGPD)') {
        console.log(
          `[WhatsApp Lead Sync] skipped thread=${threadRow.phone} reason=lead_opt_out; clinic=${resolvedClinicId}`
        );
        continue;
      }

      if (existingLead && !isNewConversation) {
        const isPending =
          existingLead.status === 'Aguarda Seguimento' ||
          existingLead.status === 'Novo Interesse';
        console.log(
          `[WhatsApp Lead Sync] skipped thread=${threadRow.phone} reason=${isPending ? 'existing_lead' : 'not_new_conversation'}; clinic=${resolvedClinicId}`
        );
        continue;
      }

      const intentMatch =
        /marc|agend|reserv|sexta|sabado|domingo|segunda|terca|quarta|quinta|data|horario|hora|tratamento|massagem|limpeza|peeling|laser|radiofrequencia/i.test(normalizedText);
      const serviceMatch = tenant.clinic.services.find((service) =>
        normalizedText.includes(
          service.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        )
      );

      const today = new Date().toISOString().slice(0, 10);
      const lead: Lead & { lastContactAt: string } = {
        ...(existingLead ?? {}),
        id: existingLead?.id ?? `lead-wa-${resolvedClinicId}-${phoneSuffix}`,
        name: existingLead?.name || extractThreadClientName(recentThread, threadRow.phone),
        contact: existingLead?.contact ?? `+${phone}`,
        source: existingLead?.source ?? 'WhatsApp',
        serviceOfInterest: serviceMatch?.name ||
          (intentMatch ? allUserText.trim().slice(0, 120) : 'Informações gerais'),
        lastContactDate: today,
        lastContactAt: new Date().toISOString(),
        notes: `Lead recuperado automaticamente de conversa WhatsApp abandonada há mais de 12 horas.\nResumo: ${allUserText.trim().slice(0, 500)}`,
        status: intentMatch ? 'Aguarda Seguimento' : 'Novo Interesse',
        rgpdOptOut: false,
      };

      if (matchingLeadRow) {
        await query(
          'UPDATE leads SET payload = $1 WHERE id = $2 AND clinic_id = $3',
          [serializeJsonParam(lead), lead.id, resolvedClinicId]
        );
        updated += 1;
        console.log(
          `[WhatsApp Lead Sync] updated lead=${lead.id} clinic=${resolvedClinicId}`
        );
        continue;
      }

      const inserted = await query<{ id: string }>(
        `INSERT INTO leads (id, clinic_id, payload) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [lead.id, resolvedClinicId, serializeJsonParam(lead)]
      );
      if (inserted.length > 0) {
        created += inserted.length;
        console.log(
          `[WhatsApp Lead Sync] created lead=${lead.id} clinic=${resolvedClinicId}`
        );
      } else {
        console.log(
          `[WhatsApp Lead Sync] skipped thread=${threadRow.phone} reason=lead_insert_conflict; clinic=${resolvedClinicId}`
        );
      }
    }
    return created;
  } finally {
    console.log(
      `[WhatsApp Lead Sync] scope=${clinicId ?? 'all'}; threads found=${found}; leads created=${created}; leads updated=${updated}`
    );
  }
}

export async function markLeadConvertedByPhone(
  clinicId: string,
  phone: string
): Promise<void> {
  const tenant = await getTenant(clinicId);
  const suffix = normalizeLeadPhone(phone).replace(/^351/, '').slice(-9);
  for (const lead of tenant.leads) {
    if (
      lead.contact &&
      normalizeLeadPhone(lead.contact).replace(/^351/, '').slice(-9) === suffix
    ) {
      await query('UPDATE leads SET payload = $1 WHERE id = $2 AND clinic_id = $3', [
        serializeJsonParam({
          ...lead,
          status: 'Convertido em Marcação',
          lastContactDate: new Date().toISOString().slice(0, 10),
        }),
        lead.id,
        clinicId,
      ]);
    }
  }
}

export async function hasProcessedWamid(wamid: string): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM processed_wamids WHERE wamid = $1) AS exists',
    [wamid]
  );
  return Boolean(rows[0]?.exists);
}

export async function recordProcessedWamid(wamid: string): Promise<void> {
  await query(
    'INSERT INTO processed_wamids (wamid) VALUES ($1) ON CONFLICT (wamid) DO NOTHING',
    [wamid]
  );
}

export async function recordWebhookEvent(event: WhatsAppWebhookEvent): Promise<void> {
  await query('INSERT INTO webhook_events (id, clinic_id, payload) VALUES ($1, $2, $3)', [
    event.id, event.clinicId, serializeJsonParam(event),
  ]);
  await query(
    `DELETE FROM webhook_events
     WHERE id IN (
       SELECT id FROM webhook_events
       WHERE clinic_id = $1 ORDER BY created_at DESC OFFSET 50
     )`,
    [event.clinicId]
  );
}

export async function listWebhookEventsForClinic(
  clinicId?: string
): Promise<WhatsAppWebhookEvent[]> {
  const rows = await query<{ payload: WhatsAppWebhookEvent | string | null }>(
    clinicId
      ? 'SELECT payload FROM webhook_events WHERE clinic_id = $1 ORDER BY created_at DESC LIMIT 50'
      : 'SELECT payload FROM webhook_events ORDER BY created_at DESC LIMIT 50',
    clinicId ? [clinicId] : []
  );
  return rows
    .map((row) =>
      parseJsonValue<WhatsAppWebhookEvent>(
        row?.payload,
        {} as WhatsAppWebhookEvent
      )
    )
    .filter((payload): payload is WhatsAppWebhookEvent => Boolean(payload));
}
