import React, { useEffect, useState } from 'react';
import {
  Bell,
  Building2,
  CalendarCheck,
  CheckCheck,
  LogOut,
  Menu,
  MessageSquareText,
  Plus,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserCircle2,
  Users,
  X,
} from 'lucide-react';
import { AppointmentsView } from './components/AppointmentsView';
import { AuthScreen } from './components/AuthScreen';
import { ClinicConfigView } from './components/ClinicConfigView';
import { ClinicWhatsAppView } from './components/ClinicWhatsAppView';
import { LeadsView } from './components/LeadsView';
import { SimulatorView } from './components/SimulatorView';
import { WhatsAppArchitectureView } from './components/WhatsAppArchitectureView';
import {
  createAdditionalClinicApi,
  fetchBootstrap,
  logoutAccount,
  markAlertsReadServer,
  persistAppointmentsServer,
  persistChecklistServer,
  persistClinicServer,
  persistLeadsServer,
  switchClinicApi,
  updateBookingStatusServer,
  updateClinicWhatsAppNumberApi,
} from './services/geminiService';
import type {
  Appointment,
  AppointmentStatus,
  AuthUserPublic,
  BootstrapResponse,
  CalendarSyncStatus,
  ClinicProfile,
  ClinicSummary,
  Lead,
  LeadStatus,
  StaffAlert,
  TabId,
  WhatsAppChecklistItem,
} from './types';
import { DEFAULT_WEEKLY_SCHEDULE } from './types';

interface NavItemConfig {
  id: TabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ADMIN_NAV_ITEMS: NavItemConfig[] = [
  { id: 'simulador', label: 'Simulador de Atendimento', icon: MessageSquareText },
  { id: 'marcacoes', label: 'Gestão de Marcações', icon: CalendarCheck },
  { id: 'leads', label: 'Recuperação de Leads', icon: Users },
  { id: 'configuracao', label: 'Configurar Clínica', icon: Building2 },
  { id: 'whatsapp', label: 'Integração WhatsApp & RGPD', icon: ShieldCheck },
];

const CLINIC_NAV_ITEMS: NavItemConfig[] = [
  { id: 'marcacoes', label: 'Marcações', icon: CalendarCheck },
  { id: 'leads', label: 'Recuperação de Leads', icon: Users },
  { id: 'configuracao', label: 'A Minha Clínica', icon: Building2 },
  { id: 'whatsapp_cliente', label: 'Ligação WhatsApp', icon: Smartphone },
];

export default function App() {
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>('marcacoes');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [user, setUser] = useState<AuthUserPublic | null>(null);
  const [activeClinicId, setActiveClinicId] = useState<string>('');
  const [clinics, setClinics] = useState<ClinicSummary[]>([]);

  const [clinic, setClinic] = useState<ClinicProfile>({
    name: '',
    address: '',
    phone: '',
    email: '',
    schedule: [],
    services: [],
    faqs: [],
    cancellationPolicy: '',
    escalationRules: [],
    holidayNote: '',
  });
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [checklist, setChecklist] = useState<WhatsAppChecklistItem[]>([]);
  const [alerts, setAlerts] = useState<StaffAlert[]>([]);

  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [calendarSync, setCalendarSync] = useState<CalendarSyncStatus>({
    googleWriteConfigured: false,
  });
  const [showAlertsDrawer, setShowAlertsDrawer] = useState(false);
  const [showNewClinicModal, setShowNewClinicModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [statusNotification, setStatusNotification] = useState<{
    text: string;
    tone: 'success' | 'warning';
  } | null>(null);

  // New clinic modal form (Admin only)
  const [newClinicName, setNewClinicName] = useState('');
  const [newClinicPhone, setNewClinicPhone] = useState('+351 210 ');
  const [newClinicAddress, setNewClinicAddress] = useState('');
  const [newClinicEmail, setNewClinicEmail] = useState('');
  const [newClinicError, setNewClinicError] = useState<string | null>(null);

  const applyBootstrap = (data: BootstrapResponse, resetTabForRole = false) => {
    setUser(data.user);
    setActiveClinicId(data.activeClinicId);
    setClinics(Array.isArray(data?.clinics) ? data.clinics : []);
    if (data.user) {
      setClinic({
        ...(data.clinic ?? {
          name: '',
          address: '',
          phone: '',
          email: '',
          schedule: [],
          services: [],
          faqs: [],
          cancellationPolicy: '',
          escalationRules: [],
          holidayNote: '',
        }),
        schedule:
          Array.isArray(data?.clinic?.schedule) && data.clinic.schedule.length === 7
            ? data.clinic.schedule
            : DEFAULT_WEEKLY_SCHEDULE.map((day) => ({ ...day })),
      });
      setAppointments(Array.isArray(data.appointments) ? data.appointments : []);
      setLeads(Array.isArray(data.leads) ? data.leads : []);
      setChecklist(Array.isArray(data.checklist) ? data.checklist : []);
      setAlerts(Array.isArray(data.alerts) ? data.alerts : []);

      const allowedIds = (
        data.user.role === 'admin' ? ADMIN_NAV_ITEMS : CLINIC_NAV_ITEMS
      ).map((item) => item.id);

      setActiveTab((prev) => {
        if (resetTabForRole || !allowedIds.includes(prev)) {
          return data.user?.role === 'admin' ? 'simulador' : 'marcacoes';
        }
        return prev;
      });
    }
    setGeminiConfigured(Boolean(data.geminiConfigured));
    setCalendarSync(data.calendarSync ?? { googleWriteConfigured: false });
  };

  useEffect(() => {
    let mounted = true;
    void fetchBootstrap().then((data) => {
      if (!mounted) return;
      if (data) {
        applyBootstrap(data, true);
      }
      setIsBootstrapping(false);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleSaveClinic = (updated: ClinicProfile) => {
    setClinic(updated);
    setClinics((prev) =>
      prev.map((c) =>
        c.id === activeClinicId
          ? {
              ...c,
              name: updated.name,
              phone: updated.phone,
              whatsappPhoneNumberId: updated.whatsappPhoneNumberId,
              whatsappActive: updated.whatsappActive,
            }
          : c
      )
    );
    void persistClinicServer(updated);
  };

  const handleUpdateClinicWhatsAppNumber = async (
    whatsappNumber: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await updateClinicWhatsAppNumberApi(whatsappNumber);
    if (res.error) {
      return { ok: false, error: res.error };
    }
    if (res.clinic) {
      setClinic(res.clinic);
    }
    if (res.clinics) {
      setClinics(res.clinics);
    }
    return { ok: true };
  };

  const handleAppointmentCreated = (apt: Appointment) => {
    const digits = apt.clientPhone.replace(/\D/g, '');
    const normalized = {
      ...apt,
      clientPhone: /^9\d{8}$/.test(digits) ? `351${digits}` : digits,
    };
    setAppointments((prev) => {
      const exists = prev.some((a) => a.id === normalized.id);
      const next = exists ? prev : [normalized, ...prev];
      if (normalized.origin === 'Manual') {
        void persistAppointmentsServer(next);
      }
      return next;
    });
  };

  const handleAlertCreated = (alert: StaffAlert) => {
    setAlerts((prev) => [alert, ...prev]);
  };

  const handleUpdateAppointmentStatus = async (id: string, status: AppointmentStatus) => {
    const result = await updateBookingStatusServer(id, status);
    if (result.error) {
      setStatusNotification({ text: result.error, tone: 'warning' });
      return;
    }
    if (result.appointment) {
      setAppointments((prev) =>
        prev.map((appointment) =>
          appointment.id === id ? result.appointment! : appointment
        )
      );
    }
    const whatsappText = result.whatsapp?.sent
      ? result.whatsapp.message ||
        (status === 'Confirmado'
          ? 'Marcação confirmada e mensagem enviada por WhatsApp'
          : 'Marcação cancelada e mensagem enviada por WhatsApp')
      : result.whatsapp?.warning || 'Estado atualizado.';
    const calendarError =
      result.calendar?.status === 'error'
        ? ` Google Agenda: ${result.calendar.message}`
        : '';
    setStatusNotification({
      text: `${whatsappText}${calendarError}`,
      tone: result.whatsapp?.sent && !calendarError ? 'success' : 'warning',
    });
  };

  const handleDeleteAppointment = (id: string) => {
    setAppointments((prev) => {
      const next = prev.filter((a) => a.id !== id);
      void persistAppointmentsServer(next);
      return next;
    });
  };

  const handleAddLead = (leadDraft: Omit<Lead, 'id'>) => {
    const newLead: Lead = {
      ...leadDraft,
      id: `lead-${Date.now().toString(36)}`,
    };
    setLeads((prev) => {
      const next = [newLead, ...prev];
      void persistLeadsServer(next);
      return next;
    });
  };

  const handleToggleLeadOptOut = (id: string, optOut: boolean) => {
    setLeads((prev) => {
      const next = prev.map((l) => {
        if (l.id !== id) return l;
        return {
          ...l,
          rgpdOptOut: optOut,
          status: optOut
            ? ('Não Contactar (RGPD)' as LeadStatus)
            : l.status === 'Não Contactar (RGPD)'
              ? ('Aguarda Seguimento' as LeadStatus)
              : l.status,
        };
      });
      void persistLeadsServer(next);
      return next;
    });
  };

  const handleUpdateLeadStatus = (id: string, status: LeadStatus) => {
    setLeads((prev) => {
      const next = prev.map((l) => (l.id === id ? { ...l, status } : l));
      void persistLeadsServer(next);
      return next;
    });
  };

  const handleApproveLeadFollowup = (id: string, approvedMessage: string) => {
    const now = new Date();
    const formattedTimestamp = `${now.toISOString().slice(0, 10)} ${String(
      now.getHours()
    ).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    setLeads((prev) => {
      const next = prev.map((l) => {
        if (l.id !== id || l.rgpdOptOut) return l;
        return {
          ...l,
          status: 'Contactado' as LeadStatus,
          lastContactDate: now.toISOString().slice(0, 10),
          lastApprovedFollowup: {
            message: approvedMessage,
            approvedAt: formattedTimestamp,
            approvedBy: user?.name || 'Colaborador (Receção)',
          },
        };
      });
      void persistLeadsServer(next);
      return next;
    });
  };

  const handleToggleChecklistItem = (id: string) => {
    setChecklist((prev) => {
      const next = prev.map((item) =>
        item.id === id ? { ...item, completed: !item.completed } : item
      );
      void persistChecklistServer(next);
      return next;
    });
  };

  const handleSwitchClinic = async (targetId: string) => {
    const res = await switchClinicApi(targetId);
    if (res) {
      applyBootstrap(res, false);
    }
  };

  const handleCreateClinicSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClinicName.trim()) {
      setNewClinicError('Indique o nome da nova clínica cliente.');
      return;
    }
    setNewClinicError(null);
    const res = await createAdditionalClinicApi({
      clinicName: newClinicName.trim(),
      phone: newClinicPhone.trim(),
      address: newClinicAddress.trim(),
      email: newClinicEmail.trim(),
    });
    if (res.error) {
      setNewClinicError(res.error);
      return;
    }
    if (res.data) {
      applyBootstrap(res.data, false);
      setShowNewClinicModal(false);
      setActiveTab('configuracao');
    }
  };

  const handleMarkAlertsRead = async (alertId?: string) => {
    const updated = await markAlertsReadServer(alertId);
    if (updated.length > 0) {
      setAlerts(updated);
    } else {
      setAlerts((prev) =>
        prev.map((a) => (!alertId || a.id === alertId ? { ...a, read: true } : a))
      );
    }
  };

  const handleLogout = async () => {
    await logoutAccount();
    setShowAccountModal(false);
    setShowAlertsDrawer(false);
    setUser(null);
    setAppointments([]);
    setLeads([]);
    setAlerts([]);
    setClinics([]);
  };

  if (isBootstrapping) {
    return (
      <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center p-4">
        <div className="flex items-center gap-3 text-[#1E2422]">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#233D33] text-[#B89352]">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <span className="font-editorial text-2xl font-semibold">BeautyFlow</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={(data) => applyBootstrap(data, true)} />;
  }

  const isAdmin = user.role === 'admin';
  const navItems = isAdmin ? ADMIN_NAV_ITEMS : CLINIC_NAV_ITEMS;
  const pendingAppointmentsCount = appointments.filter((a) => a.status === 'Pendente').length;
  const unreadAlertsCount = alerts.filter((a) => !a.read).length;

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#1E2422] flex">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Navegação principal"
        className="hidden lg:flex lg:w-72 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#E6E2DA] bg-white"
      >
        <div className="flex h-16 items-center gap-3 border-b border-[#E6E2DA] px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#233D33] text-[#B89352]">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </div>
          <span className="font-editorial text-xl font-semibold tracking-tight text-[#1E2422] whitespace-nowrap">
            BeautyFlow
          </span>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-[13.5px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#233D33] text-white'
                    : 'text-[#5F6662] hover:bg-[#FAF8F5] hover:text-[#1E2422]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">{item.label}</span>
                </span>
                {item.id === 'marcacoes' && pendingAppointmentsCount > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      isActive ? 'text-[#B89352]' : 'text-amber-800'
                    }`}
                  >
                    {pendingAppointmentsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Footer: Admin Multi-Clinic Switcher vs Clean Clinic Info */}
        <div className="border-t border-[#E6E2DA] p-4 space-y-2.5">
          {isAdmin ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="sidebar-clinic-switcher"
                  className="text-[11px] font-semibold text-[#5F6662]"
                >
                  Clínica Ativa
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setNewClinicName('');
                    setNewClinicPhone('+351 210 ');
                    setNewClinicAddress('');
                    setNewClinicEmail('');
                    setNewClinicError(null);
                    setShowNewClinicModal(true);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#233D33] hover:underline cursor-pointer"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>Nova Clínica</span>
                </button>
              </div>
              <select
                id="sidebar-clinic-switcher"
                value={activeClinicId}
                onChange={(e) => void handleSwitchClinic(e.target.value)}
                className="w-full rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] px-2.5 py-2 text-xs font-medium text-[#1E2422] focus:border-[#233D33] focus:outline-none"
              >
                {clinics.length === 0 ? (
                  <option value="">Nenhuma clínica registada ainda</option>
                ) : (
                  clinics.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                )}
              </select>
              <p className="text-[11px] text-[#5F6662] truncate">
                Admin · {user.email}
              </p>
            </>
          ) : (
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-[#1E2422] truncate">
                {clinic.name}
              </p>
              <p className="text-[11px] text-[#5F6662] truncate">{user.email}</p>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            aria-label="Menu móvel"
            className="fixed inset-y-0 left-0 z-50 w-72 bg-white border-r border-[#E6E2DA] flex flex-col"
          >
            <div className="flex h-16 items-center justify-between border-b border-[#E6E2DA] px-5">
              <span className="font-editorial text-xl font-semibold text-[#1E2422]">
                BeautyFlow
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Fechar menu"
                className="rounded-md p-1.5 text-[#5F6662] hover:text-[#1E2422]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-[#233D33] text-white'
                        : 'text-[#5F6662] hover:bg-[#FAF8F5] hover:text-[#1E2422]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'marcacoes' && pendingAppointmentsCount > 0 && (
                      <span className="font-mono text-xs tabular-nums">
                        {pendingAppointmentsCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-72">
        {/* Top Header */}
        <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-4 border-b border-[#E6E2DA] bg-white/95 backdrop-blur-sm px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir navegação"
              className="rounded-lg border border-[#E6E2DA] p-2 text-[#1E2422] lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            <h1 className="truncate text-base sm:text-lg font-semibold text-[#1E2422] font-sans">
              {clinic.name}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {isAdmin && (
              <span
                data-testid="ai-engine-badge"
                className={`hidden md:inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                  geminiConfigured
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-[#B89352]/40 bg-[#FAF8F5] text-[#1E2422]'
                }`}
              >
                <Sparkles
                  className={`h-3.5 w-3.5 ${
                    geminiConfigured ? 'text-emerald-700' : 'text-[#B89352]'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {geminiConfigured ? 'Gemini IA Ativo' : 'Modo Demonstração Local'}
                </span>
              </span>
            )}

            {/* Real Staff Alerts Button */}
            <button
              type="button"
              onClick={() => setShowAlertsDrawer(true)}
              aria-label={`Alertas da receção (${unreadAlertsCount} por ler)`}
              className="relative inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bell className="h-3.5 w-3.5 text-[#233D33]" aria-hidden="true" />
              <span className="hidden sm:inline">Alertas</span>
              {unreadAlertsCount > 0 && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-900 tabular-nums">
                  {unreadAlertsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowAccountModal(true)}
              aria-label="Gerir conta e sessão"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1E2422] hover:bg-[#FAF8F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCircle2 className="h-4 w-4 text-[#233D33]" aria-hidden="true" />
              <span className="hidden sm:inline">Conta</span>
            </button>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto">
          {isAdmin && activeTab === 'simulador' && (
            <SimulatorView
              clinicId={activeClinicId}
              clinic={clinic}
              appointments={appointments}
              geminiConfigured={geminiConfigured}
              onAppointmentCreated={handleAppointmentCreated}
              onAlertCreated={handleAlertCreated}
              onLeadSaved={handleAddLead}
              onNavigateToAppointments={() => setActiveTab('marcacoes')}
            />
          )}

          {activeTab === 'marcacoes' && (
            <AppointmentsView
              clinic={clinic}
              appointments={appointments}
              onUpdateStatus={handleUpdateAppointmentStatus}
              onDeleteAppointment={handleDeleteAppointment}
              onCreateAppointment={handleAppointmentCreated}
            />
          )}

          {activeTab === 'leads' && (
            <LeadsView
              clinic={clinic}
              leads={leads}
              onToggleOptOut={handleToggleLeadOptOut}
              onUpdateLeadStatus={handleUpdateLeadStatus}
              onApproveFollowup={handleApproveLeadFollowup}
              onAddLead={handleAddLead}
            />
          )}

          {activeTab === 'configuracao' && (
            <ClinicConfigView
              clinic={clinic}
              clinicId={activeClinicId}
              calendarSync={calendarSync}
              isAdmin={isAdmin}
              onSaveClinic={handleSaveClinic}
            />
          )}

          {!isAdmin && activeTab === 'whatsapp_cliente' && (
            <ClinicWhatsAppView
              clinic={clinic}
              onUpdateWhatsAppNumber={handleUpdateClinicWhatsAppNumber}
            />
          )}

          {isAdmin && activeTab === 'whatsapp' && (
            <WhatsAppArchitectureView
              activeClinicId={activeClinicId}
              checklist={checklist}
              onToggleChecklistItem={handleToggleChecklistItem}
              onSyncFromBootstrap={(data) => applyBootstrap(data, false)}
              onAdminClinicUpdated={(updatedId, updatedClinic) => {
                if (updatedId === activeClinicId) {
                  setClinic(updatedClinic);
                }
                setClinics((prev) =>
                  prev.map((c) =>
                    c.id === updatedId
                      ? {
                          ...c,
                          whatsappPhoneNumberId: updatedClinic.whatsappPhoneNumberId,
                          whatsappActive: updatedClinic.whatsappActive,
                        }
                      : c
                  )
                );
              }}
            />
          )}
        </main>
      </div>

      {/* Staff Alerts Drawer Modal */}
      {showAlertsDrawer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="alerts-drawer-title"
          className="fixed inset-0 z-50 flex justify-end bg-black/40"
        >
          <div className="w-full max-w-md bg-white h-full border-l border-[#E6E2DA] flex flex-col">
            <div className="flex items-center justify-between border-b border-[#E6E2DA] px-5 py-4">
              <div>
                <h3 id="alerts-drawer-title" className="text-base font-semibold text-[#1E2422]">
                  Alertas da Receção
                </h3>
                <p className="text-xs text-[#5F6662]">
                  Notificações em tempo real das marcações e pedidos de clientes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAlertsDrawer(false)}
                aria-label="Fechar alertas"
                className="rounded-md p-1 text-[#5F6662] hover:text-[#1E2422] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {alerts.length === 0 ? (
                <p className="text-xs text-[#5F6662] text-center py-10">
                  Sem alertas registados para esta clínica.
                </p>
              ) : (
                alerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={`rounded-xl border p-3.5 space-y-1.5 ${
                      alert.read
                        ? 'border-[#E6E2DA] bg-[#FAF8F5]/40'
                        : alert.type === 'encaminhamento_humano'
                          ? 'border-rose-200 bg-rose-50/70'
                          : 'border-amber-200 bg-amber-50/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#1E2422]">{alert.title}</span>
                      <span className="text-[11px] text-[#5F6662]">{alert.channel}</span>
                    </div>
                    <p className="text-xs text-[#5F6662] leading-relaxed">{alert.message}</p>
                    <div className="flex items-center justify-between pt-1">
                      <span className="font-mono text-[11px] text-[#8A918D] tabular-nums">
                        {alert.createdAt.slice(0, 16).replace('T', ' ')}
                      </span>
                      {!alert.read && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAlertsRead(alert.id)}
                          className="text-[11px] font-semibold text-[#233D33] hover:underline cursor-pointer"
                        >
                          Marcar como lido
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-[#E6E2DA] p-4 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void handleMarkAlertsRead()}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#233D33] hover:underline cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Marcar tudo como lido</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAlertsDrawer(false);
                  setActiveTab('marcacoes');
                }}
                className="rounded-lg bg-[#233D33] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Abrir Marcações
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Clinic Client Modal (Admin Only) */}
      {isAdmin && showNewClinicModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-clinic-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="new-clinic-title" className="text-lg font-semibold text-[#1E2422]">
                  Criar Nova Clínica Cliente
                </h3>
                <p className="text-xs text-[#5F6662]">
                  Isola agenda, leads, WhatsApp e base de conhecimento para um novo cliente.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewClinicModal(false)}
                aria-label="Fechar"
                className="rounded-md p-1 text-[#5F6662] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateClinicSubmit(e)} className="space-y-3">
              <div>
                <label htmlFor="nc-name" className="block text-xs font-medium text-[#1E2422]">
                  Nome da Clínica *
                </label>
                <input
                  id="nc-name"
                  type="text"
                  value={newClinicName}
                  onChange={(e) => setNewClinicName(e.target.value)}
                  placeholder="Ex.: Clínica Beleza Atlântica — Porto"
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="nc-phone" className="block text-xs font-medium text-[#1E2422]">
                  Telefone / WhatsApp
                </label>
                <input
                  id="nc-phone"
                  type="text"
                  value={newClinicPhone}
                  onChange={(e) => setNewClinicPhone(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="nc-address" className="block text-xs font-medium text-[#1E2422]">
                  Morada
                </label>
                <input
                  id="nc-address"
                  type="text"
                  value={newClinicAddress}
                  onChange={(e) => setNewClinicAddress(e.target.value)}
                  placeholder="Avenida da Boavista, Porto"
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="nc-email" className="block text-xs font-medium text-[#1E2422]">
                  Email Geral
                </label>
                <input
                  id="nc-email"
                  type="email"
                  value={newClinicEmail}
                  onChange={(e) => setNewClinicEmail(e.target.value)}
                  placeholder="geral@clinicacliente.pt"
                  className="mt-1 w-full rounded-lg border border-[#E6E2DA] px-3 py-2 text-sm"
                />
              </div>

              {newClinicError && (
                <p role="alert" className="text-xs font-medium text-rose-700">
                  {newClinicError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewClinicModal(false)}
                  className="rounded-lg border border-[#E6E2DA] px-4 py-2 text-xs font-medium text-[#1E2422] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#233D33] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Criar e Ativar Clínica
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Account & Session Modal */}
      {showAccountModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-[#E6E2DA] pb-3">
              <div>
                <h3 id="account-modal-title" className="text-lg font-semibold text-[#1E2422]">
                  Conta &amp; Sessão
                </h3>
                <p className="text-xs text-[#5F6662]">
                  {user.name} · {user.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAccountModal(false)}
                aria-label="Fechar"
                className="rounded-md p-1 text-[#5F6662] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="rounded-lg bg-[#FAF8F5] p-3.5 text-xs text-[#5F6662] space-y-1">
              <p className="font-semibold text-[#1E2422]">
                Clínica atual: {clinic.name}
              </p>
              <p>
                Perfil:{' '}
                <strong className="text-[#1E2422]">
                  {isAdmin ? 'Administrador da Plataforma' : 'Clínica Cliente'}
                </strong>
              </p>
              {isAdmin && (
                <p>
                  Total de clínicas na plataforma:{' '}
                  <strong className="tabular-nums">{clinics.length}</strong>
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-900 hover:bg-rose-100 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Terminar Sessão</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAccountModal(false)}
                className="rounded-lg bg-[#233D33] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Concluído
              </button>
            </div>
          </div>
        </div>
      )}

      {statusNotification && (
        <div
          role="status"
          className={`fixed right-4 top-20 z-[60] max-w-sm rounded-lg border px-4 py-3 text-sm shadow-lg ${
            statusNotification.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-3">
            <span className="flex-1">{statusNotification.text}</span>
            <button
              type="button"
              onClick={() => setStatusNotification(null)}
              aria-label="Fechar notificação"
              className="cursor-pointer text-current opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
