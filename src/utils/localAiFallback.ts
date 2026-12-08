import type {
  AiInspectorState,
  Appointment,
  ChatApiResponse,
  ClinicProfile,
  ExternalBusySlot,
  Lead,
} from '../types.ts';
import {
  findMatchingService,
  formatUtcAsClinicLocal,
  normalizeText,
  resolveUpcomingWeekdayDate,
  validateBookingRequest,
} from './scheduling.ts';

export interface EscalationCheck {
  escalated: boolean;
  reason?: string;
}

const CLINICAL_AND_SENSITIVE_RULES: Array<{
  pattern: RegExp;
  reason: string;
}> = [
  {
    pattern:
      /(sangrar|sangue|hemorrag|ferida|lesao|lesões|mancha escura|infeccao|infecao|pus|alergia grave|inchaco grave|reacao adversa|queimadura|melanoma|tumor|cancro|carcinoma|eczema|psoriase)/i,
    reason: 'Relato de sintoma clínico, lesão ou reação adversa.',
  },
  {
    pattern: /(diagnostico medico|prescricao|receita medica|receitar|doenca|patologia)/i,
    reason: 'Pedido de diagnóstico médico ou prescrição clínica.',
  },
  {
    pattern: /(gravida|gravidez|amamentar|aleitamento|fotossensibilizante|roacutan|isotretinoina)/i,
    reason: 'Contraindicação clínica potencial (gravidez, amamentação ou medicação).',
  },
  {
    pattern: /(reclamacao|reclamar|reembolso|devolucao|livro de reclamacoes|insatisfeit)/i,
    reason: 'Reclamação ou pedido de reembolso.',
  },
  {
    pattern: /(desconto especial|parceria|patrocinio|protocolo empresarial|comissao)/i,
    reason: 'Pedido de desconto especial ou parceria comercial.',
  },
];

export function detectClinicalEscalation(text: string): EscalationCheck {
  const normalized = normalizeText(text);
  for (const rule of CLINICAL_AND_SENSITIVE_RULES) {
    if (rule.pattern.test(normalized)) {
      return {
        escalated: true,
        reason: rule.reason,
      };
    }
  }
  return { escalated: false };
}

export function buildClinicSystemInstruction(
  clinic: ClinicProfile,
  appointments: Appointment[],
  referenceDate = '2026-11-17',
  externalBusySlots: ExternalBusySlot[] = []
): string {
  const scheduleSummary = clinic.schedule
    .map((d) =>
      d.closed
        ? `- ${d.label}: Encerrado`
        : `- ${d.label}: ${d.open} às ${d.close}`
    )
    .join('\n');

  const servicesSummary = clinic.services
    .map(
      (s) =>
        `- ${s.name} | Categoria: ${s.category} | Duração: ${s.durationMinutes} min | Preço: ${
          s.priceEur === 0 ? 'Gratuita (0 €)' : `${s.priceEur} €`
        } | Descrição: ${s.description}`
    )
    .join('\n');

  const faqsSummary = clinic.faqs
    .map((f) => `- P: ${f.question}\n  R: ${f.answer}`)
    .join('\n');

  const activeBookings = appointments
    .filter((a) => a.status !== 'Cancelado')
    .map((a) => `- ${a.date} às ${a.time} | ${a.serviceName} (${a.status})`)
    .join('\n');

  // Os títulos dos eventos externos nunca são enviados ao modelo: podem conter dados de terceiros.
  const externalBusySummary = externalBusySlots
    .slice(0, 200)
    .map((slot) => {
      const from = formatUtcAsClinicLocal(Date.parse(slot.start));
      const to = formatUtcAsClinicLocal(Date.parse(slot.end));
      return from.date === to.date
        ? `- ${from.date} das ${from.time} às ${to.time} | Ocupado`
        : `- ${from.date} ${from.time} até ${to.date} ${to.time} | Ocupado`;
    })
    .join('\n');

  const escalationList = clinic.escalationRules.map((r) => `- ${r}`).join('\n');

  return `És o assistente virtual oficial de receção da clínica "${clinic.name}".
Responde SEMPRE em Português Europeu (PT-PT) formal, educado, acolhedor e natural (ex.: "marcação", "telemóvel", "colaborador", "encerrado", "horário"). NUNCA uses Português do Brasil.

DATA DE REFERÊNCIA DE HOJE: ${referenceDate}
Ao receber uma conversa pelo WhatsApp, o número do cliente já está identificado pela plataforma. Nunca peças ao cliente para escrever o seu número de telemóvel. Pede apenas o nome completo e, quando já não tiver sido dito, serviço, data e hora. Usa o número do remetente automaticamente. Só peça um número de telemóvel diferente se o cliente disser explicitamente que a marcação é para outra pessoa.

REGRAS CRÍTICAS E INVIOLÁVEIS:
1. Responde EXCLUSIVAMENTE com base nos dados oficiais da clínica abaixo indicados. NUNCA inventes serviços, preços, moradas, promoções ou disponibilidade não listada.
2. NUNCA faças diagnósticos médicos nem recomendes tratamentos para sintomas, lesões, manchas a sangrar, alergias ou doenças. Perante qualquer questão clínica, gravidez, amamentação, medicação fotossensibilizante, reclamação, pedido de reembolso ou pedido de desconto especial/parceria:
   - Recusa o aconselhamento clínico com empatia e clareza;
   - Chama imediatamente a ferramenta \`encaminharParaHumano\`;
   - Informa que o contacto foi encaminhado para uma especialista humana da clínica.
3. FLUXO DE MARCAÇÃO:
   - Quando o cliente quiser marcar, recolhe passo a passo (sem bombardear com demasiadas perguntas numa única mensagem):
     (1) Serviço pretendido
     (2) Data e hora preferidas, interpretando linguagem natural como "sexta às 17h"
     (3) Nome completo do cliente
   - No WhatsApp, usa automaticamente o número do remetente. Não solicites esse número.
   - Apenas solicita um número alternativo quando o cliente indicar explicitamente que está a marcar para outra pessoa.
   - Verifica o horário de funcionamento e as marcações já existentes.
   - Assim que tiveres todos os dados e o horário parecer válido, chama a ferramenta \`criarPedidoMarcacao\`.
   - IMPORTANTE: Mesmo após criar o pedido, diz EXPLICITAMENTE ao cliente que o pedido ficou registado como **Pendente de confirmação** pela equipa da clínica e NUNCA afirmes que a marcação já está definitivamente confirmada.

DADOS DA CLÍNICA:
- Nome: ${clinic.name}
- Morada: ${clinic.address}
- Telefone: ${clinic.phone}
- Email: ${clinic.email}
- Nota de Feriados: ${clinic.holidayNote}

HORÁRIO DE FUNCIONAMENTO:
${scheduleSummary}

CATÁLOGO DE SERVIÇOS:
${servicesSummary}

PERGUNTAS FREQUENTES (FAQs):
${faqsSummary}

POLÍTICA DE CANCELAMENTO:
${clinic.cancellationPolicy}

REGRAS DE ENCAMINHAMENTO PARA HUMANO:
${escalationList}

MARCAÇÕES ATUAIS NA AGENDA (para evitar sobreposições):
${activeBookings || 'Nenhuma marcação registada.'}

HORÁRIOS OCUPADOS NA AGENDA EXTERNA DA CLÍNICA (hora de Lisboa):
${externalBusySummary || 'Nenhum horário ocupado registado.'}
NUNCA sugiras nem tentes marcar um horário que se sobreponha a estes intervalos ocupados (tendo em conta a duração do serviço). Não reveles ao cliente o motivo da ocupação; diz apenas que o horário não está disponível e sugere alternativas livres.`;
}

function extractTimeFromText(text: string): string | null {
  const hhmm = /\b([01]?\d|2[0-3])[:h]([0-5]\d)\b/i.exec(text);
  if (hhmm) {
    return `${String(Number(hhmm[1])).padStart(2, '0')}:${hhmm[2]}`;
  }
  const justHour = /\bas\s+([01]?\d|2[0-3])\s*(?:horas|h)?\b/i.exec(normalizeText(text));
  if (justHour) {
    return `${String(Number(justHour[1])).padStart(2, '0')}:00`;
  }
  return null;
}

function extractPhoneFromText(text: string): string | null {
  const match = /(?:\+351\s*)?(9\d{2}[\s-]?\d{3}[\s-]?\d{3}|2\d{2}[\s-]?\d{3}[\s-]?\d{3})/.exec(
    text
  );
  if (!match) return null;
  return match[0].trim();
}

function extractNameFromText(text: string, matchedServiceName?: string): string | null {
  const explicitName =
    /(?:chamo-me|o meu nome e|nome[:\s]+)\s*([A-Za-zÀ-ÿ]+(?:\s+[A-Za-zÀ-ÿ]+){1,3})/i.exec(
      text
    );
  if (explicitName) return explicitName[1].trim();

  // If user message contains comma-separated name + phone, e.g. "Ana Silva, 912345678"
  const withoutPhone = text
    .replace(/(?:\+351\s*)?\d[\d\s-]{7,}/g, '')
    .replace(/[,;|]/g, ' ')
    .trim();

  if (
    matchedServiceName &&
    normalizeText(withoutPhone).includes(normalizeText(matchedServiceName))
  ) {
    return null;
  }

  const words = withoutPhone.split(/\s+/).filter(Boolean);
  const forbidden = new Set([
    'quero',
    'marcar',
    'marca',
    'para',
    'sexta',
    'segunda',
    'terca',
    'quarta',
    'quinta',
    'sabado',
    'domingo',
    'amanha',
    'hoje',
    'horas',
    'obrigada',
    'obrigado',
    'bom',
    'dia',
    'boa',
    'tarde',
    'ola',
    'telemovel',
    'contacto',
    'numero',
  ]);

  const candidateWords = words.filter((w) => !forbidden.has(normalizeText(w)));
  if (candidateWords.length >= 2 && candidateWords.length <= 4) {
    const joined = candidateWords.join(' ');
    if (/^[A-Za-zÀ-ÿ\s-]+$/.test(joined)) {
      return joined;
    }
  }
  return null;
}

export function generateLocalFallbackReply(
  messages: Array<{ role: 'user' | 'assistant'; text: string }>,
  clinic: ClinicProfile,
  appointments: Appointment[],
  referenceDate = '2026-11-17',
  fallbackReason?: string,
  clientPhone?: string,
  externalBusySlots: ExternalBusySlot[] = []
): ChatApiResponse {
  const userMessages = messages.filter((m) => m.role === 'user');
  const lastUserMsg = userMessages[userMessages.length - 1]?.text ?? '';
  const normLast = normalizeText(lastUserMsg);

  // 1. Check Clinical / Sensitive Escalation on latest message first
  const escalation = detectClinicalEscalation(lastUserMsg);
  if (escalation.escalated) {
    const isPregnancy = /(gravida|gravidez|amamentar|fotossensibilizante)/i.test(normLast);
    const isComplaint = /(reclamacao|reclamar|reembolso|devolucao)/i.test(normLast);
    const isDiscount = /(desconto|parceria|patrocinio)/i.test(normLast);

    let replyText =
      'Compreendo a sua preocupação, mas por razões de segurança clínica não posso avaliar sintomas, lesões ou recomendar tratamentos para situações médicas. Encaminhei de imediato a sua mensagem para uma especialista da nossa equipa humana, que entrará em contacto consigo com a maior brevidade. Se existir dor aguda ou agravamento súbito, recomendamos também avaliação médica presencial.';

    if (isPregnancy) {
      replyText =
        'Durante a gravidez, amamentação ou toma de medicação fotossensibilizante, diversos procedimentos estéticos (como radiofrequência, peelings químicos e laser) são contraindicados. Encaminhei o seu pedido para a nossa especialista humana para uma orientação personalizada e segura.';
    } else if (isComplaint) {
      replyText =
        'Lamentamos muito o incómodo sentido. Para garantir um acompanhamento adequado, encaminhei a sua mensagem diretamente para a coordenação da clínica, que irá analisar a situação e contactá-la com prioridade.';
    } else if (isDiscount) {
      replyText =
        'Para pedidos de parcerias ou condições comerciais especiais, encaminhei o seu contacto para a nossa gerência, que lhe responderá diretamente.';
    }

    const inspector: AiInspectorState = {
      detectedIntent: 'Encaminhamento Clínico',
      escalatedToHuman: true,
      escalationReason: escalation.reason,
      engineSource: 'local-fallback',
      fallbackReason,
      bookingStatus: 'none',
    };

    return {
      reply: replyText,
      inspector,
      source: 'local-fallback',
      fallbackReason,
    };
  }

  // 2. Check Sunday / Schedule inquiry directly
  if (
    normLast.includes('domingo') &&
    (normLast.includes('abert') || normLast.includes('horar') || normLast.includes('funcion')) &&
    !normLast.includes('marcar')
  ) {
    const domingo = clinic.schedule.find((d) => d.dayKey === 'domingo');
    const segSex = clinic.schedule.find((d) => d.dayKey === 'segunda');
    const sab = clinic.schedule.find((d) => d.dayKey === 'sabado');
    const reply = domingo?.closed
      ? `Aos domingos e feriados a ${clinic.name} encontra-se encerrada. O nosso horário habitual é de segunda a sexta-feira das ${segSex?.open ?? '09:00'} às ${segSex?.close ?? '19:30'} e aos sábados das ${sab?.open ?? '09:00'} às ${sab?.close ?? '14:00'}. Gostaria de verificar disponibilidade para outro dia?`
      : `Ao domingo funcionamos das ${domingo?.open} às ${domingo?.close}.`;

    return {
      reply,
      inspector: {
        detectedIntent: 'Políticas / Horário',
        escalatedToHuman: false,
        engineSource: 'local-fallback',
        fallbackReason,
        bookingStatus: 'none',
      },
      source: 'local-fallback',
      fallbackReason,
    };
  }

  // 3. Cancellation policy inquiry
  if (normLast.includes('cancel') || normLast.includes('reagend') || normLast.includes('antecedencia')) {
    return {
      reply: `A nossa política de cancelamento estabelece o seguinte:\n\n${clinic.cancellationPolicy}`,
      inspector: {
        detectedIntent: 'Políticas / Horário',
        escalatedToHuman: false,
        engineSource: 'local-fallback',
        fallbackReason,
        bookingStatus: 'none',
      },
      source: 'local-fallback',
      fallbackReason,
    };
  }

  // 4. Location / parking / payments / pain FAQs (if not explicitly booking)
  const isBookingIntentInHistory = userMessages.some((m) =>
    /(marcar|marcacao|agendar|agendamento|reservar|reserva|quero fazer)/i.test(
      normalizeText(m.text)
    )
  );

  if (!isBookingIntentInHistory && (normLast.includes('estacion') || normLast.includes('morada') || normLast.includes('onde fica') || normLast.includes('localiz'))) {
    const parkingFaq = clinic.faqs.find((f) => normalizeText(f.question).includes('estacion'));
    return {
      reply: `Estamos localizados na ${clinic.address}${parkingFaq ? ` ${parkingFaq.answer}` : ''}`,
      inspector: {
        detectedIntent: 'Informação / Preços',
        escalatedToHuman: false,
        engineSource: 'local-fallback',
        fallbackReason,
        bookingStatus: 'none',
      },
      source: 'local-fallback',
      fallbackReason,
    };
  }

  if (!isBookingIntentInHistory && (normLast.includes('pagar') || normLast.includes('pagamento') || normLast.includes('mb way') || normLast.includes('multibanco'))) {
    const payFaq = clinic.faqs.find((f) => normalizeText(f.question).includes('pagamento'));
    return {
      reply: payFaq
        ? payFaq.answer
        : 'Aceitamos Multibanco, MB WAY, cartões Visa/Mastercard e numerário.',
      inspector: {
        detectedIntent: 'Informação / Preços',
        escalatedToHuman: false,
        engineSource: 'local-fallback',
        fallbackReason,
        bookingStatus: 'none',
      },
      source: 'local-fallback',
      fallbackReason,
    };
  }

  if (!isBookingIntentInHistory && (normLast.includes('doi') || normLast.includes('dor') || normLast.includes('indolor'))) {
    const painFaq = clinic.faqs.find((f) => normalizeText(f.question).includes('doem'));
    return {
      reply: painFaq
        ? painFaq.answer
        : 'A maioria dos nossos tratamentos é indolor ou causa apenas um ligeiro desconforto perfeitamente tolerável.',
      inspector: {
        detectedIntent: 'Informação / Preços',
        escalatedToHuman: false,
        engineSource: 'local-fallback',
        fallbackReason,
        bookingStatus: 'none',
      },
      source: 'local-fallback',
      fallbackReason,
    };
  }

  // 5. Price / Catalog inquiry
  if (
    !isBookingIntentInHistory &&
    (normLast.includes('preco') ||
      normLast.includes('valor') ||
      normLast.includes('custa') ||
      normLast.includes('quanto') ||
      normLast.includes('servico') ||
      normLast.includes('tratamento'))
  ) {
    const matchedServices = clinic.services.filter((s) => {
      const sNorm = normalizeText(s.name);
      const catNorm = normalizeText(s.category);
      const keywords = normLast.split(/\s+/).filter((w) => w.length >= 4);
      return keywords.some((k) => sNorm.includes(k) || catNorm.includes(k));
    });

    const listToShow = matchedServices.length > 0 ? matchedServices : clinic.services;
    const lines = listToShow.map(
      (s) =>
        `• ${s.name} (${s.durationMinutes} min): ${
          s.priceEur === 0 ? 'Gratuita (0 €)' : `${s.priceEur} €`
        }`
    );

    return {
      reply: `Com todo o gosto. Eis os valores atuais na ${clinic.name}:\n\n${lines.join(
        '\n'
      )}\n\nCaso pretenda avançar com um pedido de marcação ou esclarecer alguma dúvida sobre algum tratamento, estou à disposição.`,
      inspector: {
        detectedIntent: 'Informação / Preços',
        escalatedToHuman: false,
        collectedService: matchedServices[0]?.name,
        engineSource: 'local-fallback',
        fallbackReason,
        bookingStatus: 'none',
      },
      source: 'local-fallback',
      fallbackReason,
    };
  }

  // 6. Step-by-step Booking Collection across conversation history
  if (
    isBookingIntentInHistory ||
    extractTimeFromText(lastUserMsg) ||
    resolveUpcomingWeekdayDate(lastUserMsg, referenceDate) ||
    extractPhoneFromText(lastUserMsg)
  ) {
    let collectedService: string | undefined;
    let collectedDate: string | undefined;
    let collectedTime: string | undefined;
    let collectedClientName: string | undefined;
    let collectedClientPhone: string | undefined;

    for (const msg of userMessages) {
      const svc = findMatchingService(clinic, msg.text);
      if (svc) collectedService = svc.name;

      const dt = resolveUpcomingWeekdayDate(msg.text, referenceDate);
      if (dt) collectedDate = dt;

      const tm = extractTimeFromText(msg.text);
      if (tm) collectedTime = tm;

      const ph = extractPhoneFromText(msg.text);
      if (ph) collectedClientPhone = ph;

      const nm = extractNameFromText(msg.text, svc?.name);
      if (nm) collectedClientName = nm;
    }

    if (!collectedClientPhone && clientPhone) {
      collectedClientPhone = clientPhone;
    }

    if (!collectedService) {
      return {
        reply:
          'Com certeza, terei todo o gosto em registar o seu pedido de marcação. Qual é o tratamento que pretende realizar?',
        inspector: {
          detectedIntent: 'Marcação',
          escalatedToHuman: false,
          collectedDate,
          collectedTime,
          collectedClientName,
          collectedClientPhone,
          engineSource: 'local-fallback',
          fallbackReason,
          bookingStatus: 'collecting',
        },
        source: 'local-fallback',
        fallbackReason,
      };
    }

    if (!collectedDate || !collectedTime) {
      return {
        reply: `Excelente escolha (${collectedService}). Para que dia e hora gostaria de solicitar a sua marcação?`,
        inspector: {
          detectedIntent: 'Marcação',
          escalatedToHuman: false,
          collectedService,
          collectedDate,
          collectedTime,
          collectedClientName,
          collectedClientPhone,
          engineSource: 'local-fallback',
          fallbackReason,
          bookingStatus: 'collecting',
        },
        source: 'local-fallback',
        fallbackReason,
      };
    }

    // Validate date/time against clinic hours & conflicts before asking for name/phone
    const svcObj = findMatchingService(clinic, collectedService);
    const provisionalValidation = validateBookingRequest(clinic, appointments, {
      serviceName: collectedService,
      date: collectedDate,
      time: collectedTime,
      clientName: collectedClientName || 'Cliente Provisório',
      clientPhone: collectedClientPhone || '910000000',
    }, externalBusySlots);

    if (!provisionalValidation.valid) {
      return {
        reply: `${provisionalValidation.error} Gostaria de escolher outra data ou hora dentro do nosso horário de funcionamento?`,
        inspector: {
          detectedIntent: 'Marcação',
          escalatedToHuman: false,
          collectedService,
          collectedDate,
          collectedTime,
          collectedClientName,
          collectedClientPhone,
          engineSource: 'local-fallback',
          fallbackReason,
          bookingStatus: 'slot_unavailable',
        },
        source: 'local-fallback',
        fallbackReason,
      };
    }

    if (!collectedClientName || (!clientPhone && !collectedClientPhone)) {
      if (!collectedClientName) {
        return {
          reply: clientPhone
            ? `O horário de ${collectedDate} às ${collectedTime} para ${collectedService} encontra-se disponível para pedido. Para concluir o registo, indique-me por favor o seu nome completo.`
            : `O horário de ${collectedDate} às ${collectedTime} para ${collectedService} encontra-se disponível para pedido. Para concluir o registo, indique-me por favor o seu nome completo e número de telemóvel.`,
          inspector: {
            detectedIntent: 'Marcação',
            escalatedToHuman: false,
            collectedService,
            collectedDate,
            collectedTime,
            collectedClientName,
            collectedClientPhone,
            engineSource: 'local-fallback',
            fallbackReason,
            bookingStatus: 'collecting',
          },
          source: 'local-fallback',
          fallbackReason,
        };
      }
      return {
        reply: `Para concluir o registo da marcação, indique-me por favor o seu número de telemóvel.`,
        inspector: {
          detectedIntent: 'Marcação',
          escalatedToHuman: false,
          collectedService,
          collectedDate,
          collectedTime,
          collectedClientName,
          collectedClientPhone,
          engineSource: 'local-fallback',
          fallbackReason,
          bookingStatus: 'collecting',
        },
        source: 'local-fallback',
        fallbackReason,
      };
    }

    // All data present and valid -> create Pending appointment
    const matched = svcObj!;
    return {
      reply: `Obrigada, ${collectedClientName}. O seu pedido de marcação para ${matched.name} no dia ${collectedDate} às ${collectedTime} ficou registado com o estado **Pendente de confirmação**.\n\nA nossa equipa da ${clinic.name} irá validar a disponibilidade final e confirmar consigo para o contacto ${collectedClientPhone} com a maior brevidade.`,
      createdAppointment: {
        id: `apt-${Date.now().toString(36)}`,
        clientName: collectedClientName,
        clientPhone: collectedClientPhone,
        serviceId: matched.id,
        serviceName: matched.name,
        durationMinutes: matched.durationMinutes,
        priceEur: matched.priceEur,
        date: collectedDate,
        time: collectedTime,
        origin: 'Assistente IA',
        status: 'Pendente',
        notes: 'Pedido registado via Simulador de Atendimento.',
        createdAt: new Date().toISOString(),
      },
      inspector: {
        detectedIntent: 'Marcação',
        escalatedToHuman: false,
        collectedService: matched.name,
        collectedDate,
        collectedTime,
        collectedClientName,
        collectedClientPhone,
        engineSource: 'local-fallback',
        fallbackReason,
        bookingStatus: 'pending_created',
      },
      source: 'local-fallback',
      fallbackReason,
    };
  }

  // 7. General fallback greeting / help
  return {
    reply: `Bem-vinda à ${clinic.name}. Posso ajudá-la com informações sobre os nossos tratamentos, preços, horários, localização no Saldanha ou registar um pedido de marcação. Como posso ajudar hoje?`,
    inspector: {
      detectedIntent: 'Conversa Geral',
      escalatedToHuman: false,
      engineSource: 'local-fallback',
      fallbackReason,
      bookingStatus: 'none',
    },
    source: 'local-fallback',
    fallbackReason,
  };
}

export function generateLocalFollowupMessage(
  clinic: ClinicProfile,
  lead: Lead
): string {
  const firstName = lead.name.split(' ')[0] || lead.name;
  const matchedService = findMatchingService(clinic, lead.serviceOfInterest);
  const priceNote = matchedService
    ? matchedService.priceEur === 0
      ? ' (gratuita)'
      : ` (${matchedService.priceEur} € · ${matchedService.durationMinutes} min)`
    : '';

  return `Olá ${firstName}, da ${clinic.name}. Esperamos que esteja bem. No seguimento do seu recente interesse em ${lead.serviceOfInterest}${priceNote}, gostaríamos de saber se ficou com alguma dúvida ou se gostaria de verificar disponibilidade para esta semana. Caso não pretenda receber mais mensagens da nossa parte, basta responder-nos indicando essa preferência.`;
}
