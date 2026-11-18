import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Pencil,
  Phone,
  Save,
  X,
} from 'lucide-react';
import type { ClinicProfile } from '../types';

interface ClinicWhatsAppViewProps {
  clinic: ClinicProfile;
  onUpdateWhatsAppNumber: (
    whatsappNumber: string
  ) => Promise<{ ok: boolean; error?: string }>;
}

export const ClinicWhatsAppView: React.FC<ClinicWhatsAppViewProps> = ({
  clinic,
  onUpdateWhatsAppNumber,
}) => {
  const safeClinic = clinic ?? ({ name: '', phone: '', whatsappActive: false } as ClinicProfile);
  const currentNumber = safeClinic.whatsappDisplayNumber?.trim() || safeClinic.phone?.trim() || '';
  const [editing, setEditing] = useState(false);
  const [draftNumber, setDraftNumber] = useState(currentNumber);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setDraftNumber(safeClinic.whatsappDisplayNumber?.trim() || safeClinic.phone?.trim() || '');
  }, [safeClinic.whatsappDisplayNumber, safeClinic.phone]);

  const isActive = Boolean(clinic.whatsappActive);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftNumber.trim()) {
      setFeedback({
        type: 'error',
        text: 'Indique um número de WhatsApp válido.',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    const res = await onUpdateWhatsAppNumber(draftNumber.trim());
    setSaving(false);

    if (res.ok) {
      setEditing(false);
      setFeedback({
        type: 'success',
        text: 'Número de WhatsApp atualizado com sucesso.',
      });
    } else {
      setFeedback({
        type: 'error',
        text: res.error || 'Não foi possível guardar o número.',
      });
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-[#1E2422]">
          Ligação WhatsApp
        </h2>
        <p className="mt-1 text-sm text-[#5F6662]">
          Consulte o estado da ativação do WhatsApp da sua clínica e atualize o número associado.
        </p>
      </div>

      <section className="rounded-xl border border-[#E6E2DA] bg-white p-6 space-y-6">
        {/* Status Badge Row */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#E6E2DA] pb-5">
          <div>
            <p className="text-xs font-medium text-[#5F6662]">Estado da Ligação</p>
            <p className="mt-0.5 text-base font-semibold text-[#1E2422]">
              Atendimento Automático no WhatsApp
            </p>
          </div>

          <span
            data-testid="clinic-whatsapp-status-badge"
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 ${
              isActive
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {isActive ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            ) : (
              <Clock className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
            )}
            <span>
              {isActive
                ? 'Ativo e a Responder'
                : 'Aguardar Ativação pela Equipa BeautyFlow'}
            </span>
          </span>
        </div>

        {/* Associated Phone Number & Edit Control */}
        <div className="space-y-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#E6E2DA] bg-[#FAF8F5] p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#233D33]/10 text-[#233D33] shrink-0">
                <Phone className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <p className="text-xs font-medium text-[#5F6662]">
                  Número de WhatsApp Associado
                </p>
                <p
                  data-testid="clinic-whatsapp-number"
                  className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#1E2422]"
                >
                  {currentNumber || 'Por definir'}
                </p>
              </div>
            </div>

            {!editing && (
              <button
                type="button"
                onClick={() => {
                  setDraftNumber(currentNumber);
                  setFeedback(null);
                  setEditing(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-4 py-2 text-xs font-semibold text-[#1E2422] hover:bg-[#FAF8F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Editar Número</span>
              </button>
            )}
          </div>

          {editing && (
            <form
              onSubmit={(e) => void handleSave(e)}
              className="rounded-xl border border-[#E6E2DA] bg-white p-4 space-y-3"
            >
              <label
                htmlFor="clinic-wa-edit-input"
                className="block text-xs font-semibold text-[#1E2422]"
              >
                Novo Número de WhatsApp da Clínica
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  id="clinic-wa-edit-input"
                  type="tel"
                  value={draftNumber}
                  onChange={(e) => setDraftNumber(e.target.value)}
                  placeholder="+351 912 345 678"
                  className="flex-1 rounded-lg border border-[#E6E2DA] px-3.5 py-2 font-mono text-sm tabular-nums text-[#1E2422] focus:border-[#233D33] focus:outline-none"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E6E2DA] px-3.5 py-2 text-xs font-medium text-[#5F6662] hover:text-[#1E2422] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Cancelar</span>
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#233D33] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A2F27] cursor-pointer disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{saving ? 'A guardar…' : 'Guardar Número'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {feedback && (
            <p
              role={feedback.type === 'error' ? 'alert' : 'status'}
              className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                feedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {feedback.text}
            </p>
          )}
        </div>

        <p className="text-xs leading-relaxed text-[#5F6662]">
          {isActive
            ? 'O seu número está ligado e a responder automaticamente às mensagens dos clientes com base nos serviços, preços e horários definidos em "A Minha Clínica".'
            : 'A equipa BeautyFlow está a finalizar a ligação técnica deste número. Assim que concluído, o estado passará automaticamente para "Ativo e a Responder".'}
        </p>
      </section>
    </div>
  );
};
