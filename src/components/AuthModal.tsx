import React, { useEffect, useState } from 'react';
import { KeyRound, Lock, X } from 'lucide-react';
import { PlanTier } from '../types';
import { api, AuthResponse } from '../utils/api';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (auth: AuthResponse) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [oidcConfig, setOidcConfig] = useState<{
    configured: boolean;
    issuerUri: string;
    callbackUrl: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    api
      .getOidcConfig()
      .then(setOidcConfig)
      .catch(() => setOidcConfig(null));
  }, [isOpen]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost')
      ) {
        return;
      }
      if (event.data?.type === 'OIDC_AUTH_SUCCESS' && event.data?.auth?.token) {
        onAuthenticated(event.data.auth as AuthResponse);
        onClose();
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onAuthenticated, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const resp =
        mode === 'register'
          ? await api.register({ email, name, password })
          : await api.login({ email, password });
      onAuthenticated(resp);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleOidcLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      const { url } = await api.getOidcUrl();
      const popup = window.open(url, 'meridian_oidc_sso', 'width=600,height=700');
      if (!popup) {
        setError('Popup blocked. Please allow popups for OIDC SSO sign-in.');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'OIDC SSO provider is not configured.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleDemoTier = async (tier: PlanTier) => {
    setError(null);
    setLoading(true);
    try {
      const resp = await api.demoSession(tier);
      onAuthenticated(resp);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start session.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-dialog-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-[#12161F] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="auth-dialog-title"
              className="font-display text-xl font-semibold text-white"
            >
              {mode === 'login' ? 'Sign in to Meridian' : 'Create Meridian account'}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              OIDC SSO (PKCE + JWKS) and JWT-authenticated streaming workspace.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4">
          <button
            type="button"
            disabled={loading}
            onClick={handleOidcLogin}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#0B0D11] px-4 py-2.5 text-sm font-medium text-slate-100 hover:border-amber-500/60 hover:bg-slate-900 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <KeyRound className="h-4 w-4 text-amber-400" />
            <span>
              {oidcConfig?.configured
                ? 'Continue with OIDC SSO'
                : 'Continue with OIDC SSO (Cognito / Okta)'}
            </span>
          </button>
          {oidcConfig && !oidcConfig.configured && (
            <p className="mt-1.5 text-[11px] text-slate-500 font-mono-tabular truncate">
              Callback: {oidcConfig.callbackUrl}
            </p>
          )}
        </div>

        <div className="mt-4 flex rounded-lg border border-slate-800 bg-[#0B0D11] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'login'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'register'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {mode === 'register' && (
            <div>
              <label className="block text-xs font-medium text-slate-300">
                Full Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Priya Nair"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300">
              Email Address
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">
              Password
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-900/70 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Lock className="h-4 w-4" />
            <span>
              {loading
                ? 'Authenticating...'
                : mode === 'login'
                  ? 'Sign In'
                  : 'Create Free Account'}
            </span>
          </button>
        </form>

        <div className="mt-5 border-t border-slate-800 pt-4">
          <div className="text-xs font-medium text-slate-400">
            Instant Workspace Preview Sessions
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Test concurrent streams, maturity filters, and EMI checkout across tiers.
          </p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => handleDemoTier('free')}
              className="rounded-lg border border-slate-700 bg-[#0B0D11] px-2.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 hover:bg-slate-800/70 transition-colors whitespace-nowrap shrink-0"
            >
              Free Tier
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => handleDemoTier('plus')}
              className="rounded-lg border border-slate-700 bg-[#0B0D11] px-2.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 hover:bg-slate-800/70 transition-colors whitespace-nowrap shrink-0"
            >
              Plus Tier
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => handleDemoTier('premier')}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20 transition-colors whitespace-nowrap shrink-0"
            >
              Premier 4K
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
