import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  FileText,
  Lock,
  Power,
  Save,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  Webhook,
  X,
} from 'lucide-react';
import {
  fetchAdminClinicsApi,
  fetchWhatsAppStatus,
  sendTestWhatsAppMessage,
  simulateInboundWhatsAppWebhook,
  updateAdminClinicWhatsAppApi,
} from '../services/geminiService';
import type {
  AdminClinicOverview,
  BootstrapResponse,
  ClinicProfile,
  WhatsAppChecklistItem,
  WhatsAppConnectionStatus,
} from '../types';
import { calculateMetaCostEstimate } from '../utils/scheduling';

interface WhatsAppArchitectureViewProps {
  activeClinicId?: string;
  checklist: WhatsAppChecklistItem[];
  onToggleChecklistItem: (id: string) => void;
  onSyncFromBootstrap?: (data: BootstrapResponse) => void;
  onAdminClinicUpdated?: (clinicId: string, updatedClinic: ClinicProfile) => void;
}

export const WhatsAppArchitectureView: React.FC<WhatsAppArchitectureViewProps> = ({
  activeClinicId,
  checklist,
  onToggleChecklistItem,
  onSyncFromBootstrap,
  onAdminClinicUpdated,
}) => {
  const safeChecklist = Array.isArray(checklist) ? checklist : [];
  const [monthlyInbound, setMonthlyInbound] = useState(450);
  const [monthlyOutOfWindow, setMonthlyOutOfWindow] = useState(80);

  const [waStatus, setWaStatus] = useState<WhatsAppConnectionStatus | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Admin Multi-Clinic WhatsApp Activation State
  const [adminClinics, setAdminClinics] = useState<AdminClinicOverview[]>([]);
  const [phoneIdDrafts, setPhoneIdDrafts] = useState<Record<string, string>>({});
  const [savingClinicId, setSavingClinicId] = useState<string | null>(null);
  const [adminFeedback, setAdminFeedback] = useState<string | null>(null);

  // Inbound webhook simulation state
  const [simPhone, setSimPhone] = useState('351912345678');
  const [simName, setSimName] = useState('Beatriz Oliveira');
  const [simText, setSimText] = useState(
    'Olá, quais são os valores da limpeza de pele?'
  );
  const [simBusy, setSimBusy] = useState(false);
  const [simFeedback, setSimFeedback] = useState<string | null>(null);

  // Real outbound Meta Graph API test state
  const [testTo, setTestTo] = useState('351912345678');
  const [testBody, setTestBody] = useState(
    'Olá! Mensagem de teste da BeautyFlow ligada à Meta WhatsApp Cloud API.'
  );
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  // RGPD / DPA Modal
  const [showRgpdModal, setShowRgpdModal] = useState(false);

  useEffect(() => {
    void fetchWhatsAppStatus().then((st) => {
      if (st) {
        setWaStatus(st);
        if (Array.isArray(st.clinics) && st.clinics.length > 0) {
          setAdminClinics(st.clinics);
          const drafts: Record<string, string> = {};
          for (const c of st.clinics) {
            drafts[c.id] = c.whatsappPhoneNumberId ?? '';
          }
          setPhoneIdDrafts(drafts);
        }
      }
    });
    void fetchAdminClinicsApi().then((list) => {
      setAdminClinics(list);
      const drafts: Record<string, string> = {};
      for (const c of list) {
        drafts[c.id] = c.whatsappPhoneNumberId ?? '';
      }
      setPhoneIdDrafts(drafts);
    });
  }, [activeClinicId]);

  const handleSaveClinicActivation = async (
    target: AdminClinicOverview,
    nextActive: boolean
  ) => {
    setSavingClinicId(target.id);
    setAdminFeedback(null);
    const phoneId = phoneIdDrafts[target.id] ?? '';
    const res = await updateAdminClinicWhatsAppApi(target.id, {
      whatsappPhoneNumberId: phoneId,
      whatsappActive: nextActive,
    });
    setSavingClinicId(null);

    if (res.error) {
      setAdminFeedback(res.error);
      return;
    }

    if (res.clinicsAdmin) {
      setAdminClinics(res.clinicsAdmin);
    }
    if (res.clinic && activeClinicId === target.id) {
      onAdminClinicUpdated?.(target.id, res.clinic);
    }
    setAdminFeedback(
      `Configuração WhatsApp de "${target.name}" guardada (${
        nextActive ? 'Ativo e a Responder' : 'Aguardar Ativação'
      }).`
    );
  };

  const completedCount = useMemo(
    () => safeChecklist.filter((item) => item?.completed).length,
    [safeChecklist]
  );

  const costEstimate = useMemo(
    () => calculateMetaCostEstimate(monthlyInbound, monthlyOutOfWindow),
    [monthlyInbound, monthlyOutOfWindow]
  );

  const webhookUrl =
    waStatus?.publicWebhookUrl ||
    `${window.location.origin}/api/whatsapp/webhook`;

  const handleCopyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 2500);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSimulateInbound = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simText.trim() || simBusy) return;
    setSimBusy(true);
    setSimFeedback(null);

    const res = await simulateInboundWhatsAppWebhook({
      from: simPhone,
      senderName: simName,
      text: simText,
    });

    if (res.ok && res.bootstrap) {
      onSyncFromBootstrap?.(res.bootstrap);
      const refreshed = await fetchWhatsAppStatus();
      if (refreshed) setWaStatus(refreshed);
      setSimFeedback(
        'Webhook processado pelo servidor. Verifique a resposta no registo abaixo e os alertas no topo.'
      );
    } else {
      setSimFeedback(res.error || 'Erro ao simular webhook.');
    }
    setSimBusy(false);
  };

  const handleTestMetaSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testTo.trim() || !testBody.trim() || testBusy) return;
    setTestBusy(true);
    setTestResult(null);

    const res = await sendTestWhatsAppMessage(testTo, testBody);
    if (res.ok) {
      setTestResult({
        ok: true,
        text: res.message || 'Mensagem enviada com sucesso via Meta Graph API.',
      });
    } else {
      setTestResult({
        ok: false,
        text: res.error || 'Não foi possível enviar via Meta Graph API.',
      });
    }
    setTestBusy(false);
  };

  const isMetaLiveReady = Boolean(
    waStatus?.accessTokenConfigured && waStatus?.phoneNumberIdConfigured
  );
  const safeAdminClinics = Array.isArray(adminClinics) ? adminClinics : [];
  const recentEvents = Array.isArray(waStatus?.recentEvents)
    ? waStatus.recentEvents
    : Array.isArray(waStatus?.logs)
      ? waStatus.logs
      : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-[#1E2422]">
            Integração WhatsApp Business &amp; Prontidão RGPD
          </h2>
          <p className="mt-1 text-sm text-[#5F6662]">
            Configuração técnica de Webhook Meta Cloud API, diagnóstico de variáveis do servidor e
            documentação legal RGPD para clínicas.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowRgpdModal(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-[#233D33] bg-white px-4 py-2 text-xs font-semibold text-[#233D33] hover:bg-[#233D33] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileText className="h-4 w-4" aria-hidden="true" />
          <span>Política de Privacidade &amp; Minuta DPA</span>
        </button>
      </div>

      {/* Admin Panel: Client Clinics WhatsApp Activation & Phone Number ID Assignment */}
      <section
        aria-labelledby="admin-clinics-wa-heading"
        className="rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-[#E6E2DA] pb-4">
          <div className="flex items-start gap-3">
            <Building2 className="h-5 w-5 text-[#233D33] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h3 id="admin-clinics-wa-heading" className="text-base font-semibold text-[#1E2422]">
                Ativação WhatsApp por Clínica Cliente (Painel Admin)
              </h3>
              <p className="text-xs text-[#5F6662]">
                Cole o <code className="font-mono">WHATSAPP_PHONE_NUMBER_ID</code> atribuído na Meta
                e ative o estado de cada clínica registada.
              </p>
            </div>
          </div>
          <span className="text-xs font-semibold text-[#233D33] tabular-nums whitespace-nowrap">
            {safeAdminClinics.length} clínica{safeAdminClinics.length === 1 ? '' : 's'} registada
            {safeAdminClinics.length === 1 ? '' : 's'}
          </span>
        </div>

        {adminFeedback && (
          <p
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
          >
            {adminFeedback}
          </p>
        )}

        <div className="space-y-3">
          {safeAdminClinics.length === 0 && (
            <p className="rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] px-3.5 py-3 text-sm text-[#5F6662]">
              Nenhuma clínica registada ainda.
            </p>
          )}
          {safeAdminClinics.map((item) => {
            const isActive = Boolean(item.whatsappActive);
            const isSaving = savingClinicId === item.id;
            return (
              <div
                key={item.id}
                data-testid={`admin-clinic-row-${item.id}`}
                className="rounded-xl border border-[#E6E2DA] bg-[#FAF8F5]/70 p-4 space-y-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-[#1E2422]">{item.name}</p>
                    <p className="text-xs text-[#5F6662]">
                      Conta: {item.ownerEmail || item.email || '—'} · WhatsApp pretendido:{' '}
                      <span className="font-mono font-medium text-[#1E2422] tabular-nums">
                        {item.whatsappDisplayNumber || item.phone}
                      </span>
                    </p>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 w-fit ${
                      isActive
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-amber-200 bg-amber-50 text-amber-900'
                    }`}
                  >
                    {isActive ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                    )}
                    <span>
                      {isActive
                        ? 'Ativo e a Responder'
                        : 'Aguardar Ativação pela Equipa BeautyFlow'}
                    </span>
                  </span>
                </div>

                <div className="flex flex-col gap-2.5 lg:flex-row lg:items-end">
                  <div className="flex-1">
                    <label
                      htmlFor={`admin-phone-id-${item.id}`}
                      className="block text-[11px] font-semibold text-[#1E2422]"
                    >
                      WHATSAPP_PHONE_NUMBER_ID (Meta)
                    </label>
                    <input
                      id={`admin-phone-id-${item.id}`}
                      type="text"
                      value={phoneIdDrafts[item.id] ?? ''}
                      onChange={(e) =>
                        setPhoneIdDrafts((prev) => ({
                          ...prev,
                          [item.id]: e.target.value,
                        }))
                      }
                      placeholder="Ex.: 482910384712345"
                      className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-2 font-mono text-xs tabular-nums text-[#1E2422] focus:border-[#233D33] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleSaveClinicActivation(item, isActive)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-3.5 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Guardar ID</span>
                    </button>

                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleSaveClinicActivation(item, !isActive)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                        isActive
                          ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                          : 'bg-[#233D33] text-white hover:bg-[#1A2F27]'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{isActive ? 'Pausar WhatsApp' : 'Ativar WhatsApp'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Live Webhook & Meta Configuration Diagnostics */}
      <section
        aria-labelledby="meta-webhook-heading"
        className="rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#E6E2DA] pb-4">
          <div className="flex items-start gap-3">
            <Webhook className="h-5 w-5 text-[#233D33] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h3 id="meta-webhook-heading" className="text-base font-semibold text-[#1E2422]">
                Ligação Real Meta WhatsApp Business Cloud API
              </h3>
              <p className="text-xs text-[#5F6662]">
                Endpoint oficial ativo no servidor para receber e responder a mensagens reais no seu
                telemóvel.
              </p>
            </div>
          </div>
          <span
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 ${
              isMetaLiveReady
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {isMetaLiveReady
              ? 'Credenciais Meta Detetadas'
              : 'Aguardar Variáveis Meta no Servidor'}
          </span>
        </div>

        {/* Callback URL Copy Box */}
        <div className="rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] p-4 space-y-2">
          <p className="text-xs font-semibold text-[#1E2422]">
            URL de Callback do Webhook (colar no painel Meta for Developers → WhatsApp →
            Configuração)
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="flex-1 rounded-md border border-[#E6E2DA] bg-white px-3 py-2 font-mono text-xs text-[#1E2422] break-all">
              {webhookUrl}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyWebhook()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-3.5 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedWebhook ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>Copiado</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copiar URL</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Server Environment Readiness Indicators (no secret values exposed) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              label: 'WHATSAPP_ACCESS_TOKEN',
              ok: Boolean(waStatus?.accessTokenConfigured),
              hint: 'Token Graph API Meta',
            },
            {
              label: 'WHATSAPP_PHONE_NUMBER_ID',
              ok: Boolean(waStatus?.phoneNumberIdConfigured),
              hint: 'ID do número de envio',
            },
            {
              label: 'WHATSAPP_VERIFY_TOKEN',
              ok: Boolean(waStatus?.verifyTokenConfigured),
              hint: 'Padrão: beautyflow_verify_token',
            },
            {
              label: 'META_APP_SECRET',
              ok: Boolean(waStatus?.appSecretConfigured),
              hint: 'Assinatura X-Hub-Signature-256',
            },
          ].map((envItem) => (
            <div
              key={envItem.label}
              className="rounded-lg border border-[#E6E2DA] bg-[#FAF8F5]/60 p-3 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold text-[#1E2422] truncate">
                  {envItem.label}
                </span>
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                    envItem.ok ? 'text-emerald-800' : 'text-amber-800'
                  }`}
                >
                  {envItem.ok ? 'Ativo' : 'Por definir'}
                </span>
              </div>
              <p className="text-[11px] text-[#5F6662]">{envItem.hint}</p>
            </div>
          ))}
        </div>

        {/* Two Side-by-Side Test Panels */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 pt-2">
          {/* Simulate Inbound Webhook */}
          <form
            onSubmit={(e) => void handleSimulateInbound(e)}
            className="rounded-xl border border-[#E6E2DA] bg-[#FAF8F5]/50 p-4 space-y-3"
          >
            <div>
              <h4 className="text-sm font-semibold text-[#1E2422]">
                1. Testar Receção de Webhook (Pipeline Completo)
              </h4>
              <p className="text-xs text-[#5F6662]">
                Envia um payload Meta real para o servidor: testa IA, marcações pendentes, alertas
                e Opt-out automático (ex.: escreva “PARAR”).
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="wh-sim-phone" className="block text-xs font-medium text-[#1E2422]">
                  Telemóvel Remetente
                </label>
                <input
                  id="wh-sim-phone"
                  type="text"
                  value={simPhone}
                  onChange={(e) => setSimPhone(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="wh-sim-name" className="block text-xs font-medium text-[#1E2422]">
                  Nome Perfil WhatsApp
                </label>
                <input
                  id="wh-sim-name"
                  type="text"
                  value={simName}
                  onChange={(e) => setSimName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-1.5 text-xs"
                />
              </div>
            </div>

            <div>
              <label htmlFor="wh-sim-text" className="block text-xs font-medium text-[#1E2422]">
                Mensagem Recebida
              </label>
              <input
                id="wh-sim-text"
                type="text"
                value={simText}
                onChange={(e) => setSimText(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-2 text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={simBusy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#233D33] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1A2F27] cursor-pointer disabled:opacity-50"
            >
              <Webhook className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{simBusy ? 'A processar…' : 'Simular Mensagem Recebida'}</span>
            </button>

            {simFeedback && (
              <p className="text-xs font-medium text-emerald-800">{simFeedback}</p>
            )}
          </form>

          {/* Send Real Test Message via Meta Graph API */}
          <form
            onSubmit={(e) => void handleTestMetaSend(e)}
            className="rounded-xl border border-[#E6E2DA] bg-[#FAF8F5]/50 p-4 space-y-3"
          >
            <div>
              <h4 className="text-sm font-semibold text-[#1E2422]">
                2. Testar Envio Real para o seu Telemóvel (Meta API)
              </h4>
              <p className="text-xs text-[#5F6662]">
                Dispara uma mensagem real via Graph API quando as variáveis Meta estiverem
                configuradas nos Segredos do servidor.
              </p>
            </div>

            <div>
              <label htmlFor="wh-test-to" className="block text-xs font-medium text-[#1E2422]">
                Número Destino (formato internacional, sem +)
              </label>
              <input
                id="wh-test-to"
                type="text"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder="351912345678"
                className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-1.5 font-mono text-xs tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="wh-test-body" className="block text-xs font-medium text-[#1E2422]">
                Texto da Mensagem de Teste
              </label>
              <input
                id="wh-test-body"
                type="text"
                value={testBody}
                onChange={(e) => setTestBody(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-2 text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={testBusy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#233D33] bg-white px-3.5 py-2 text-xs font-semibold text-[#233D33] hover:bg-[#233D33] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{testBusy ? 'A enviar…' : 'Enviar via Meta API'}</span>
            </button>

            {testResult && (
              <p
                className={`text-xs font-medium ${
                  testResult.ok ? 'text-emerald-800' : 'text-rose-800'
                }`}
              >
                {testResult.text}
              </p>
            )}
          </form>
        </div>

        {/* Recent Inbound Webhook Events */}
        {recentEvents.length > 0 && (
          <div className="space-y-2.5 pt-2 border-t border-[#E6E2DA]">
            <h4 className="text-xs font-semibold text-[#5F6662]">
              Registo de Webhooks WhatsApp Processados ({recentEvents.length})
            </h4>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {(recentEvents ?? []).map((ev) => (
                <div
                  key={ev?.id ?? `${ev?.from ?? 'evento'}-${ev?.createdAt ?? ''}`}
                  className="rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] p-3 text-xs space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#1E2422]">
                      {ev?.senderName ?? 'Remetente desconhecido'} (
                      <span className="font-mono tabular-nums">+{ev?.from ?? ''}</span>)
                    </span>
                    <span className="text-[11px] font-medium text-[#5F6662]">
                      {ev?.deliveryStatus === 'enviado_meta'
                        ? 'Respondido via Meta API'
                        : ev?.deliveryStatus === 'erro_envio'
                          ? 'Erro no envio Meta'
                          : 'Simulação local / Sem token'}
                      {ev?.bookingCreatedId ? ' · Marcação Pendente criada' : ''}
                      {ev?.escalated ? ' · Encaminhamento Humano' : ''}
                    </span>
                  </div>
                  <p className="text-[#1E2422]">
                    <strong className="text-[#5F6662]">Recebida:</strong> {ev?.inboundText ?? ''}
                  </p>
                  <p className="text-[#233D33]">
                    <strong>Resposta IA:</strong> {ev?.outboundReply ?? ''}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Mode Comparison */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#233D33]/30 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-[#233D33]" aria-hidden="true" />
              <h3 className="text-base font-semibold text-[#1E2422]">
                Modo MVP / Demonstração Local
              </h3>
            </div>
            <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900 tabular-nums">
              Custo: 0 €
            </span>
          </div>
          <p className="text-xs text-[#5F6662] leading-relaxed">
            Ambiente ativo nesta apresentação. Simula integralmente o atendimento em PT-PT,
            recolha de marcações Pendentes, bloqueio clínico e seguimento de leads sem depender de
            aprovação prévia da Meta.
          </p>
          <ul className="space-y-1.5 text-xs text-[#1E2422] pt-1">
            <li>• Dados persistidos no servidor por clínica (multi-clínica isolada).</li>
            <li>• Ideal para validação comercial e treino da base de conhecimento da clínica.</li>
            <li>• Zero custos de infraestrutura ou envio de mensagens reais.</li>
          </ul>
        </div>

        <div className="rounded-xl border border-[#E6E2DA] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-[#B89352]" aria-hidden="true" />
              <h3 className="text-base font-semibold text-[#1E2422]">
                Integração Oficial WhatsApp Business Cloud API (Meta)
              </h3>
            </div>
            <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#5F6662]">
              Produção
            </span>
          </div>
          <p className="text-xs text-[#5F6662] leading-relaxed">
            Ligação oficial em conformidade com os termos da Meta e o RGPD europeu, utilizando
            números verificados e templates aprovados sem risco de bloqueio de conta.
          </p>
          <ul className="space-y-1.5 text-xs text-[#1E2422] pt-1">
            <li>• Receção e resposta 24/7 no número oficial da clínica via Webhook HTTPS.</li>
            <li>• Registo de consentimento, Opt-Out automático (“PARAR”) e auditoria humana.</li>
            <li>• Faturação direta e transparente pela tabela oficial da Meta para Portugal.</li>
          </ul>
        </div>
      </div>

      {/* Interactive 5-Step Readiness Checklist */}
      <section
        aria-labelledby="checklist-heading"
        className="rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-[#E6E2DA] pb-4">
          <div>
            <h3 id="checklist-heading" className="text-base font-semibold text-[#1E2422]">
              Checklist de Requisitos para Produção Oficial
            </h3>
            <p className="text-xs text-[#5F6662]">
              Clique em cada requisito para assinalar o estado de preparação da clínica.
            </p>
          </div>
          <div className="text-xs font-semibold text-[#233D33] tabular-nums">
            {completedCount} de {safeChecklist.length} requisitos concluídos
          </div>
        </div>

        <div className="space-y-2.5">
          {safeChecklist.map((item) => (
            <button
              key={item?.id ?? item?.title ?? 'checklist-item'}
              type="button"
              onClick={() => item?.id && onToggleChecklistItem(item.id)}
              className={`w-full text-left flex items-start gap-3.5 rounded-xl border p-4 transition-colors cursor-pointer ${
                item?.completed
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : 'border-[#E6E2DA] bg-[#FAF8F5]/50 hover:bg-white'
              }`}
            >
              {item?.completed ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <Circle className="h-5 w-5 text-[#8A918D] shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#1E2422]">{item?.title ?? ''}</p>
                <p className="text-xs text-[#5F6662] leading-relaxed">{item?.description ?? ''}</p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Transparent Meta Cost Simulator (Portugal) */}
      <section
        aria-labelledby="cost-sim-heading"
        className="rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-5"
      >
        <div className="flex items-start gap-3 border-b border-[#E6E2DA] pb-4">
          <Calculator className="h-5 w-5 text-[#B89352] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h3 id="cost-sim-heading" className="text-base font-semibold text-[#1E2422]">
              Simulador Transparente de Custos Meta (Portugal)
            </h3>
            <p className="text-xs text-[#5F6662]">
              As conversas de serviço iniciadas pelo cliente beneficiam de uma quota gratuita mensal
              de 1.000 conversas na Meta. Mensagens de seguimento/marketing fora da janela de 24h
              têm custo unitário segundo a tabela oficial da Meta para Portugal.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 space-y-5">
            <div>
              <div className="flex items-center justify-between text-xs font-medium text-[#1E2422]">
                <label htmlFor="sim-inbound-slider">
                  Conversas de serviço iniciadas por clientes / mês
                </label>
                <span className="font-mono font-semibold tabular-nums">
                  {monthlyInbound} conversas/mês
                </span>
              </div>
              <input
                id="sim-inbound-slider"
                type="range"
                min={0}
                max={2500}
                step={50}
                value={monthlyInbound}
                onChange={(e) => setMonthlyInbound(Number(e.target.value))}
                className="mt-2 w-full accent-[#233D33] cursor-pointer"
              />
              <p className="mt-1 text-[11px] text-[#5F6662]">
                Primeiras 1.000 conversas de serviço mensais incluídas na quota gratuita da Meta.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs font-medium text-[#1E2422]">
                <label htmlFor="sim-followup-slider">
                  Mensagens de seguimento / marketing fora da janela 24h / mês
                </label>
                <span className="font-mono font-semibold tabular-nums">
                  {monthlyOutOfWindow} mensagens/mês
                </span>
              </div>
              <input
                id="sim-followup-slider"
                type="range"
                min={0}
                max={1000}
                step={10}
                value={monthlyOutOfWindow}
                onChange={(e) => setMonthlyOutOfWindow(Number(e.target.value))}
                className="mt-2 w-full accent-[#B89352] cursor-pointer"
              />
              <p className="mt-1 text-[11px] text-[#5F6662]">
                Estimativa indicativa de ~0,055 € por mensagem aprovada fora da janela de 24h em
                Portugal.
              </p>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-[#E6E2DA] bg-[#FAF8F5] p-5 space-y-3">
            <h4 className="text-xs font-semibold text-[#5F6662]">
              Estimativa Mensal de Taxas Meta
            </h4>
            <dl className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <dt className="text-[#5F6662]">Quota gratuita de serviço</dt>
                <dd className="font-mono text-[#1E2422] tabular-nums">
                  {costEstimate.freeServiceQuota} conversas
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[#5F6662]">Conversas de serviço faturáveis</dt>
                <dd className="font-mono text-[#1E2422] tabular-nums">
                  {costEstimate.billableServiceConversations} ({costEstimate.serviceCostEur.toFixed(2)} €)
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[#5F6662]">Mensagens fora da janela 24h</dt>
                <dd className="font-mono text-[#1E2422] tabular-nums">
                  {costEstimate.followUpCostEur.toFixed(2)} €
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-[#E6E2DA] pt-2.5 text-sm font-semibold text-[#233D33]">
                <dt>Custo Meta Estimado / Mês</dt>
                <dd
                  data-testid="meta-cost-total"
                  className="font-mono text-base tabular-nums"
                >
                  {costEstimate.totalEstimatedCostEur.toFixed(2)} €
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      {/* RGPD & Security Footer Note */}
      <div className="flex items-center gap-3 rounded-xl border border-[#E6E2DA] bg-white px-5 py-3.5 text-xs text-[#5F6662]">
        <Lock className="h-4 w-4 text-[#233D33] shrink-0" aria-hidden="true" />
        <span>
          Arquitetura preparada para alojamento na União Europeia, encriptação em trânsito (TLS) e
          cumprimento integral do RGPD (direito ao apagamento e opt-out imediato).
        </span>
        <ShieldCheck className="h-4 w-4 text-[#B89352] shrink-0 ml-auto hidden sm:block" aria-hidden="true" />
      </div>

      {/* RGPD & DPA Legal Modal */}
      {showRgpdModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rgpd-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-[#E6E2DA] pb-3">
              <div>
                <h3 id="rgpd-modal-title" className="text-lg font-semibold text-[#1E2422]">
                  Política de Privacidade &amp; Acordo de Subcontratação (DPA — RGPD)
                </h3>
                <p className="text-xs text-[#5F6662]">
                  Documentação base pronta a adaptar e disponibilizar às clínicas clientes em
                  Portugal.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRgpdModal(false)}
                aria-label="Fechar documentação RGPD"
                className="rounded-md p-1 text-[#5F6662] hover:text-[#1E2422] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-4 text-xs text-[#1E2422] leading-relaxed">
              <section className="space-y-1">
                <h4 className="font-semibold text-sm text-[#233D33]">
                  1. Papéis RGPD (Responsável vs. Subcontratante)
                </h4>
                <p>
                  A clínica aderente atua como <strong>Responsável pelo Tratamento</strong> dos
                  dados pessoais dos seus pacientes/clientes (nome, contacto telefónico, pedido de
                  marcação). A plataforma BeautyFlow atua estritamente como{' '}
                  <strong>Subcontratante</strong> ao abrigo do Artigo 28.º do Regulamento (UE)
                  2016/679 (RGPD).
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-sm text-[#233D33]">
                  2. Finalidade, Minimização e Bloqueio Clínico
                </h4>
                <p>
                  O assistente virtual recolhe apenas os dados estritamente necessários ao
                  atendimento informativo e pedido de marcação. Mensagens envolvendo dados clínicos
                  sensíveis (Artigo 9.º RGPD), gravidez ou sintomas médicos são bloqueadas de
                  aconselhamento automático e encaminhadas para uma especialista humana.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-sm text-[#233D33]">
                  3. Direito de Oposição e Opt-Out Imediato
                </h4>
                <p>
                  Qualquer cliente que responda com termos como <em>“PARAR”</em>, <em>“STOP”</em>{' '}
                  ou <em>“Não contactar”</em> no WhatsApp, ou cujo colaborador ative o interruptor{' '}
                  <strong>Opt-Out RGPD</strong>, fica bloqueado para futuras mensagens comerciais.
                  Nenhum seguimento é enviado sem revisão e aprovação humana prévia.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-sm text-[#233D33]">
                  4. Medidas Técnicas de Segurança
                </h4>
                <p>
                  Encriptação TLS em trânsito, autenticação de colaboradores com palavras-passe
                  cifradas (`scrypt`), isolamento lógico por clínica (`tenantId`) e validação de
                  assinatura criptográfica HMAC-SHA256 nos webhooks da Meta.
                </p>
              </section>
            </div>

            <div className="flex justify-end pt-2 border-t border-[#E6E2DA]">
              <button
                type="button"
                onClick={() => setShowRgpdModal(false)}
                className="rounded-lg bg-[#233D33] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
