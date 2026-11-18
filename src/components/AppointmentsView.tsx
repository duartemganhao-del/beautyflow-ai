import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Plus,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  Appointment,
  AppointmentStatus,
  ClinicProfile,
} from '../types';
import { validateBookingRequest } from '../utils/scheduling';

interface AppointmentsViewProps {
  clinic: ClinicProfile;
  appointments: Appointment[];
  onUpdateStatus: (id: string, status: AppointmentStatus) => void;
  onDeleteAppointment: (id: string) => void;
  onCreateAppointment: (apt: Appointment) => void;
}

const STATUS_BADGE_MAP: Record<
  AppointmentStatus,
  { bg: string; text: string; border: string; icon: React.ReactNode }
> = {
  Pendente: {
    bg: 'bg-amber-50',
    text: 'text-amber-900',
    border: 'border-amber-200',
    icon: <Clock className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />,
  },
  Confirmado: {
    bg: 'bg-emerald-50',
    text: 'text-emerald-900',
    border: 'border-emerald-200',
    icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />,
  },
  Concluído: {
    bg: 'bg-slate-100',
    text: 'text-slate-800',
    border: 'border-slate-200',
    icon: <Check className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />,
  },
  Cancelado: {
    bg: 'bg-rose-50',
    text: 'text-rose-900',
    border: 'border-rose-200',
    icon: <XCircle className="h-3.5 w-3.5 text-rose-700" aria-hidden="true" />,
  },
};

export const AppointmentsView: React.FC<AppointmentsViewProps> = ({
  clinic,
  appointments,
  onUpdateStatus,
  onDeleteAppointment,
  onCreateAppointment,
}) => {
  const [statusFilter, setStatusFilter] = useState<'Todas' | AppointmentStatus>('Todas');
  const [searchQuery, setSearchQuery] = useState('');
  const [showManualModal, setShowManualModal] = useState(false);

  // Manual modal fields
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [serviceId, setServiceId] = useState(clinic.services[0]?.id ?? '');
  const [date, setDate] = useState('2026-11-20');
  const [time, setTime] = useState('14:30');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const counts = useMemo(() => {
    return {
      total: appointments.length,
      pendentes: appointments.filter((a) => a.status === 'Pendente').length,
      confirmados: appointments.filter((a) => a.status === 'Confirmado').length,
      concluidos: appointments.filter((a) => a.status === 'Concluído').length,
      cancelados: appointments.filter((a) => a.status === 'Cancelado').length,
    };
  }, [appointments]);

  const filteredAppointments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...appointments]
      .filter((a) => (statusFilter === 'Todas' ? true : a.status === statusFilter))
      .filter((a) => {
        if (!q) return true;
        return (
          a.clientName.toLowerCase().includes(q) ||
          a.serviceName.toLowerCase().includes(q) ||
          a.clientPhone.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  }, [appointments, statusFilter, searchQuery]);

  const openModal = () => {
    setClientName('');
    setClientPhone('');
    setServiceId(clinic.services[0]?.id ?? '');
    setDate('2026-11-20');
    setTime('14:30');
    setNotes('');
    setFormError(null);
    setShowManualModal(true);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const selectedService = clinic.services.find((s) => s.id === serviceId);
    if (!selectedService) {
      setFormError('Selecione um serviço válido do catálogo.');
      return;
    }

    const validation = validateBookingRequest(clinic, appointments, {
      serviceName: selectedService.name,
      date,
      time,
      clientName,
      clientPhone,
    });

    if (!validation.valid) {
      setFormError(validation.error || 'Dados de marcação inválidos.');
      return;
    }

    const created: Appointment = {
      id: `apt-${Date.now().toString(36)}`,
      clientName: clientName.trim(),
      clientPhone: (() => {
        const digits = clientPhone.replace(/\D/g, '');
        return /^9\d{8}$/.test(digits) ? `351${digits}` : digits;
      })(),
      serviceId: selectedService.id,
      serviceName: selectedService.name,
      durationMinutes: selectedService.durationMinutes,
      priceEur: selectedService.priceEur,
      date,
      time,
      origin: 'Manual',
      status: 'Confirmado',
      notes: notes.trim() || undefined,
      createdAt: new Date().toISOString(),
    };

    onCreateAppointment(created);
    setShowManualModal(false);
  };

  const filterTabs: Array<'Todas' | AppointmentStatus> = [
    'Todas',
    'Pendente',
    'Confirmado',
    'Concluído',
    'Cancelado',
  ];

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-[#1E2422]">
            Gestão de Marcações
          </h2>
          <p className="mt-1 text-sm text-[#5F6662]">
            Valide pedidos recolhidos pelo assistente virtual e organize a agenda da clínica.
          </p>
        </div>

        <button
          type="button"
          onClick={openModal}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#233D33] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#1A2F27] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Nova Marcação Manual</span>
        </button>
      </div>

      {/* 5 Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E6E2DA] bg-white p-4">
          <p className="text-xs font-medium text-[#5F6662]">Total de Pedidos</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#1E2422] tabular-nums">
            {counts.total}
          </p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
          <p className="text-xs font-medium text-amber-900">Pendentes</p>
          <p className="mt-1.5 text-2xl font-semibold text-amber-950 tabular-nums">
            {counts.pendentes}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
          <p className="text-xs font-medium text-emerald-900">Confirmados</p>
          <p className="mt-1.5 text-2xl font-semibold text-emerald-950 tabular-nums">
            {counts.confirmados}
          </p>
        </div>
        <div className="rounded-xl border border-[#E6E2DA] bg-white p-4">
          <p className="text-xs font-medium text-[#5F6662]">Concluídos</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#1E2422] tabular-nums">
            {counts.concluidos}
          </p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4 col-span-2 sm:col-span-1">
          <p className="text-xs font-medium text-rose-900">Cancelados</p>
          <p className="mt-1.5 text-2xl font-semibold text-rose-950 tabular-nums">
            {counts.cancelados}
          </p>
        </div>
      </div>

      {/* Search & Status Filters */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#E6E2DA] bg-white p-4 md:flex-row md:items-center md:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5F6662]"
            aria-hidden="true"
          />
          <label htmlFor="appointments-search" className="sr-only">
            Pesquisar marcações por cliente ou serviço
          </label>
          <input
            id="appointments-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Pesquisar por cliente, telemóvel ou serviço…"
            className="w-full rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] py-2 pl-9 pr-3 text-sm text-[#1E2422] placeholder:text-[#8A918D] focus:border-[#233D33] focus:bg-white focus:outline-none"
          />
        </div>

        <div
          role="tablist"
          aria-label="Filtrar por estado da marcação"
          className="flex flex-wrap items-center gap-1 rounded-lg bg-[#FAF8F5] p-1 border border-[#E6E2DA]"
        >
          {filterTabs.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab}
              onClick={() => setStatusFilter(tab)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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

      {/* Appointments Table / Empty State */}
      {filteredAppointments.length === 0 ? (
        <div className="rounded-xl border border-[#E6E2DA] bg-white p-10 text-center space-y-3">
          <Calendar className="mx-auto h-8 w-8 text-[#B89352]" aria-hidden="true" />
          <h3 className="text-base font-semibold text-[#1E2422]">
            Nenhuma marcação encontrada
          </h3>
          <p className="mx-auto max-w-md text-sm text-[#5F6662]">
            Não existem marcações correspondentes aos filtros atuais. Experimente limpar a pesquisa
            ou registar uma nova marcação manual.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => {
                setStatusFilter('Todas');
                setSearchQuery('');
              }}
              className="rounded-lg border border-[#E6E2DA] px-4 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] cursor-pointer"
            >
              Limpar Filtros
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-[#E6E2DA] bg-white">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#E6E2DA] bg-[#FAF8F5] text-xs font-semibold text-[#5F6662]">
                  <th className="px-4 py-3.5">Data e Hora</th>
                  <th className="px-4 py-3.5">Cliente &amp; Telemóvel</th>
                  <th className="px-4 py-3.5">Serviço</th>
                  <th className="px-4 py-3.5">Origem</th>
                  <th className="px-4 py-3.5">Estado</th>
                  <th className="px-4 py-3.5 text-right">Ações de Colaborador</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E2DA]">
                {filteredAppointments.map((apt) => {
                  const badge = STATUS_BADGE_MAP[apt.status];
                  return (
                    <tr
                      key={apt.id}
                      data-testid={`appointment-row-${apt.id}`}
                      className="hover:bg-[#FAF8F5]/70 transition-colors"
                    >
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="font-mono text-sm font-medium text-[#1E2422] tabular-nums">
                          {apt.date}
                        </div>
                        <div className="font-mono text-xs text-[#5F6662] tabular-nums">
                          {apt.time} · {apt.durationMinutes} min
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <div className="font-medium text-[#1E2422]">{apt.clientName}</div>
                        <div className="font-mono text-xs text-[#5F6662] tabular-nums">
                          {apt.clientPhone}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top max-w-xs">
                        <div className="font-medium text-[#1E2422]">{apt.serviceName}</div>
                        <div className="text-xs text-[#5F6662] tabular-nums">
                          {apt.priceEur === 0 ? 'Gratuita (0 €)' : `${apt.priceEur} €`}
                          {apt.notes ? ` · ${apt.notes}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap text-xs text-[#5F6662]">
                        {apt.origin}
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${badge.bg} ${badge.text} ${badge.border}`}
                        >
                          {badge.icon}
                          <span>{apt.status}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {apt.status === 'Pendente' && (
                            <button
                              type="button"
                              onClick={() => onUpdateStatus(apt.id, 'Confirmado')}
                              aria-label={`Confirmar marcação de ${apt.clientName}`}
                              className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                            >
                              Confirmar
                            </button>
                          )}
                          {(apt.status === 'Confirmado' || apt.status === 'Pendente') && (
                            <button
                              type="button"
                              onClick={() => onUpdateStatus(apt.id, 'Concluído')}
                              aria-label={`Concluir marcação de ${apt.clientName}`}
                              className="rounded-md border border-[#E6E2DA] bg-white px-2.5 py-1 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] cursor-pointer"
                            >
                              Concluir
                            </button>
                          )}
                          {apt.status !== 'Cancelado' && apt.status !== 'Concluído' && (
                            <button
                              type="button"
                              onClick={() => onUpdateStatus(apt.id, 'Cancelado')}
                              aria-label={`Cancelar marcação de ${apt.clientName}`}
                              className="rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-50 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteAppointment(apt.id)}
                            aria-label={`Eliminar marcação de ${apt.clientName}`}
                            className="rounded-md border border-[#E6E2DA] p-1.5 text-[#5F6662] hover:border-rose-200 hover:bg-rose-50 hover:text-rose-800 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredAppointments.map((apt) => {
              const badge = STATUS_BADGE_MAP[apt.status];
              return (
                <div
                  key={apt.id}
                  className="rounded-xl border border-[#E6E2DA] bg-white p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium text-[#1E2422]">{apt.clientName}</p>
                      <p className="font-mono text-xs text-[#5F6662] tabular-nums">
                        {apt.clientPhone}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${badge.bg} ${badge.text} ${badge.border}`}
                    >
                      {badge.icon}
                      <span>{apt.status}</span>
                    </span>
                  </div>

                  <div className="text-xs text-[#5F6662] space-y-1">
                    <p className="font-medium text-[#1E2422]">{apt.serviceName}</p>
                    <p className="font-mono tabular-nums">
                      {apt.date} · {apt.time} · {apt.durationMinutes} min ·{' '}
                      {apt.priceEur === 0 ? 'Gratuita' : `${apt.priceEur} €`}
                    </p>
                    <p>Origem: {apt.origin}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E6E2DA]">
                    {apt.status === 'Pendente' && (
                      <button
                        type="button"
                        onClick={() => onUpdateStatus(apt.id, 'Confirmado')}
                        className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 cursor-pointer"
                      >
                        Confirmar
                      </button>
                    )}
                    {(apt.status === 'Confirmado' || apt.status === 'Pendente') && (
                      <button
                        type="button"
                        onClick={() => onUpdateStatus(apt.id, 'Concluído')}
                        className="rounded-md border border-[#E6E2DA] bg-white px-3 py-1.5 text-xs font-medium text-[#1E2422] cursor-pointer"
                      >
                        Concluir
                      </button>
                    )}
                    {apt.status !== 'Cancelado' && apt.status !== 'Concluído' && (
                      <button
                        type="button"
                        onClick={() => onUpdateStatus(apt.id, 'Cancelado')}
                        className="rounded-md border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-800 cursor-pointer"
                      >
                        Cancelar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteAppointment(apt.id)}
                      aria-label={`Eliminar marcação de ${apt.clientName}`}
                      className="ml-auto rounded-md border border-[#E6E2DA] px-2.5 py-1.5 text-xs text-[#5F6662] hover:text-rose-800 cursor-pointer"
                    >
                      Eliminar
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Manual Appointment Modal */}
      {showManualModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-apt-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="manual-apt-title" className="text-lg font-semibold text-[#1E2422]">
                  Nova Marcação Manual
                </h3>
                <p className="mt-0.5 text-xs text-[#5F6662]">
                  Valida automaticamente o horário de funcionamento e possíveis sobreposições.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                aria-label="Fechar janela"
                className="rounded-md p-1 text-[#5F6662] hover:text-[#1E2422] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleManualSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="manual-client-name" className="block text-xs font-medium text-[#1E2422]">
                    Nome do Cliente *
                  </label>
                  <input
                    id="manual-client-name"
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Ex.: Patrícia Ferreira"
                    className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="manual-client-phone" className="block text-xs font-medium text-[#1E2422]">
                    Telemóvel *
                  </label>
                  <input
                    id="manual-client-phone"
                    type="tel"
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder="Ex.: +351 912 345 678"
                    className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="manual-service" className="block text-xs font-medium text-[#1E2422]">
                  Serviço *
                </label>
                <select
                  id="manual-service"
                  value={serviceId}
                  onChange={(e) => setServiceId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] bg-white px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                >
                  {clinic.services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.durationMinutes} min · {s.priceEur === 0 ? 'Gratuita' : `${s.priceEur} €`})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="manual-date" className="block text-xs font-medium text-[#1E2422]">
                    Data *
                  </label>
                  <input
                    id="manual-date"
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="manual-time" className="block text-xs font-medium text-[#1E2422]">
                    Hora *
                  </label>
                  <input
                    id="manual-time"
                    type="time"
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="manual-notes" className="block text-xs font-medium text-[#1E2422]">
                  Notas Internas (Opcional)
                </label>
                <input
                  id="manual-notes"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ex.: Pedido por chamada telefónica"
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm focus:border-[#233D33] focus:outline-none"
                />
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                >
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowManualModal(false)}
                  className="rounded-lg border border-[#E6E2DA] px-4 py-2 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#233D33] px-4 py-2 text-xs font-medium text-white hover:bg-[#1A2F27] cursor-pointer"
                >
                  Registar Marcação
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
