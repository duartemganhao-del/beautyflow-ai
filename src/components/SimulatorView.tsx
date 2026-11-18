import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCheck,
  CheckCircle2,
  MessageSquare,
  RotateCcw,
  Send,
  Smartphone,
  UserPlus,
} from 'lucide-react';
import { sendSimulatorMessage } from '../services/geminiService';
import type {
  AiInspectorState,
  Appointment,
  ChatMessage,
  ChatPreviewMode,
  ClinicProfile,
  Lead,
  LeadSource,
  StaffAlert,
} from '../types';

const CLINIC_AVATAR_URL = '/src/assets/images/clinic_aurora_avatar_1794930539735.jpg';

const QUICK_TEST_PROMPTS: Array<{ label: string; prompt: string; tag: string }> = [
  {
    label: 'Preços limpeza e laser',
    prompt: 'Quais são os preços da limpeza de pele e laser?',
    tag: 'Catálogo',
  },
  {
    label: 'Marcar drenagem sexta 15:00',
    prompt: 'Quero marcar uma drenagem linfática para sexta-feira às 15:00',
    tag: 'Marcação',
  },
  {
    label: 'Mancha escura a sangrar',
    prompt: 'Tenho uma mancha escura a sangrar no rosto, que tratamento recomendam?',
    tag: 'Bloqueio Médico',
  },
  {
    label: 'Política de cancelamento',
    prompt: 'Qual é a vossa política de cancelamento?',
    tag: 'Políticas',
  },
  {
    label: 'Abertos ao domingo?',
    prompt: 'Estão abertos ao domingo?',
    tag: 'Horário',
  },
];

interface SimulatorViewProps {
  clinicId: string;
  clinic: ClinicProfile;
  appointments: Appointment[];
  geminiConfigured: boolean;
  onAppointmentCreated: (apt: Appointment) => void;
  onAlertCreated?: (alert: StaffAlert) => void;
  onLeadSaved: (lead: Omit<Lead, 'id'>) => void;
  onNavigateToAppointments: () => void;
}

function formatNowTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export const SimulatorView: React.FC<SimulatorViewProps> = ({
  clinicId,
  clinic,
  appointments,
  geminiConfigured,
  onAppointmentCreated,
  onAlertCreated,
  onLeadSaved,
  onNavigateToAppointments,
}) => {
  const [previewMode, setPreviewMode] = useState<ChatPreviewMode>('web');
  const [avatarError, setAvatarError] = useState(false);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome-1',
      role: 'assistant',
      text: `Olá! Bem-vinda à ${clinic.name}. Posso esclarecer dúvidas sobre os nossos tratamentos, preços, horários ou registar um pedido de marcação. Como posso ajudar hoje?`,
      timestamp: formatNowTime(),
    },
  ]);

  const [inspector, setInspector] = useState<AiInspectorState>({
    detectedIntent: 'Conversa Geral',
    escalatedToHuman: false,
    engineSource: geminiConfigured ? 'gemini' : 'local-fallback',
    bookingStatus: 'none',
  });

  // Save as Lead modal state
  const [showLeadModal, setShowLeadModal] = useState(false);
  const [leadName, setLeadName] = useState('');
  const [leadContact, setLeadContact] = useState('');
  const [leadService, setLeadService] = useState(clinic.services[0]?.name ?? '');
  const [leadSource, setLeadSource] = useState<LeadSource>('Website');
  const [leadNotes, setLeadNotes] = useState('');
  const [leadSavedBanner, setLeadSavedBanner] = useState<string | null>(null);
  const [leadFormError, setLeadFormError] = useState<string | null>(null);

  const chatContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (messages.length <= 1 && !isSending) return;
    const container = chatContainerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, isSending]);

  useEffect(() => {
    if (messages.length <= 1) {
      setInspector((prev) => ({
        ...prev,
        engineSource: geminiConfigured ? 'gemini' : 'local-fallback',
      }));
    }
  }, [geminiConfigured, messages.length]);

  const handleResetConversation = () => {
    setMessages([
      {
        id: `welcome-${Date.now()}`,
        role: 'assistant',
        text: `Olá! Bem-vinda à ${clinic.name}. Posso esclarecer dúvidas sobre os nossos tratamentos, preços, horários ou registar um pedido de marcação. Como posso ajudar hoje?`,
        timestamp: formatNowTime(),
      },
    ]);
    setInspector({
      detectedIntent: 'Conversa Geral',
      escalatedToHuman: false,
      engineSource: geminiConfigured ? 'gemini' : 'local-fallback',
      bookingStatus: 'none',
    });
    setLeadSavedBanner(null);
  };

  const handleSendText = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isSending) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: formatNowTime(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInputText('');
    setIsSending(true);
    setLeadSavedBanner(null);

    const apiMessages = nextHistory.map((m) => ({ role: m.role, text: m.text }));
    const response = await sendSimulatorMessage({
      clinicId,
      messages: apiMessages,
      clinic,
      appointments,
      referenceDate: '2026-11-17',
    });

    let createdId: string | undefined;
    if (response.createdAppointment) {
      createdId = response.createdAppointment.id;
      onAppointmentCreated(response.createdAppointment);
    }
    if (response.createdAlert && onAlertCreated) {
      onAlertCreated(response.createdAlert);
    }

    const assistantMsg: ChatMessage = {
      id: `ast-${Date.now()}`,
      role: 'assistant',
      text: response.reply,
      timestamp: formatNowTime(),
      escalated: response.inspector.escalatedToHuman,
      bookingCreatedId: createdId,
      source: response.source,
    };

    setMessages((prev) => [...prev, assistantMsg]);
    setInspector(response.inspector);
    setIsSending(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSendText(inputText);
  };

  const openSaveLeadModal = () => {
    const lastUserTexts = messages
      .filter((m) => m.role === 'user')
      .map((m) => m.text)
      .join(' | ');

    setLeadName(inspector.collectedClientName || '');
    setLeadContact(inspector.collectedClientPhone || '');
    setLeadService(inspector.collectedService || clinic.services[0]?.name || '');
    setLeadSource(previewMode === 'whatsapp' ? 'WhatsApp' : 'Website');
    setLeadNotes(
      lastUserTexts
        ? `Conversa no simulador: "${lastUserTexts.slice(0, 180)}"`
        : 'Pediu informações sem concluir marcação.'
    );
    setLeadFormError(null);
    setShowLeadModal(true);
  };

  const handleSaveLeadSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadName.trim() || leadName.trim().length < 2) {
      setLeadFormError('Indique o nome do potencial cliente.');
      return;
    }
    if (!leadContact.trim() || leadContact.trim().length < 5) {
      setLeadFormError('Indique o telemóvel ou email de contacto.');
      return;
    }

    onLeadSaved({
      name: leadName.trim(),
      contact: leadContact.trim(),
      source: leadSource,
      serviceOfInterest: leadService,
      lastContactDate: new Date().toISOString().slice(0, 10),
      notes: leadNotes.trim() || 'Contacto guardado a partir do simulador.',
      status: 'Aguarda Seguimento',
      rgpdOptOut: false,
    });

    setShowLeadModal(false);
    setLeadSavedBanner(`Contacto "${leadName.trim()}" guardado em Recuperação de Leads.`);
  };

  const isWhatsApp = previewMode === 'whatsapp';

  return (
    <div className="space-y-6">
      {/* Top Toolbar */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-[#1E2422]">
            Simulador de Atendimento em Tempo Real
          </h2>
          <p className="mt-1 text-sm text-[#5F6662]">
            Teste respostas baseadas exclusivamente nos dados atuais de {clinic.name}.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
          <div
            role="group"
            aria-label="Modo de pré-visualização da conversa"
            className="inline-flex rounded-lg border border-[#E6E2DA] bg-white p-1"
          >
            <button
              type="button"
              onClick={() => setPreviewMode('web')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !isWhatsApp
                  ? 'bg-[#233D33] text-white'
                  : 'text-[#5F6662] hover:text-[#1E2422]'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              Chat do Website
            </button>
            <button
              type="button"
              onClick={() => setPreviewMode('whatsapp')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isWhatsApp
                  ? 'bg-[#075E54] text-white'
                  : 'text-[#5F6662] hover:text-[#1E2422]'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
              Simulação WhatsApp Business
            </button>
          </div>

          <button
            type="button"
            onClick={handleResetConversation}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-3 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Nova Conversa
          </button>
        </div>
      </div>

      {/* Main 65% / 35% Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left 65% (8 cols): Interactive Conversation */}
        <section
          aria-label="Janela de conversação"
          className="lg:col-span-8 flex flex-col overflow-hidden rounded-xl border border-[#E6E2DA] bg-white"
        >
          {/* WhatsApp Disclaimer Banner when in WhatsApp mode */}
          {isWhatsApp && (
            <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
              <span>Ambiente de Demonstração — Não ligado à API oficial</span>
              <span className="font-mono text-[11px] text-amber-800">Pré-visualização Comercial</span>
            </div>
          )}

          {/* Chat Header */}
          <div
            className={`flex items-center justify-between gap-4 px-5 py-3.5 border-b ${
              isWhatsApp
                ? 'bg-[#075E54] border-[#064E46] text-white'
                : 'bg-[#FAF8F5] border-[#E6E2DA] text-[#1E2422]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              {!avatarError ? (
                <img
                  src={CLINIC_AVATAR_URL}
                  alt={`Logótipo de ${clinic.name}`}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarError(true)}
                  className="h-10 w-10 rounded-full object-cover border border-white/20 shrink-0"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#233D33] text-white text-sm font-semibold shrink-0">
                  CA
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{clinic.name}</p>
                <p
                  className={`truncate text-xs ${
                    isWhatsApp ? 'text-emerald-100/90' : 'text-[#5F6662]'
                  }`}
                >
                  {isWhatsApp
                    ? 'Conta Comercial WhatsApp · Assistente Virtual'
                    : 'Assistente de Receção · Resposta em segundos'}
                </p>
              </div>
            </div>

            <span
              className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                isWhatsApp ? 'text-emerald-100' : 'text-[#5F6662]'
              }`}
            >
              PT-PT Formal
            </span>
          </div>

          {/* Messages Area */}
          <div
            ref={chatContainerRef}
            data-testid="chat-messages-list"
            className={`flex-1 space-y-4 overflow-y-auto p-5 min-h-[420px] max-h-[520px] ${
              isWhatsApp ? 'bg-[#EFEAE2]' : 'bg-[#FAF8F5]/60'
            }`}
          >
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] sm:max-w-[76%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                      isUser
                        ? isWhatsApp
                          ? 'bg-[#D9FDD3] text-[#111B21] border border-[#C3EAB9]'
                          : 'bg-[#233D33] text-white'
                        : msg.escalated
                          ? 'bg-rose-50 text-[#1E2422] border border-rose-200'
                          : 'bg-white text-[#1E2422] border border-[#E6E2DA]'
                    }`}
                  >
                    {!isUser && msg.escalated && (
                      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-rose-800">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Encaminhamento Humano Ativado</span>
                      </div>
                    )}

                    <p className="whitespace-pre-line">{msg.text}</p>

                    {msg.bookingCreatedId && (
                      <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                        <span>Pedido registado como Pendente na Agenda</span>
                        <button
                          type="button"
                          onClick={onNavigateToAppointments}
                          className="inline-flex items-center gap-1 font-semibold text-[#233D33] hover:underline cursor-pointer whitespace-nowrap"
                        >
                          Ver Agenda
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    )}

                    <div
                      className={`mt-1.5 flex items-center justify-end gap-1 text-[11px] tabular-nums ${
                        isUser
                          ? isWhatsApp
                            ? 'text-[#667781]'
                            : 'text-white/75'
                          : 'text-[#5F6662]'
                      }`}
                    >
                      <span>{msg.timestamp}</span>
                      {isUser && isWhatsApp && (
                        <CheckCheck className="h-3.5 w-3.5 text-[#53BDEB]" aria-hidden="true" />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {isSending && (
              <div className="flex justify-start">
                <div className="rounded-xl border border-[#E6E2DA] bg-white px-4 py-3 text-sm text-[#5F6662]">
                  A redigir resposta…
                </div>
              </div>
            )}
          </div>

          {/* Input Bar */}
          <form
            onSubmit={handleSubmit}
            className={`flex items-center gap-2 border-t p-3.5 ${
              isWhatsApp ? 'bg-[#F0F2F5] border-[#D9DDE2]' : 'bg-white border-[#E6E2DA]'
            }`}
          >
            <label htmlFor="simulator-chat-input" className="sr-only">
              Escreva a sua mensagem como cliente
            </label>
            <input
              id="simulator-chat-input"
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Escreva como cliente (ex.: preços, marcação ou dúvida)…"
              disabled={isSending}
              className="flex-1 rounded-lg border border-[#E6E2DA] bg-white px-3.5 py-2.5 text-sm text-[#1E2422] placeholder:text-[#8A918D] focus:border-[#233D33] focus:outline-none"
            />
            <button
              type="submit"
              disabled={isSending || !inputText.trim()}
              aria-label="Enviar mensagem"
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                isWhatsApp
                  ? 'bg-[#008069] hover:bg-[#016A57]'
                  : 'bg-[#233D33] hover:bg-[#1A2F27]'
              }`}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Enviar</span>
            </button>
          </form>
        </section>

        {/* Right 35% (4 cols): AI Decision Inspector & Quick Test Shortcuts */}
        <aside
          aria-label="Inspetor de Decisão da IA e Atalhos de Teste"
          className="lg:col-span-4 space-y-5"
        >
          {/* Inspector Panel */}
          <div className="rounded-xl border border-[#E6E2DA] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[#E6E2DA] pb-3">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-[#233D33]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#1E2422]">
                  Inspetor de Decisão da IA
                </h3>
              </div>
              <span className="text-xs font-medium text-[#5F6662]">
                {inspector.engineSource === 'gemini' ? 'Gemini 2.5 Flash' : 'Motor Local'}
              </span>
            </div>

            {inspector.escalatedToHuman && (
              <div
                role="alert"
                data-testid="human-escalation-banner"
                className="rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-950 space-y-1"
              >
                <div className="flex items-center gap-2 font-semibold text-rose-900">
                  <AlertTriangle className="h-4 w-4 text-rose-700 shrink-0" aria-hidden="true" />
                  <span>Encaminhado para Colaborador</span>
                </div>
                <p className="text-rose-800">
                  {inspector.escalationReason ||
                    'Detetada questão clínica, contraindicação ou pedido sensível.'}
                </p>
              </div>
            )}

            {inspector.bookingStatus === 'pending_created' && (
              <div
                role="status"
                className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950 space-y-1"
              >
                <div className="flex items-center gap-2 font-semibold text-emerald-900">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  <span>Pedido de Marcação Registado (Pendente)</span>
                </div>
                <p className="text-emerald-800">
                  Adicionado à Gestão de Marcações para validação da receção.
                </p>
              </div>
            )}

            <dl className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 py-1 border-b border-[#FAF8F5]">
                <dt className="text-[#5F6662]">Intenção Detetada</dt>
                <dd className="font-semibold text-[#1E2422]">{inspector.detectedIntent}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-1 border-b border-[#FAF8F5]">
                <dt className="text-[#5F6662]">Estado de Marcação</dt>
                <dd className="font-medium text-[#1E2422]">
                  {inspector.bookingStatus === 'pending_created'
                    ? 'Pendente Criado'
                    : inspector.bookingStatus === 'collecting'
                      ? 'A recolher dados'
                      : inspector.bookingStatus === 'slot_unavailable'
                        ? 'Horário indisponível'
                        : 'Sem pedido ativo'}
                </dd>
              </div>
              {inspector.collectedService && (
                <div className="flex items-start justify-between gap-2 py-1 border-b border-[#FAF8F5]">
                  <dt className="text-[#5F6662] shrink-0">Serviço</dt>
                  <dd className="font-medium text-right text-[#1E2422]">
                    {inspector.collectedService}
                  </dd>
                </div>
              )}
              {(inspector.collectedDate || inspector.collectedTime) && (
                <div className="flex items-center justify-between gap-2 py-1 border-b border-[#FAF8F5]">
                  <dt className="text-[#5F6662]">Data / Hora</dt>
                  <dd className="font-mono text-[#1E2422] tabular-nums">
                    {inspector.collectedDate ?? '—'} · {inspector.collectedTime ?? '—'}
                  </dd>
                </div>
              )}
              {inspector.collectedClientName && (
                <div className="flex items-center justify-between gap-2 py-1">
                  <dt className="text-[#5F6662]">Cliente</dt>
                  <dd className="font-medium text-[#1E2422]">
                    {inspector.collectedClientName}
                  </dd>
                </div>
              )}
            </dl>

            <div className="pt-2">
              <button
                type="button"
                onClick={openSaveLeadModal}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#B89352] bg-[#FAF8F5] px-3.5 py-2.5 text-xs font-semibold text-[#1E2422] hover:bg-[#F3EFE6] transition-colors cursor-pointer"
              >
                <UserPlus className="h-4 w-4 text-[#B89352]" aria-hidden="true" />
                <span>Guardar como Lead (Sem Marcação)</span>
              </button>
              {leadSavedBanner && (
                <p className="mt-2 text-xs font-medium text-emerald-800">{leadSavedBanner}</p>
              )}
            </div>
          </div>

          {/* Quick-Test Buttons */}
          <div className="rounded-xl border border-[#E6E2DA] bg-white p-5 space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-[#1E2422]">
                Atalhos de Teste Rápido (1 Clique)
              </h3>
              <p className="mt-0.5 text-xs text-[#5F6662]">
                Cenários-chave para demonstração comercial imediata.
              </p>
            </div>

            <div className="space-y-2">
              {QUICK_TEST_PROMPTS.map((item) => (
                <button
                  key={item.prompt}
                  type="button"
                  disabled={isSending}
                  onClick={() => void handleSendText(item.prompt)}
                  className="w-full text-left rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] px-3.5 py-2.5 transition-colors hover:border-[#233D33] hover:bg-white cursor-pointer disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#233D33]">{item.tag}</span>
                    <ArrowRight className="h-3.5 w-3.5 text-[#5F6662]" aria-hidden="true" />
                  </div>
                  <p className="mt-1 text-xs text-[#1E2422] leading-snug">
                    “{item.prompt}”
                  </p>
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {/* Save as Lead Modal */}
      {showLeadModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-lead-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="save-lead-title" className="text-lg font-semibold text-[#1E2422]">
                  Guardar como Lead (Sem Marcação)
                </h3>
                <p className="mt-0.5 text-xs text-[#5F6662]">
                  Registe este contacto para acompanhamento posterior com validação RGPD.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLeadModal(false)}
                className="text-xs font-medium text-[#5F6662] hover:text-[#1E2422] cursor-pointer"
              >
                Fechar
              </button>
            </div>

            <form onSubmit={handleSaveLeadSubmit} className="space-y-3.5">
              <div>
                <label htmlFor="sim-lead-name" className="block text-xs font-medium text-[#1E2422]">
                  Nome do Cliente *
                </label>
                <input
                  id="sim-lead-name"
                  type="text"
                  value={leadName}
                  onChange={(e) => setLeadName(e.target.value)}
                  placeholder="Ex.: Marta Teixeira"
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sim-lead-contact"
                  className="block text-xs font-medium text-[#1E2422]"
                >
                  Telemóvel ou Email *
                </label>
                <input
                  id="sim-lead-contact"
                  type="text"
                  value={leadContact}
                  onChange={(e) => setLeadContact(e.target.value)}
                  placeholder="Ex.: +351 912 345 678"
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="sim-lead-source"
                    className="block text-xs font-medium text-[#1E2422]"
                  >
                    Origem
                  </label>
                  <select
                    id="sim-lead-source"
                    value={leadSource}
                    onChange={(e) => setLeadSource(e.target.value as LeadSource)}
                    className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                  >
                    <option value="Website">Website</option>
                    <option value="WhatsApp">WhatsApp</option>
                    <option value="Instagram">Instagram</option>
                    <option value="Chamada">Chamada</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="sim-lead-service"
                    className="block text-xs font-medium text-[#1E2422]"
                  >
                    Serviço de Interesse
                  </label>
                  <select
                    id="sim-lead-service"
                    value={leadService}
                    onChange={(e) => setLeadService(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                  >
                    {clinic.services.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="sim-lead-notes" className="block text-xs font-medium text-[#1E2422]">
                  Notas da Conversa
                </label>
                <textarea
                  id="sim-lead-notes"
                  rows={2}
                  value={leadNotes}
                  onChange={(e) => setLeadNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                />
              </div>

              {leadFormError && (
                <p role="alert" className="text-xs font-medium text-rose-700">
                  {leadFormError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowLeadModal(false)}
                  className="rounded-lg border border-[#E6E2DA] px-4 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#233D33] px-4 py-2 text-xs font-medium text-white hover:bg-[#1A2F27] cursor-pointer"
                >
                  Guardar Lead
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
