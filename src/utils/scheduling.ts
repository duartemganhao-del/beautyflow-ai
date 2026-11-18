import type {
  Appointment,
  ClinicProfile,
  DayKey,
  ServiceItem,
} from '../types.ts';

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
  input: BookingValidationInput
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
