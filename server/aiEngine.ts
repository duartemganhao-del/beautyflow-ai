import {
  type Content,
  type FunctionDeclaration,
  GoogleGenAI,
  Type,
} from '@google/genai';
import type {
  AiInspectorState,
  Appointment,
  AppointmentOrigin,
  ClinicProfile,
  Lead,
  LeadFollowupResponse,
  StaffAlert,
} from '../src/types.ts';
import {
  buildClinicSystemInstruction,
  detectClinicalEscalation,
  generateLocalFallbackReply,
  generateLocalFollowupMessage,
} from '../src/utils/localAiFallback.ts';
import { validateBookingRequest } from '../src/utils/scheduling.ts';
import { getExternalBusySlots } from './calendarSync.ts';

/** Janela de leitura da agenda externa a partir da data de referência. */
const EXTERNAL_AGENDA_LOOKAHEAD_DAYS = 90;

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const GEMINI_MODEL = 'gemini-2.5-flash';

export function getServerGeminiApiKey(): string | undefined {
  const key = process.env.GEMINI_API_KEY || process.env.API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY' || key.trim() === '') {
    return undefined;
  }
  return key.trim();
}

export function createAiClient(): GoogleGenAI | null {
  const apiKey = getServerGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const criarPedidoMarcacaoDeclaration: FunctionDeclaration = {
  name: 'criarPedidoMarcacao',
  description:
    'Regista um novo pedido de marcação com o estado Pendente após recolher serviço, data e hora em formato interno normalizado, nome completo e telemóvel identificado pelo canal.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      serviceName: {
        type: Type.STRING,
        description: 'Nome exato do serviço do catálogo da clínica.',
      },
      date: {
        type: Type.STRING,
        description: 'Data pretendida convertida internamente para uma data ISO AAAA-MM-DD.',
      },
      time: {
        type: Type.STRING,
        description: 'Hora de início convertida internamente para o formato HH:MM (24h).',
      },
      clientName: {
        type: Type.STRING,
        description: 'Nome completo do cliente.',
      },
      clientPhone: {
        type: Type.STRING,
        description: 'Número identificado pelo WhatsApp. Pode ser omitido quando o canal já fornece o número.',
      },
    },
    required: ['serviceName', 'date', 'time', 'clientName'],
  },
};

const encaminharParaHumanoDeclaration: FunctionDeclaration = {
  name: 'encaminharParaHumano',
  description:
    'Aciona o encaminhamento imediato para uma especialista humana sempre que existam sintomas clínicos, lesões, gravidez, medicação fotossensibilizante, pedidos de diagnóstico médico, reclamações ou pedidos de descontos especiais.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      reason: {
        type: Type.STRING,
        description: 'Motivo resumido do encaminhamento humano em Português Europeu.',
      },
      category: {
        type: Type.STRING,
        description:
          'Categoria: Sintoma Clínico, Contraindicação/Gravidez, Reclamação/Reembolso, ou Desconto/Parceria.',
      },
    },
    required: ['reason', 'category'],
  },
};

export async function dispatchExternalStaffAlert(alert: StaffAlert): Promise<void> {
  const hookUrl = process.env.CLINIC_ALERT_WEBHOOK_URL?.trim();
  if (!hookUrl) return;
  try {
    await fetch(hookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(alert),
    });
  } catch (err) {
    console.warn('External alert webhook failed (non-fatal):', err);
  }
}

export interface RunAiTurnResult {
  reply: string;
  inspector: AiInspectorState;
  createdAppointment?: Appointment;
  createdAlert?: StaffAlert;
  source: 'gemini' | 'local-fallback';
  fallbackReason?: string;
}

export async function runClinicAiTurn(params: {
  clinicId: string;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  clinic: ClinicProfile;
  appointments: Appointment[];
  origin: AppointmentOrigin;
  referenceDate?: string;
  clientPhone?: string;
}): Promise<RunAiTurnResult> {
  const { clinicId, messages, clinic, appointments, origin } = params;
  const referenceDate = params.referenceDate || new Date().toISOString().slice(0, 10);
  const channel: 'Web' | 'WhatsApp Oficial' =
    origin === 'WhatsApp Oficial' ? 'WhatsApp Oficial' : 'Web';

  const lastUserMessage =
    [...messages].reverse().find((m) => m.role === 'user')?.text ?? '';
  const preEscalation = detectClinicalEscalation(lastUserMessage);
  const ai = createAiClient();
  const agendaStart = /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
    ? referenceDate
    : new Date().toISOString().slice(0, 10);
  const externalBusySlots = clinic.externalIcsUrl
    ? await getExternalBusySlots(
        clinic.externalIcsUrl,
        agendaStart,
        addDays(agendaStart, EXTERNAL_AGENDA_LOOKAHEAD_DAYS)
      )
    : [];

  const finalizeFallback = (reason?: string): RunAiTurnResult => {
    const fb = generateLocalFallbackReply(
      messages,
      clinic,
      appointments,
      referenceDate,
      reason,
      params.clientPhone,
      externalBusySlots
    );

    let createdAppointment: Appointment | undefined;
    let createdAlert: StaffAlert | undefined;

    if (fb.createdAppointment) {
      createdAppointment = {
        ...fb.createdAppointment,
        origin,
        id: `apt-${Date.now().toString(36)}`,
        createdAt: new Date().toISOString(),
      };
      createdAlert = {
        id: `alert-${Date.now().toString(36)}`,
        clinicId,
        type: 'nova_marcacao_pendente',
        title: `Novo pedido pendente (${channel})`,
        message: `${createdAppointment.clientName} solicitou ${createdAppointment.serviceName} para ${createdAppointment.date} às ${createdAppointment.time}.`,
        channel,
        createdAt: new Date().toISOString(),
        read: false,
      };
    } else if (fb.inspector.escalatedToHuman) {
      createdAlert = {
        id: `alert-${Date.now().toString(36)}`,
        clinicId,
        type: 'encaminhamento_humano',
        title: `Encaminhamento Humano Urgente (${channel})`,
        message: `${fb.inspector.escalationReason || 'Questão clínica/sensível'} — Mensagem: "${lastUserMessage.slice(0, 120)}"`,
        channel,
        createdAt: new Date().toISOString(),
        read: false,
      };
    }

    return {
      reply: fb.reply,
      inspector: fb.inspector,
      createdAppointment,
      createdAlert,
      source: 'local-fallback',
      fallbackReason: reason,
    };
  };

  if (!ai) {
    return finalizeFallback('Chave Gemini API não configurada no ambiente.');
  }

  try {
    const systemInstruction = buildClinicSystemInstruction(
      clinic,
      appointments,
      referenceDate,
      externalBusySlots
    );

    const contents: Content[] = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text }],
    }));

    const tools = [
      {
        functionDeclarations: [
          criarPedidoMarcacaoDeclaration,
          encaminharParaHumanoDeclaration,
        ],
      },
    ];

    const response1 = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents,
      config: {
        systemInstruction,
        tools,
      },
    });

    const functionCalls = response1.functionCalls ?? [];
    let createdAppointment: Appointment | undefined;
    let createdAlert: StaffAlert | undefined;
    let escalatedToHuman = preEscalation.escalated;
    let escalationReason = preEscalation.reason;
    let bookingStatus: AiInspectorState['bookingStatus'] = 'none';
    let detectedIntent: AiInspectorState['detectedIntent'] = escalatedToHuman
      ? 'Encaminhamento Clínico'
      : 'Conversa Geral';

    let collectedService: string | undefined;
    let collectedDate: string | undefined;
    let collectedTime: string | undefined;
    let collectedClientName: string | undefined;
    let collectedClientPhone: string | undefined;

    let finalText = (response1.text ?? '').trim();

    if (functionCalls.length > 0 && response1.candidates?.[0]?.content) {
      const modelContent = response1.candidates[0].content;
      const functionResponseParts = [];

      for (const call of functionCalls) {
        if (call.name === 'encaminharParaHumano') {
          const args = (call.args ?? {}) as Record<string, string>;
          escalatedToHuman = true;
          escalationReason =
            args.reason ||
            preEscalation.reason ||
            'Assunto que requer intervenção de especialista humana.';
          detectedIntent = 'Encaminhamento Clínico';

          createdAlert = {
            id: `alert-${Date.now().toString(36)}`,
            clinicId,
            type: 'encaminhamento_humano',
            title: `Encaminhamento Humano Urgente (${channel})`,
            message: `${escalationReason} — Mensagem: "${lastUserMessage.slice(0, 120)}"`,
            channel,
            createdAt: new Date().toISOString(),
            read: false,
          };

          functionResponseParts.push({
            functionResponse: {
              id: call.id,
              name: call.name,
              response: {
                escalated: true,
                message:
                  'Encaminhamento registado com sucesso. Responde ao cliente com empatia sem dar conselhos clínicos.',
              },
            },
          });
        } else if (call.name === 'criarPedidoMarcacao') {
          const args = (call.args ?? {}) as Record<string, string>;
          detectedIntent = 'Marcação';
          collectedService = args.serviceName;
          collectedDate = args.date;
          collectedTime = args.time;
          collectedClientName = args.clientName;
          collectedClientPhone = args.clientPhone || params.clientPhone;

          const validation = validateBookingRequest(clinic, appointments, {
            serviceName: args.serviceName ?? '',
            date: args.date ?? '',
            time: args.time ?? '',
            clientName: args.clientName ?? '',
            clientPhone: args.clientPhone || params.clientPhone || '',
          }, externalBusySlots);

          if (validation.valid && validation.matchedService) {
            createdAppointment = {
              id: `apt-${Date.now().toString(36)}`,
              clientName: args.clientName.trim(),
              clientPhone: (args.clientPhone || params.clientPhone || '').trim(),
              serviceId: validation.matchedService.id,
              serviceName: validation.matchedService.name,
              durationMinutes: validation.matchedService.durationMinutes,
              priceEur: validation.matchedService.priceEur,
              date: args.date.trim(),
              time: args.time.trim(),
              origin,
              status: 'Pendente',
              notes:
                origin === 'WhatsApp Oficial'
                  ? 'Pedido recolhido automaticamente via WhatsApp Cloud API.'
                  : 'Pedido recolhido pelo Assistente IA (Gemini).',
              createdAt: new Date().toISOString(),
            };
            bookingStatus = 'pending_created';

            createdAlert = {
              id: `alert-${Date.now().toString(36)}`,
              clinicId,
              type: 'nova_marcacao_pendente',
              title: `Novo pedido pendente (${channel})`,
              message: `${createdAppointment.clientName} solicitou ${createdAppointment.serviceName} para ${createdAppointment.date} às ${createdAppointment.time}.`,
              channel,
              createdAt: new Date().toISOString(),
              read: false,
            };

            functionResponseParts.push({
              functionResponse: {
                id: call.id,
                name: call.name,
                response: {
                  created: true,
                  status: 'Pendente',
                  service: validation.matchedService.name,
                  date: args.date,
                  time: args.time,
                  instruction:
                    'Informa explicitamente que o pedido ficou registado como Pendente de confirmação pela equipa da clínica.',
                },
              },
            });
          } else {
            bookingStatus = 'slot_unavailable';
            functionResponseParts.push({
              functionResponse: {
                id: call.id,
                name: call.name,
                response: {
                  created: false,
                  error: validation.error || 'Horário indisponível.',
                  instruction:
                    'Explica o motivo ao cliente em PT-PT e sugere outro horário dentro do funcionamento da clínica.',
                },
              },
            });
          }
        }
      }

      const response2 = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          ...contents,
          modelContent,
          {
            role: 'user',
            parts: functionResponseParts,
          },
        ],
        config: {
          systemInstruction,
          tools,
        },
      });

      finalText = (response2.text ?? finalText).trim();
    } else {
      const lower = lastUserMessage.toLowerCase();
      if (escalatedToHuman) {
        detectedIntent = 'Encaminhamento Clínico';
        createdAlert = {
          id: `alert-${Date.now().toString(36)}`,
          clinicId,
          type: 'encaminhamento_humano',
          title: `Encaminhamento Humano Urgente (${channel})`,
          message: `${escalationReason || 'Questão clínica/sensível'} — Mensagem: "${lastUserMessage.slice(0, 120)}"`,
          channel,
          createdAt: new Date().toISOString(),
          read: false,
        };
      } else if (/(marcar|agendar|reservar|marcação)/i.test(lower)) {
        detectedIntent = 'Marcação';
        bookingStatus = 'collecting';
      } else if (/(cancel|horário|horario|domingo|fechad|encerrad)/i.test(lower)) {
        detectedIntent = 'Políticas / Horário';
      } else if (/(preço|preco|valor|custa|tratamento|serviço|estacion|pagar)/i.test(lower)) {
        detectedIntent = 'Informação / Preços';
      }
    }

    if (!finalText) {
      return finalizeFallback('Resposta vazia da API Gemini.');
    }

    return {
      reply: finalText,
      createdAppointment,
      createdAlert,
      source: 'gemini',
      inspector: {
        detectedIntent,
        escalatedToHuman,
        escalationReason,
        collectedService,
        collectedDate,
        collectedTime,
        collectedClientName,
        collectedClientPhone,
        engineSource: 'gemini',
        bookingStatus,
      },
    };
  } catch (error) {
    const rawError =
      error instanceof Error ? error.message : 'Erro inesperado ao contactar Gemini API.';
    const isUnavailable =
      /503|UNAVAILABLE|overloaded|alta procura/i.test(rawError);
    const errorMsg = isUnavailable
      ? 'Gemini temporariamente sobrecarregado (503 UNAVAILABLE). Resposta local ativada.'
      : rawError;
    console.warn('Gemini API fallback activated:', errorMsg);
    return finalizeFallback(errorMsg);
  }
}

export async function generateLeadFollowupWithAi(
  clinic: ClinicProfile,
  lead: Lead
): Promise<LeadFollowupResponse> {
  const ai = createAiClient();
  if (!ai) {
    return {
      message: generateLocalFollowupMessage(clinic, lead),
      source: 'local-fallback',
      fallbackReason: 'Chave Gemini API não configurada no ambiente.',
    };
  }

  try {
    const prompt = `Redige uma mensagem curta, educada, natural e sem tom de spam em Português Europeu (PT-PT) formal (tratando por "você" / 3.ª pessoa do singular, ex.: "Esperamos que esteja bem") para seguimento de um potencial cliente que pediu informações mas ainda não marcou.

Dados da Clínica:
- Nome: ${clinic.name}
- Telefone: ${clinic.phone}

Dados do Potencial Cliente:
- Nome: ${lead.name}
- Serviço de interesse: ${lead.serviceOfInterest}
- Notas do contacto anterior: ${lead.notes}

Regras:
- Máximo 3 frases curtas.
- Não pressionar nem inventar promoções ou descontos inexistentes.
- Incluir uma nota discreta de respeito RGPD indicando que pode responder "PARAR" ou pedir para não voltar a ser contactado.
- Devolve apenas o texto da mensagem pronta a enviar.`;

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
    });

    const text = (response.text ?? '').trim();
    if (!text) {
      throw new Error('Resposta vazia do modelo.');
    }

    return {
      message: text,
      source: 'gemini',
    };
  } catch (error) {
    const errorMsg =
      error instanceof Error ? error.message : 'Erro ao gerar mensagem com Gemini.';
    return {
      message: generateLocalFollowupMessage(clinic, lead),
      source: 'local-fallback',
      fallbackReason: errorMsg,
    };
  }
}
