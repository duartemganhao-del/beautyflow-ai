import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarSync,
  CheckCircle2,
  Copy,
  Download,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  CalendarSyncStatus,
  ClinicProfile,
  FaqItem,
  ServiceCategory,
  ServiceItem,
} from '../types';
import { DEFAULT_WEEKLY_SCHEDULE } from '../types';

interface ClinicConfigViewProps {
  clinic: ClinicProfile;
  clinicId?: string;
  calendarSync?: CalendarSyncStatus;
  isAdmin?: boolean;
  onSaveClinic: (updated: ClinicProfile) => void;
}

type ConfigSection = 'geral' | 'horarios' | 'servicos' | 'faqs' | 'agenda';

function isValidCalendarLink(value: string): boolean {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim().replace(/^webcals?:\/\//i, 'https://'));
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function withDefaultSchedule(clinic: ClinicProfile): ClinicProfile {
  return {
    ...clinic,
    schedule:
      Array.isArray(clinic?.schedule) && clinic.schedule.length === 7
        ? clinic.schedule
        : DEFAULT_WEEKLY_SCHEDULE.map((day) => ({ ...day })),
  };
}

export const ClinicConfigView: React.FC<ClinicConfigViewProps> = ({
  clinic,
  clinicId = '',
  calendarSync,
  isAdmin = true,
  onSaveClinic,
}) => {
  const [draft, setDraft] = useState<ClinicProfile>(() => withDefaultSchedule(clinic));
  const [activeSection, setActiveSection] = useState<ConfigSection>('geral');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [feedCopied, setFeedCopied] = useState(false);
  const feedInputRef = useRef<HTMLInputElement | null>(null);

  const calendarFeedUrl =
    clinicId && clinic.calendarFeedToken && typeof window !== 'undefined'
      ? `${window.location.origin}/api/clinics/${encodeURIComponent(clinicId)}/calendar.ics?token=${encodeURIComponent(clinic.calendarFeedToken)}`
      : '';

  const handleSaveCalendarSync = (e: React.FormEvent) => {
    e.preventDefault();
    const externalIcsUrl = draft.externalIcsUrl?.trim() ?? '';
    const googleCalendarId = draft.googleCalendarId?.trim() ?? '';
    if (!isValidCalendarLink(externalIcsUrl)) {
      setCalendarError('O link .ics tem de começar por https://, http:// ou webcal://.');
      return;
    }
    if (googleCalendarId && /\s/.test(googleCalendarId)) {
      setCalendarError('O Google Calendar ID não pode conter espaços.');
      return;
    }
    setCalendarError(null);
    const updated: ClinicProfile = {
      ...draft,
      externalIcsUrl: externalIcsUrl || undefined,
      googleCalendarId: googleCalendarId || undefined,
    };
    setDraft(updated);
    onSaveClinic(updated);
    setSaveNotice('Sincronização de agenda guardada.');
    setTimeout(() => setSaveNotice(null), 4000);
  };

  const handleCopyFeedUrl = async () => {
    if (!calendarFeedUrl) return;
    try {
      await navigator.clipboard.writeText(calendarFeedUrl);
    } catch {
      feedInputRef.current?.select();
      document.execCommand('copy');
    }
    setFeedCopied(true);
    setTimeout(() => setFeedCopied(false), 2500);
  };

  // Add service form state
  const [newSvcName, setNewSvcName] = useState('');
  const [newSvcCat, setNewSvcCat] = useState<ServiceCategory>('Rosto');
  const [newSvcDuration, setNewSvcDuration] = useState(45);
  const [newSvcPrice, setNewSvcPrice] = useState(60);
  const [newSvcDesc, setNewSvcDesc] = useState('');
  const [svcError, setSvcError] = useState<string | null>(null);

  // Add FAQ form state
  const [newFaqQ, setNewFaqQ] = useState('');
  const [newFaqA, setNewFaqA] = useState('');

  // Add escalation rule
  const [newRule, setNewRule] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(withDefaultSchedule(clinic));
  }, [clinic]);

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!draft.name.trim()) return;
    onSaveClinic(draft);
    setSaveNotice(
      'Dados guardados. O Assistente IA já está atualizado com esta configuração.'
    );
    setTimeout(() => setSaveNotice(null), 4000);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = draft.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    a.download = `${slug || 'clinica'}-perfil.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as ClinicProfile;
        if (
          !parsed.name ||
          !Array.isArray(parsed.services) ||
          !Array.isArray(parsed.schedule)
        ) {
          throw new Error('Estrutura JSON incompatível com o perfil da clínica.');
        }
        setDraft(parsed);
        onSaveClinic(parsed);
        setSaveNotice(`Perfil "${parsed.name}" importado e ativado com sucesso.`);
      } catch (err) {
        setImportError(
          err instanceof Error ? err.message : 'Não foi possível ler o ficheiro JSON.'
        );
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleAddService = () => {
    if (!newSvcName.trim()) {
      setSvcError('Indique o nome do novo tratamento.');
      return;
    }
    setSvcError(null);
    const item: ServiceItem = {
      id: `srv-${Date.now().toString(36)}`,
      name: newSvcName.trim(),
      category: newSvcCat,
      durationMinutes: Math.max(10, Number(newSvcDuration) || 30),
      priceEur: Math.max(0, Number(newSvcPrice) || 0),
      description: newSvcDesc.trim() || 'Tratamento personalizado na clínica.',
    };
    const updated = { ...draft, services: [...draft.services, item] };
    setDraft(updated);
    onSaveClinic(updated);
    setNewSvcName('');
    setNewSvcDesc('');
    setSaveNotice('Novo serviço adicionado e sincronizado com o Assistente IA.');
    setTimeout(() => setSaveNotice(null), 3500);
  };

  const handleUpdateService = (id: string, patch: Partial<ServiceItem>) => {
    setDraft((prev) => ({
      ...prev,
      services: prev.services.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const handleRemoveService = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      services: prev.services.filter((s) => s.id !== id),
    }));
  };

  const handleAddFaq = () => {
    if (!newFaqQ.trim() || !newFaqA.trim()) return;
    const item: FaqItem = {
      id: `faq-${Date.now().toString(36)}`,
      question: newFaqQ.trim(),
      answer: newFaqA.trim(),
    };
    setDraft((prev) => ({ ...prev, faqs: [...prev.faqs, item] }));
    setNewFaqQ('');
    setNewFaqA('');
  };

  const handleAddRule = () => {
    if (!newRule.trim()) return;
    setDraft((prev) => ({
      ...prev,
      escalationRules: [...prev.escalationRules, newRule.trim()],
    }));
    setNewRule('');
  };

  return (
    <div className="space-y-6">
      {/* Header + Commercial Utility Buttons */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-[#1E2422]">
            {isAdmin
              ? 'Configurar Clínica (Personalização White-Label)'
              : 'A Minha Clínica'}
          </h2>
          <p className="mt-1 text-sm text-[#5F6662]">
            {isAdmin
              ? 'Adapte nome, serviços, preços e horários em menos de 2 minutos durante uma reunião comercial.'
              : 'Edite os dados da sua clínica, serviços, preços, horários, morada e perguntas frequentes.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-3.5 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Importar Perfil (.JSON)</span>
              </button>

              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-3.5 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Exportar Perfil (.JSON)</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => handleSave()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#233D33] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A2F27] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Guardar Alterações</span>
          </button>
        </div>
      </div>

      {saveNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
          <span>{saveNotice}</span>
        </div>
      )}

      {importError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          {importError}
        </div>
      )}

      {/* Section Tabs */}
      <div
        role="tablist"
        aria-label="Secções de configuração da clínica"
        className="flex flex-wrap items-center gap-1 rounded-xl border border-[#E6E2DA] bg-white p-1.5 w-fit"
      >
        {[
          { id: 'geral', label: 'Dados Gerais & Política' },
          { id: 'horarios', label: 'Horário Semanal' },
          { id: 'servicos', label: `Serviços e Preços (${draft.services.length})` },
          { id: 'faqs', label: 'FAQs & Encaminhamento' },
          { id: 'agenda', label: 'Sincronização de Agenda' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeSection === tab.id}
            onClick={() => setActiveSection(tab.id as ConfigSection)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeSection === tab.id
                ? 'bg-[#233D33] text-white'
                : 'text-[#5F6662] hover:text-[#1E2422]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Section 1: General Info & Cancellation */}
      {activeSection === 'geral' && (
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-5"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label htmlFor="cfg-clinic-name" className="block text-xs font-semibold text-[#1E2422]">
                Nome da Clínica
              </label>
              <input
                id="cfg-clinic-name"
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm focus:border-[#233D33] focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="cfg-clinic-address" className="block text-xs font-semibold text-[#1E2422]">
                Morada e Indicações de Acesso / Estacionamento
              </label>
              <input
                id="cfg-clinic-address"
                type="text"
                value={draft.address}
                onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm focus:border-[#233D33] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="cfg-clinic-phone" className="block text-xs font-semibold text-[#1E2422]">
                Telefone / WhatsApp da Receção
              </label>
              <input
                id="cfg-clinic-phone"
                type="text"
                value={draft.phone}
                onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm font-mono tabular-nums focus:border-[#233D33] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="cfg-clinic-email" className="block text-xs font-semibold text-[#1E2422]">
                Email Geral
              </label>
              <input
                id="cfg-clinic-email"
                type="email"
                value={draft.email}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm focus:border-[#233D33] focus:outline-none"
              />
            </div>

            {isAdmin && (
              <div className="md:col-span-2">
                <label htmlFor="cfg-clinic-wa-id" className="block text-xs font-semibold text-[#1E2422]">
                  ID do Número WhatsApp Business na Meta (Opcional — para encaminhamento multi-clínica)
                </label>
                <input
                  id="cfg-clinic-wa-id"
                  type="text"
                  value={draft.whatsappPhoneNumberId ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, whatsappPhoneNumberId: e.target.value.trim() || undefined })
                  }
                  placeholder="Ex.: 482910384712345 (Phone Number ID público da Meta)"
                  className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm font-mono tabular-nums focus:border-[#233D33] focus:outline-none"
                />
              </div>
            )}

            <div className="md:col-span-2">
              <label htmlFor="cfg-clinic-holiday" className="block text-xs font-semibold text-[#1E2422]">
                Nota sobre Domingos e Feriados
              </label>
              <input
                id="cfg-clinic-holiday"
                type="text"
                value={draft.holidayNote}
                onChange={(e) => setDraft({ ...draft, holidayNote: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm focus:border-[#233D33] focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="cfg-clinic-cancel" className="block text-xs font-semibold text-[#1E2422]">
                Política de Cancelamento e Reagendamento
              </label>
              <textarea
                id="cfg-clinic-cancel"
                rows={3}
                value={draft.cancellationPolicy}
                onChange={(e) => setDraft({ ...draft, cancellationPolicy: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm leading-relaxed focus:border-[#233D33] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="rounded-lg bg-[#233D33] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#1A2F27] cursor-pointer"
            >
              Guardar Dados Gerais
            </button>
          </div>
        </form>
      )}

      {/* Section 2: Schedule */}
      {activeSection === 'horarios' && (
        <div className="rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4">
          <div className="flex items-center justify-between gap-4 border-b border-[#E6E2DA] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[#1E2422]">
                Horário de Funcionamento por Dia da Semana
              </h3>
              <p className="text-xs text-[#5F6662]">
                O assistente valida automaticamente pedidos de marcação contra este horário.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleSave()}
              className="rounded-lg bg-[#233D33] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A2F27] cursor-pointer"
            >
              Guardar Horários
            </button>
          </div>

          <div className="divide-y divide-[#E6E2DA]">
            {draft.schedule.map((day, idx) => (
              <div
                key={day.dayKey}
                className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="w-40 text-sm font-medium text-[#1E2422]">{day.label}</div>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#5F6662] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={day.closed}
                    onChange={(e) => {
                      const next = [...draft.schedule];
                      next[idx] = { ...day, closed: e.target.checked };
                      setDraft({ ...draft, schedule: next });
                    }}
                    className="h-4 w-4 accent-[#233D33] cursor-pointer"
                  />
                  <span>Encerrado</span>
                </label>

                <div className="flex items-center gap-2">
                  <label htmlFor={`open-${day.dayKey}`} className="text-xs text-[#5F6662]">
                    Abertura
                  </label>
                  <input
                    id={`open-${day.dayKey}`}
                    type="time"
                    disabled={day.closed}
                    value={day.open}
                    onChange={(e) => {
                      const next = [...draft.schedule];
                      next[idx] = { ...day, open: e.target.value };
                      setDraft({ ...draft, schedule: next });
                    }}
                    className="rounded-lg border border-[#E6E2DA] px-2.5 py-1.5 font-mono text-xs tabular-nums disabled:bg-[#FAF8F5] disabled:text-[#8A918D]"
                  />
                  <span className="text-xs text-[#5F6662]">às</span>
                  <label htmlFor={`close-${day.dayKey}`} className="sr-only">
                    Fecho de {day.label}
                  </label>
                  <input
                    id={`close-${day.dayKey}`}
                    type="time"
                    disabled={day.closed}
                    value={day.close}
                    onChange={(e) => {
                      const next = [...draft.schedule];
                      next[idx] = { ...day, close: e.target.value };
                      setDraft({ ...draft, schedule: next });
                    }}
                    className="rounded-lg border border-[#E6E2DA] px-2.5 py-1.5 font-mono text-xs tabular-nums disabled:bg-[#FAF8F5] disabled:text-[#8A918D]"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Section 3: Services Catalog */}
      {activeSection === 'servicos' && (
        <div className="space-y-5">
          {/* Add New Service */}
          <div className="rounded-xl border border-[#E6E2DA] bg-white p-5 space-y-4">
            <h3 className="text-base font-semibold text-[#1E2422]">
              Adicionar Novo Tratamento ao Catálogo
            </h3>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="sm:col-span-2">
                <label htmlFor="new-svc-name" className="block text-xs font-medium text-[#1E2422]">
                  Nome do Tratamento *
                </label>
                <input
                  id="new-svc-name"
                  type="text"
                  value={newSvcName}
                  onChange={(e) => setNewSvcName(e.target.value)}
                  placeholder="Ex.: Mesoterapia Facial sem Agulhas"
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="new-svc-cat" className="block text-xs font-medium text-[#1E2422]">
                  Categoria
                </label>
                <select
                  id="new-svc-cat"
                  value={newSvcCat}
                  onChange={(e) => setNewSvcCat(e.target.value as ServiceCategory)}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                >
                  <option value="Rosto">Rosto</option>
                  <option value="Laser">Laser</option>
                  <option value="Corpo">Corpo</option>
                  <option value="Avaliação">Avaliação</option>
                  <option value="Outro">Outro</option>
                </select>
              </div>

              <div>
                <label htmlFor="new-svc-dur" className="block text-xs font-medium text-[#1E2422]">
                  Duração (min)
                </label>
                <input
                  id="new-svc-dur"
                  type="number"
                  min={10}
                  step={5}
                  value={newSvcDuration}
                  onChange={(e) => setNewSvcDuration(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm font-mono tabular-nums focus:border-[#233D33] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="new-svc-price" className="block text-xs font-medium text-[#1E2422]">
                  Preço (€)
                </label>
                <input
                  id="new-svc-price"
                  type="number"
                  min={0}
                  step={1}
                  value={newSvcPrice}
                  onChange={(e) => setNewSvcPrice(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm font-mono tabular-nums focus:border-[#233D33] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-4">
                <label htmlFor="new-svc-desc" className="block text-xs font-medium text-[#1E2422]">
                  Breve Descrição
                </label>
                <input
                  id="new-svc-desc"
                  type="text"
                  value={newSvcDesc}
                  onChange={(e) => setNewSvcDesc(e.target.value)}
                  placeholder="Benefícios principais e indicações do tratamento…"
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleAddService}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#233D33] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A2F27] cursor-pointer"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Adicionar</span>
                </button>
              </div>
            </div>

            {svcError && (
              <p role="alert" className="text-xs font-medium text-rose-700">
                {svcError}
              </p>
            )}
          </div>

          {/* Existing Services */}
          <div className="rounded-xl border border-[#E6E2DA] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between gap-4 border-b border-[#E6E2DA] pb-3">
              <h3 className="text-base font-semibold text-[#1E2422]">
                Serviços Ativos ({draft.services.length})
              </h3>
              <button
                type="button"
                onClick={() => handleSave()}
                className="rounded-lg bg-[#233D33] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A2F27] cursor-pointer"
              >
                Guardar Catálogo
              </button>
            </div>

            <div className="space-y-3">
              {draft.services.map((srv) => (
                <div
                  key={srv.id}
                  className="rounded-lg border border-[#E6E2DA] bg-[#FAF8F5]/60 p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-center">
                    <div className="sm:col-span-5">
                      <label className="sr-only">Nome do serviço</label>
                      <input
                        type="text"
                        value={srv.name}
                        onChange={(e) => handleUpdateService(srv.id, { name: e.target.value })}
                        className="w-full rounded-md border border-[#E6E2DA] bg-white px-2.5 py-1.5 text-sm font-medium text-[#1E2422]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <select
                        value={srv.category}
                        onChange={(e) =>
                          handleUpdateService(srv.id, {
                            category: e.target.value as ServiceCategory,
                          })
                        }
                        className="w-full rounded-md border border-[#E6E2DA] bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="Rosto">Rosto</option>
                        <option value="Laser">Laser</option>
                        <option value="Corpo">Corpo</option>
                        <option value="Avaliação">Avaliação</option>
                        <option value="Outro">Outro</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-1">
                      <input
                        type="number"
                        min={10}
                        value={srv.durationMinutes}
                        onChange={(e) =>
                          handleUpdateService(srv.id, {
                            durationMinutes: Math.max(10, Number(e.target.value) || 30),
                          })
                        }
                        className="w-full rounded-md border border-[#E6E2DA] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                      />
                      <span className="text-xs text-[#5F6662]">min</span>
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        value={srv.priceEur}
                        onChange={(e) =>
                          handleUpdateService(srv.id, {
                            priceEur: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full rounded-md border border-[#E6E2DA] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                      />
                      <span className="text-xs text-[#5F6662]">€</span>
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleRemoveService(srv.id)}
                        aria-label={`Remover serviço ${srv.name}`}
                        className="rounded-md border border-[#E6E2DA] bg-white p-1.5 text-[#5F6662] hover:border-rose-200 hover:bg-rose-50 hover:text-rose-800 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={srv.description}
                    onChange={(e) => handleUpdateService(srv.id, { description: e.target.value })}
                    className="w-full rounded-md border border-[#E6E2DA] bg-white px-2.5 py-1.5 text-xs text-[#5F6662]"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Section 4: FAQs & Escalation Rules */}
      {activeSection === 'faqs' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* FAQs */}
          <div className="rounded-xl border border-[#E6E2DA] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[#E6E2DA] pb-3">
              <h3 className="text-base font-semibold text-[#1E2422]">
                Perguntas Frequentes (FAQs)
              </h3>
              <button
                type="button"
                onClick={() => handleSave()}
                className="rounded-lg bg-[#233D33] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Guardar
              </button>
            </div>

            <div className="space-y-3">
              {draft.faqs.map((faq) => (
                <div
                  key={faq.id}
                  className="rounded-lg border border-[#E6E2DA] bg-[#FAF8F5]/60 p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <input
                      type="text"
                      value={faq.question}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          faqs: prev.faqs.map((f) =>
                            f.id === faq.id ? { ...f, question: e.target.value } : f
                          ),
                        }))
                      }
                      className="flex-1 rounded-md border border-[#E6E2DA] bg-white px-2.5 py-1 text-xs font-semibold text-[#1E2422]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          faqs: prev.faqs.filter((f) => f.id !== faq.id),
                        }))
                      }
                      aria-label={`Remover FAQ ${faq.question}`}
                      className="rounded-md p-1 text-[#5F6662] hover:text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={faq.answer}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        faqs: prev.faqs.map((f) =>
                          f.id === faq.id ? { ...f, answer: e.target.value } : f
                        ),
                      }))
                    }
                    className="w-full rounded-md border border-[#E6E2DA] bg-white px-2.5 py-1.5 text-xs text-[#5F6662]"
                  />
                </div>
              ))}
            </div>

            <div className="border-t border-[#E6E2DA] pt-3 space-y-2">
              <input
                type="text"
                value={newFaqQ}
                onChange={(e) => setNewFaqQ(e.target.value)}
                placeholder="Nova pergunta frequente…"
                className="w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-xs"
              />
              <textarea
                rows={2}
                value={newFaqA}
                onChange={(e) => setNewFaqA(e.target.value)}
                placeholder="Resposta oficial da clínica…"
                className="w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={handleAddFaq}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#233D33] px-3 py-1.5 text-xs font-medium text-[#233D33] hover:bg-[#FAF8F5] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Adicionar FAQ</span>
              </button>
            </div>
          </div>

          {/* Escalation Rules */}
          <div className="rounded-xl border border-[#E6E2DA] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[#E6E2DA] pb-3">
              <h3 className="text-base font-semibold text-[#1E2422]">
                Regras de Encaminhamento Humano
              </h3>
              <button
                type="button"
                onClick={() => handleSave()}
                className="rounded-lg bg-[#233D33] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Guardar
              </button>
            </div>

            <ul className="space-y-2">
              {draft.escalationRules.map((rule, idx) => (
                <li
                  key={`${idx}-${rule.slice(0, 12)}`}
                  className="flex items-start justify-between gap-2 rounded-lg border border-[#E6E2DA] bg-[#FAF8F5]/60 px-3 py-2.5 text-xs text-[#1E2422]"
                >
                  <span>{rule}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        escalationRules: prev.escalationRules.filter((_, i) => i !== idx),
                      }))
                    }
                    aria-label="Remover regra de encaminhamento"
                    className="text-[#5F6662] hover:text-rose-700 cursor-pointer shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>

            <div className="border-t border-[#E6E2DA] pt-3 flex items-center gap-2">
              <input
                type="text"
                value={newRule}
                onChange={(e) => setNewRule(e.target.value)}
                placeholder="Nova regra de encaminhamento para especialista…"
                className="flex-1 rounded-lg border border-[#E6E2DA] px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={handleAddRule}
                className="inline-flex items-center gap-1 rounded-lg border border-[#233D33] px-3 py-2 text-xs font-medium text-[#233D33] hover:bg-[#FAF8F5] cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Adicionar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Section 5: Calendar sync */}
      {activeSection === 'agenda' && (
        <form
          onSubmit={handleSaveCalendarSync}
          className="rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-6"
        >
          <div className="flex items-start gap-3 border-b border-[#E6E2DA] pb-4">
            <CalendarSync className="mt-0.5 h-5 w-5 text-[#233D33] shrink-0" aria-hidden="true" />
            <div>
              <h3 className="text-base font-semibold text-[#1E2422]">Sincronização de Agenda</h3>
              <p className="text-xs text-[#5F6662]">
                O assistente consulta a agenda atual da clínica antes de sugerir horários e grava
                automaticamente as marcações confirmadas.
              </p>
            </div>
          </div>

          {calendarError && (
            <div
              role="alert"
              className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900"
            >
              {calendarError}
            </div>
          )}

          <div>
            <label htmlFor="cfg-ics-url" className="block text-xs font-semibold text-[#1E2422]">
              Link .ics da Agenda Atual (Leitura de ocupação)
            </label>
            <input
              id="cfg-ics-url"
              type="url"
              inputMode="url"
              value={draft.externalIcsUrl ?? ''}
              onChange={(e) => setDraft({ ...draft, externalIcsUrl: e.target.value })}
              placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
              className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm font-mono focus:border-[#233D33] focus:outline-none"
            />
            <p className="mt-1.5 text-xs text-[#5F6662]">
              Google Agenda: Definições da agenda → «Endereço secreto no formato iCal». Apple
              Calendar / Outlook: link de partilha pública (webcal:// também é aceite). Os horários
              ocupados neste link nunca são sugeridos nem marcados pela IA.
            </p>
          </div>

          <div>
            <label htmlFor="cfg-google-calendar-id" className="block text-xs font-semibold text-[#1E2422]">
              Google Calendar ID / E-mail (Escrita automática)
            </label>
            <input
              id="cfg-google-calendar-id"
              type="text"
              value={draft.googleCalendarId ?? ''}
              onChange={(e) => setDraft({ ...draft, googleCalendarId: e.target.value })}
              placeholder="clinica@gmail.com ou …@group.calendar.google.com"
              className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2.5 text-sm font-mono focus:border-[#233D33] focus:outline-none"
            />
            {calendarSync?.serviceAccountEmail ? (
              <p className="mt-1.5 text-xs text-[#5F6662]">
                Na Google Agenda, abra Definições da agenda → «Partilhar com pessoas específicas» e
                adicione{' '}
                <span className="font-mono font-semibold text-[#1E2422] break-all">
                  {calendarSync.serviceAccountEmail}
                </span>{' '}
                com a permissão «Fazer alterações a eventos». As marcações confirmadas passam a
                aparecer como «[BeautyFlow] Serviço — Cliente».
              </p>
            ) : (
              <p className="mt-1.5 text-xs text-amber-800">
                A escrita automática ainda não está ativa no servidor (falta a variável
                GOOGLE_SERVICE_ACCOUNT_JSON). Pode guardar o ID agora; as marcações começam a ser
                gravadas quando a Service Account estiver configurada.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="cfg-feed-url" className="block text-xs font-semibold text-[#1E2422]">
              Link .ics do BeautyFlow (Subscrever no Apple Calendar / Outlook)
            </label>
            <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
              <input
                id="cfg-feed-url"
                ref={feedInputRef}
                type="text"
                readOnly
                value={calendarFeedUrl || 'O link fica disponível depois de a clínica ser guardada.'}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] px-3.5 py-2.5 text-xs font-mono text-[#5F6662] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleCopyFeedUrl()}
                disabled={!calendarFeedUrl}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#233D33] px-3.5 py-2.5 text-xs font-semibold text-[#233D33] hover:bg-[#FAF8F5] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {feedCopied ? (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{feedCopied ? 'Link copiado' : 'Copiar Link .ics do BeautyFlow'}</span>
              </button>
            </div>
            <p className="mt-1.5 text-xs text-[#5F6662]">
              Contém todas as marcações confirmadas, com nome e telemóvel dos clientes. Partilhe-o
              apenas com a equipa da clínica.
            </p>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="rounded-lg bg-[#233D33] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#1A2F27] cursor-pointer"
            >
              Guardar Sincronização
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
