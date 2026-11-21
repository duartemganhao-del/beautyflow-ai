import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { generateLeadFollowupDraft, sendLeadFollowup } from '../services/geminiService';
import type { ClinicProfile, Lead, LeadSource, LeadStatus } from '../types';

interface LeadsViewProps {
  clinic: ClinicProfile;
  leads: Lead[];
  onToggleOptOut: (id: string, optOut: boolean) => void;
  onUpdateLeadStatus: (id: string, status: LeadStatus) => void;
  onApproveFollowup: (id: string, approvedMessage: string) => void;
  onAddLead: (lead: Omit<Lead, 'id'>) => void;
}

const LEAD_STATUS_STYLE: Record<LeadStatus, string> = {
  'Novo Interesse': 'border-amber-200 bg-amber-50 text-amber-900',
  'Aguarda Seguimento': 'border-[#B89352]/40 bg-[#FAF8F5] text-[#1E2422]',
  Contactado: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  'Convertido em Marcação': 'border-[#233D33]/30 bg-[#233D33]/10 text-[#233D33]',
  'Não Contactar (RGPD)': 'border-rose-200 bg-rose-50 text-rose-900',
};

export const LeadsView: React.FC<LeadsViewProps> = ({
  clinic,
  leads,
  onToggleOptOut,
  onUpdateLeadStatus,
  onApproveFollowup,
  onAddLead,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'Todos' | LeadStatus>('Todos');

  // Follow-up modal state
  const [activeLead, setActiveLead] = useState<Lead | null>(null);
  const [draftMessage, setDraftMessage] = useState('');
  const [draftSource, setDraftSource] = useState<'gemini' | 'local-fallback'>('local-fallback');
  const [isGenerating, setIsGenerating] = useState(false);
  const [copiedSuccess, setCopiedSuccess] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sendMessage, setSendMessage] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null);
  const [waFallbackUrl, setWaFallbackUrl] = useState('');

  // New Lead modal state
  const [showNewLeadModal, setShowNewLeadModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newContact, setNewContact] = useState('');
  const [newSource, setNewSource] = useState<LeadSource>('WhatsApp');
  const [newService, setNewService] = useState(clinic.services[0]?.name ?? '');
  const [newNotes, setNewNotes] = useState('');
  const [newError, setNewError] = useState<string | null>(null);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leads
      .filter((l) => (statusFilter === 'Todos' ? true : l.status === statusFilter))
      .filter((l) => {
        if (!q) return true;
        return (
          l.name.toLowerCase().includes(q) ||
          l.serviceOfInterest.toLowerCase().includes(q) ||
          l.contact.toLowerCase().includes(q)
        );
      });
  }, [leads, searchQuery, statusFilter]);

  const handleOpenFollowup = async (lead: Lead) => {
    if (lead.rgpdOptOut) return;
    setActiveLead(lead);
    setDraftMessage('');
    setCopiedSuccess(false);
    setSendMessage(null);
    setWaFallbackUrl('');
    setIsGenerating(true);

    const res = await generateLeadFollowupDraft(clinic, lead);
    setDraftMessage(res.message);
    setDraftSource(res.source);
    setIsGenerating(false);
  };

  const handleCopyDraft = async () => {
    if (!draftMessage.trim()) return;
    try {
      await navigator.clipboard.writeText(draftMessage);
      setCopiedSuccess(true);
      setTimeout(() => setCopiedSuccess(false), 2500);
    } catch {
      // Fallback ignored if clipboard permissions are restricted
    }
  };

  const handleApproveAndSend = async () => {
    if (!activeLead || !draftMessage.trim()) return;
    setIsSending(true);
    setSendMessage(null);
    setWaFallbackUrl('');

    try {
      const result = await sendLeadFollowup(activeLead.id, draftMessage.trim());
      if (result.ok) {
        onApproveFollowup(activeLead.id, draftMessage.trim());
        setSendMessage({ kind: 'success', text: 'Mensagem entregue pela Meta WhatsApp.' });
        setTimeout(() => setActiveLead(null), 900);
      } else if (result.windowExpired) {
        setWaFallbackUrl(result.waUrl ?? '');
        setSendMessage({
          kind: 'warning',
          text: result.error ?? 'A janela de 24 horas da Meta expirou.',
        });
      } else {
        setSendMessage({
          kind: 'warning',
          text: result.error ?? 'Não foi possível enviar a mensagem pela Meta.',
        });
      }
    } catch {
      setSendMessage({
        kind: 'warning',
        text: 'Não foi possível comunicar com o servidor.',
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleCreateNewLead = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || newName.trim().length < 2) {
      setNewError('Indique o nome do contacto.');
      return;
    }
    if (!newContact.trim() || newContact.trim().length < 5) {
      setNewError('Indique um número de telemóvel ou email válido.');
      return;
    }

    onAddLead({
      name: newName.trim(),
      contact: newContact.trim(),
      source: newSource,
      serviceOfInterest: newService,
      lastContactDate: new Date().toISOString().slice(0, 10),
      notes: newNotes.trim() || 'Registo manual de potencial cliente.',
      status: 'Novo Interesse',
      rgpdOptOut: false,
    });
    setShowNewLeadModal(false);
  };

  const statusTabs: Array<'Todos' | LeadStatus> = [
    'Todos',
    'Novo Interesse',
    'Aguarda Seguimento',
    'Contactado',
    'Convertido em Marcação',
    'Não Contactar (RGPD)',
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-[#1E2422]">
            Recuperação de Leads &amp; Conformidade RGPD
          </h2>
          <p className="mt-1 text-sm text-[#5F6662]">
            Acompanhe potenciais clientes que solicitaram preços ou dúvidas sem concluir marcação.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setNewName('');
            setNewContact('');
            setNewSource('WhatsApp');
            setNewService(clinic.services[0]?.name ?? '');
            setNewNotes('');
            setNewError(null);
            setShowNewLeadModal(true);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#233D33] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#1A2F27] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Adicionar Lead</span>
        </button>
      </div>

      {/* Mandatory Human Approval & RGPD Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-[#B89352]/40 bg-white p-4 text-xs text-[#1E2422]">
        <ShieldCheck className="h-5 w-5 text-[#233D33] shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="font-semibold">
            Nenhum envio automático em massa está ativo. Todos os contactos requerem validação
            humana e base legal RGPD.
          </p>
          <p className="text-[#5F6662]">
            Se um cliente solicitar não ser contactado, ative o interruptor de Opt-out RGPD para
            bloquear imediatamente qualquer seguimento.
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#E6E2DA] bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5F6662]"
            aria-hidden="true"
          />
          <label htmlFor="leads-search" className="sr-only">
            Pesquisar leads por nome ou serviço
          </label>
          <input
            id="leads-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Pesquisar nome, contacto ou serviço…"
            className="w-full rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] py-2 pl-9 pr-3 text-sm text-[#1E2422] focus:border-[#233D33] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] p-1">
          {statusTabs.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === tab
                  ? 'bg-[#233D33] text-white'
                  : 'text-[#5F6662] hover:text-[#1E2422]'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {/* Leads List */}
      {filteredLeads.length === 0 ? (
        <div className="rounded-xl border border-[#E6E2DA] bg-white p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-[#1E2422]">Nenhum lead encontrado</p>
          <p className="text-xs text-[#5F6662]">
            Ajuste os filtros ou guarde contactos a partir do Simulador de Atendimento.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredLeads.map((lead) => (
            <article
              key={lead.id}
              data-testid={`lead-card-${lead.id}`}
              className="flex flex-col justify-between rounded-xl border border-[#E6E2DA] bg-white p-5 space-y-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-[#1E2422]">{lead.name}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#5F6662]">
                      <span className="font-mono tabular-nums">{lead.contact}</span>
                      <span aria-hidden="true">·</span>
                      <span>Origem: {lead.source}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Último contacto: {lead.lastContactDate}</span>
                    </div>
                  </div>

                  <span
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${LEAD_STATUS_STYLE[lead.status]}`}
                  >
                    {lead.status}
                  </span>
                </div>

                <div className="rounded-lg bg-[#FAF8F5] px-3.5 py-2.5 text-xs space-y-1">
                  <p className="font-semibold text-[#233D33]">
                    Interesse: {lead.serviceOfInterest}
                  </p>
                  <p className="text-[#5F6662] leading-relaxed">{lead.notes}</p>
                </div>

                {lead.lastApprovedFollowup && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5 text-xs text-emerald-950 space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold text-emerald-900">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Aprovado por {lead.lastApprovedFollowup.approvedBy} em{' '}
                        <span className="font-mono tabular-nums">
                          {lead.lastApprovedFollowup.approvedAt}
                        </span>
                      </span>
                    </div>
                    <p className="text-emerald-900/90 italic">
                      “{lead.lastApprovedFollowup.message}”
                    </p>
                  </div>
                )}
              </div>

              {/* Footer Controls & RGPD Opt-out */}
              <div className="space-y-3 border-t border-[#E6E2DA] pt-3.5">
                <div className="flex items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[#1E2422] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={lead.rgpdOptOut}
                      onChange={(e) => onToggleOptOut(lead.id, e.target.checked)}
                      className="h-4 w-4 rounded border-[#E6E2DA] accent-rose-700 cursor-pointer"
                    />
                    <span>Não voltar a contactar (Opt-out RGPD)</span>
                  </label>

                  {!lead.rgpdOptOut && lead.status !== 'Convertido em Marcação' && (
                    <button
                      type="button"
                      onClick={() => onUpdateLeadStatus(lead.id, 'Convertido em Marcação')}
                      className="text-xs font-medium text-[#233D33] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Marcar como Convertido
                    </button>
                  )}
                </div>

                {lead.rgpdOptOut ? (
                  <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                    <ShieldAlert className="h-4 w-4 text-rose-700 shrink-0" aria-hidden="true" />
                    <span>
                      Contacto bloqueado por Opt-out RGPD. Não é permitido preparar ou enviar
                      mensagens de seguimento.
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleOpenFollowup(lead)}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#233D33] bg-white px-4 py-2 text-xs font-semibold text-[#233D33] hover:bg-[#233D33] hover:text-white transition-colors cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Preparar Mensagem de Seguimento (IA)</span>
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Human-Approved Follow-up Modal */}
      {activeLead && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="followup-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="followup-modal-title" className="text-lg font-semibold text-[#1E2422]">
                  Seguimento com Aprovação Humana — {activeLead.name}
                </h3>
                <p className="mt-0.5 text-xs text-[#5F6662]">
                  Reveja e edite a sugestão antes de aprovar o registo de envio.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveLead(null)}
                aria-label="Fechar modal de seguimento"
                className="rounded-md p-1 text-[#5F6662] hover:text-[#1E2422] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="rounded-lg bg-[#FAF8F5] px-3.5 py-2.5 text-xs text-[#5F6662] flex items-center justify-between gap-2">
              <span>
                Serviço: <strong className="text-[#1E2422]">{activeLead.serviceOfInterest}</strong>
              </span>
              <span>
                Rascunho: {draftSource === 'gemini' ? 'Gemini 2.5 Flash' : 'Modelo Local PT-PT'}
              </span>
            </div>

            <div>
              <label htmlFor="followup-textarea" className="block text-xs font-medium text-[#1E2422]">
                Texto da Mensagem (Editável)
              </label>
              <textarea
                id="followup-textarea"
                rows={5}
                disabled={isGenerating || isSending}
                value={isGenerating ? 'A redigir sugestão personalizada em PT-PT…' : draftMessage}
                onChange={(e) => setDraftMessage(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm text-[#1E2422] leading-relaxed focus:border-[#233D33] focus:outline-none"
              />
            </div>

            {sendMessage && (
              <div
                className={
                  sendMessage.kind === 'success'
                    ? 'rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900'
                    : 'rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 space-y-2'
                }
              >
                <p>{sendMessage.text}</p>
                {waFallbackUrl && (
                  <a
                    href={waFallbackUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex rounded-md bg-[#233D33] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1A2F27]"
                  >
                    Abrir WhatsApp
                  </a>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={isGenerating || !draftMessage.trim()}
                onClick={() => void handleCopyDraft()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-3.5 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] cursor-pointer disabled:opacity-50"
              >
                {copiedSuccess ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copiar Mensagem</span>
                  </>
                )}
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveLead(null)}
                  className="rounded-lg border border-[#E6E2DA] px-4 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isGenerating || isSending || !draftMessage.trim()}
                  onClick={() => void handleApproveAndSend()}
                  className="rounded-lg bg-[#233D33] px-4 py-2 text-xs font-medium text-white hover:bg-[#1A2F27] cursor-pointer disabled:opacity-50"
                >
                  {isSending ? 'A enviar...' : 'Aprovar e Enviar via WhatsApp'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Lead Modal */}
      {showNewLeadModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-lead-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <h3 id="new-lead-title" className="text-lg font-semibold text-[#1E2422]">
                Adicionar Novo Contacto (Lead)
              </h3>
              <button
                type="button"
                onClick={() => setShowNewLeadModal(false)}
                aria-label="Fechar"
                className="rounded-md p-1 text-[#5F6662] hover:text-[#1E2422] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateNewLead} className="space-y-3.5">
              <div>
                <label htmlFor="new-lead-name" className="block text-xs font-medium text-[#1E2422]">
                  Nome Completo *
                </label>
                <input
                  id="new-lead-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="new-lead-contact" className="block text-xs font-medium text-[#1E2422]">
                  Telemóvel ou Email *
                </label>
                <input
                  id="new-lead-contact"
                  type="text"
                  value={newContact}
                  onChange={(e) => setNewContact(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-lead-source" className="block text-xs font-medium text-[#1E2422]">
                    Origem
                  </label>
                  <select
                    id="new-lead-source"
                    value={newSource}
                    onChange={(e) => setNewSource(e.target.value as LeadSource)}
                    className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                  >
                    <option value="WhatsApp">WhatsApp</option>
                    <option value="Instagram">Instagram</option>
                    <option value="Website">Website</option>
                    <option value="Chamada">Chamada</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="new-lead-service" className="block text-xs font-medium text-[#1E2422]">
                    Serviço de Interesse
                  </label>
                  <select
                    id="new-lead-service"
                    value={newService}
                    onChange={(e) => setNewService(e.target.value)}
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
                <label htmlFor="new-lead-notes" className="block text-xs font-medium text-[#1E2422]">
                  Notas
                </label>
                <textarea
                  id="new-lead-notes"
                  rows={2}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                />
              </div>

              {newError && (
                <p role="alert" className="text-xs font-medium text-rose-700">
                  {newError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewLeadModal(false)}
                  className="rounded-lg border border-[#E6E2DA] px-4 py-2 text-xs font-medium text-[#1E2422] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#233D33] px-4 py-2 text-xs font-medium text-white cursor-pointer"
                >
                  Registar Lead
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
