import React, { useState } from 'react';
import { LogIn, Sparkles } from 'lucide-react';
import {
  loginStaff,
  registerClinicAccountApi,
} from '../services/geminiService';
import type { BootstrapResponse } from '../types';

interface AuthScreenProps {
  onAuthenticated: (data: BootstrapResponse) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [clinicName, setClinicName] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('+351 ');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);

    if (authTab === 'login') {
      const res = await loginStaff(email, password);
      if (res.error) {
        setError(res.error);
      } else if (res.data) {
        onAuthenticated(res.data);
      }
    } else {
      const res = await registerClinicAccountApi({
        email,
        password,
        clinicName,
        whatsappNumber,
      });
      if (res.error) {
        setError(res.error);
      } else if (res.data) {
        onAuthenticated(res.data);
      }
    }

    setBusy(false);
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#E6E2DA] bg-white p-8 space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#233D33] text-[#B89352] shrink-0">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-editorial text-2xl font-semibold text-[#1E2422]">
              BeautyFlow
            </h1>
            <p className="text-xs text-[#5F6662]">
              Atendimento Inteligente &amp; Marcações para Clínicas de Estética
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Tipo de acesso"
          className="flex rounded-lg border border-[#E6E2DA] bg-[#FAF8F5] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={authTab === 'login'}
            onClick={() => {
              setAuthTab('login');
              setError(null);
            }}
            className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              authTab === 'login'
                ? 'bg-[#233D33] text-white'
                : 'text-[#5F6662] hover:text-[#1E2422]'
            }`}
          >
            Entrar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authTab === 'register'}
            onClick={() => {
              setAuthTab('register');
              setError(null);
            }}
            className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              authTab === 'register'
                ? 'bg-[#233D33] text-white'
                : 'text-[#5F6662] hover:text-[#1E2422]'
            }`}
          >
            Criar Conta de Clínica
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {authTab === 'register' && (
            <>
              <div>
                <label
                  htmlFor="auth-clinic-name"
                  className="block text-xs font-semibold text-[#1E2422]"
                >
                  Nome da Clínica
                </label>
                <input
                  id="auth-clinic-name"
                  type="text"
                  required
                  value={clinicName}
                  onChange={(e) => setClinicName(e.target.value)}
                  placeholder="Ex.: Clínica Beleza Pura Porto"
                  className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2 text-sm text-[#1E2422] focus:border-[#233D33] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-whatsapp-number"
                  className="block text-xs font-semibold text-[#1E2422]"
                >
                  Número de WhatsApp pretendido
                </label>
                <input
                  id="auth-whatsapp-number"
                  type="tel"
                  required
                  value={whatsappNumber}
                  onChange={(e) => setWhatsappNumber(e.target.value)}
                  placeholder="+351 912 345 678"
                  className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2 font-mono text-sm tabular-nums text-[#1E2422] focus:border-[#233D33] focus:outline-none"
                />
              </div>
            </>
          )}
          <div>
            <label
              htmlFor="auth-email"
              className="block text-xs font-semibold text-[#1E2422]"
            >
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="geral@suaclinica.pt"
              className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2 text-sm text-[#1E2422] focus:border-[#233D33] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="block text-xs font-semibold text-[#1E2422]"
            >
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mínimo 6 caracteres"
              className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] px-3.5 py-2 text-sm text-[#1E2422] focus:border-[#233D33] focus:outline-none"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#233D33] py-2.5 text-sm font-semibold text-white hover:bg-[#1A2F27] transition-colors cursor-pointer disabled:opacity-50"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>
              {authTab === 'login' ? 'Entrar na Plataforma' : 'Criar Conta de Clínica'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
};
