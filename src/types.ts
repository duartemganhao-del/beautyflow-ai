export type UserRole = 'admin' | 'clinic';

export type TabId =
  | 'simulador'
  | 'marcacoes'
  | 'leads'
  | 'configuracao'
  | 'whatsapp'
  | 'whatsapp_cliente';

export type DayKey =
  | 'segunda'
  | 'terca'
  | 'quarta'
  | 'quinta'
  | 'sexta'
  | 'sabado'
  | 'domingo';

export interface DaySchedule {
  dayKey: DayKey;
  label: string;
  closed: boolean;
  open: string;
  close: string;
}

export const DEFAULT_WEEKLY_SCHEDULE: DaySchedule[] = [
  { dayKey: 'segunda', label: 'Segunda-feira', closed: false, open: '09:00', close: '19:00' },
  { dayKey: 'terca', label: 'Terça-feira', closed: false, open: '09:00', close: '19:00' },
  { dayKey: 'quarta', label: 'Quarta-feira', closed: false, open: '09:00', close: '19:00' },
  { dayKey: 'quinta', label: 'Quinta-feira', closed: false, open: '09:00', close: '19:00' },
  { dayKey: 'sexta', label: 'Sexta-feira', closed: false, open: '09:00', close: '19:00' },
  { dayKey: 'sabado', label: 'Sábado', closed: false, open: '09:00', close: '13:00' },
  { dayKey: 'domingo', label: 'Domingo', closed: true, open: '09:00', close: '19:00' },
];

export type ServiceCategory = 'Rosto' | 'Laser' | 'Corpo' | 'Avaliação' | 'Outro';

export interface ServiceItem {
  id: string;
  name: string;
  category: ServiceCategory;
  durationMinutes: number;
  priceEur: number;
  description: string;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface ClinicProfile {
  name: string;
  address: string;
  phone: string;
  email: string;
  schedule: DaySchedule[];
  services: ServiceItem[];
  faqs: FaqItem[];
  cancellationPolicy: string;
  escalationRules: string[];
  holidayNote: string;
  whatsappDisplayNumber?: string;
  whatsappPhoneNumberId?: string;
  whatsappActive?: boolean;
  /** Link .ics da agenda atual da clínica (leitura de horários ocupados). */
  externalIcsUrl?: string;
  /** ID do Google Calendar / Gmail onde as marcações confirmadas são gravadas. */
  googleCalendarId?: string;
  /** Token do link .ics de saída do BeautyFlow (gerado pelo servidor; só leitura). */
  calendarFeedToken?: string;
}

/** Intervalo ocupado lido de uma agenda externa (.ics). Datas em ISO 8601 (UTC). */
export interface ExternalBusySlot {
  start: string;
  end: string;
  summary: string;
}

export interface CalendarSyncStatus {
  /** GOOGLE_SERVICE_ACCOUNT_JSON está definido e é válido no servidor. */
  googleWriteConfigured: boolean;
  /** E-mail da Service Account com quem a agenda da clínica tem de ser partilhada. */
  serviceAccountEmail?: string;
}

export type AppointmentStatus = 'Pendente' | 'Confirmado' | 'Concluído' | 'Cancelado';
export type AppointmentOrigin = 'Assistente IA' | 'WhatsApp Oficial' | 'Manual';

export interface Appointment {
  id: string;
  clientName: string;
  clientPhone: string;
  serviceId: string;
  serviceName: string;
  durationMinutes: number;
  priceEur: number;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  origin: AppointmentOrigin;
  status: AppointmentStatus;
  notes?: string;
  createdAt: string;
  /** ID do evento criado na Google Agenda da clínica (evita duplicados). */
  externalEventId?: string;
}

export type LeadStatus =
  | 'Novo Interesse'
  | 'Aguarda Seguimento'
  | 'Contactado'
  | 'Convertido em Marcação'
  | 'Não Contactar (RGPD)';

export type LeadSource = 'WhatsApp' | 'Instagram' | 'Website' | 'Chamada';

export interface Lead {
  id: string;
  name: string;
  contact: string;
  source: LeadSource;
  serviceOfInterest: string;
  lastContactDate: string; // YYYY-MM-DD
  lastContactAt?: string;
  notes: string;
  status: LeadStatus;
  rgpdOptOut: boolean;
  lastApprovedFollowup?: {
    message: string;
    approvedAt: string;
    approvedBy: string;
  };
}

export type ChatPreviewMode = 'web' | 'whatsapp';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  escalated?: boolean;
  bookingCreatedId?: string;
  source?: 'gemini' | 'local-fallback';
}

export interface AiInspectorState {
  detectedIntent:
    | 'Informação / Preços'
    | 'Marcação'
    | 'Encaminhamento Clínico'
    | 'Políticas / Horário'
    | 'Conversa Geral';
  escalatedToHuman: boolean;
  escalationReason?: string;
  collectedService?: string;
  collectedDate?: string;
  collectedTime?: string;
  collectedClientName?: string;
  collectedClientPhone?: string;
  engineSource: 'gemini' | 'local-fallback';
  fallbackReason?: string;
  bookingStatus: 'none' | 'collecting' | 'pending_created' | 'slot_unavailable';
}

export interface WhatsAppChecklistItem {
  id: string;
  title: string;
  description: string;
  completed: boolean;
}

export type StaffAlertType =
  | 'nova_marcacao_pendente'
  | 'encaminhamento_humano'
  | 'opt_out_rgpd';

export interface StaffAlert {
  id: string;
  clinicId: string;
  type: StaffAlertType;
  title: string;
  message: string;
  channel: 'Web' | 'WhatsApp Oficial';
  createdAt: string;
  read: boolean;
}

export interface WhatsAppWebhookEvent {
  id: string;
  clinicId: string;
  from: string;
  senderName: string;
  inboundText: string;
  outboundReply: string;
  source: 'gemini' | 'local-fallback';
  deliveryStatus: 'enviado_meta' | 'simulado_local' | 'erro_envio';
  deliveryError?: string;
  escalated: boolean;
  bookingCreatedId?: string;
  createdAt: string;
}

export interface ClinicSummary {
  id: string;
  name: string;
  phone: string;
  email?: string;
  whatsappDisplayNumber?: string;
  whatsappPhoneNumberId?: string;
  whatsappActive?: boolean;
}

export interface AdminClinicOverview extends ClinicSummary {
  appointmentsCount: number;
  leadsCount: number;
  whatsappConnected?: boolean;
  ownerEmail?: string;
}

export interface AuthUserPublic {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  clinicIds: string[];
  isDemoAccount?: boolean;
}

export interface WhatsAppConnectionStatus {
  accessTokenConfigured: boolean;
  phoneNumberIdConfigured: boolean;
  verifyTokenConfigured: boolean;
  appSecretConfigured: boolean;
  alertWebhookConfigured: boolean;
  webhookPath: string;
  publicWebhookUrl: string;
  recentEvents: WhatsAppWebhookEvent[];
  configured?: boolean;
  verifyToken?: string;
  webhookUrl?: string;
  logs?: WhatsAppWebhookEvent[];
  clinics?: AdminClinicOverview[];
}

export interface BootstrapResponse {
  user: AuthUserPublic | null;
  activeClinicId: string;
  clinics: ClinicSummary[];
  clinic: ClinicProfile;
  appointments: Appointment[];
  leads: Lead[];
  checklist: WhatsAppChecklistItem[];
  alerts: StaffAlert[];
  geminiConfigured: boolean;
  calendarSync?: CalendarSyncStatus;
}

export interface ChatApiRequest {
  clinicId?: string;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  clinic: ClinicProfile;
  appointments: Appointment[];
  referenceDate?: string;
}

export interface ChatApiResponse {
  reply: string;
  inspector: AiInspectorState;
  createdAppointment?: Appointment;
  createdAlert?: StaffAlert;
  source: 'gemini' | 'local-fallback';
  fallbackReason?: string;
}

export interface LeadFollowupRequest {
  clinic: ClinicProfile;
  lead: Lead;
}

export interface LeadFollowupResponse {
  message: string;
  source: 'gemini' | 'local-fallback';
  fallbackReason?: string;
}
