import React, { useState } from 'react';
import {
  parsePairingCode,
  parseRecoveryKey,
  type CfAccessCredentials,
} from '@xclip/shared';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Loader2,
  Lock,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';

type OnboardingMode = 'start' | 'pair' | 'restore';

export interface OnboardingVaultOptions {
  bootstrapSecret?: string;
  cfAccess?: CfAccessCredentials | null;
}

interface OnboardingViewProps {
  brandName: string;
  domain?: string;
  tagline: string;
  initialCfAccess?: CfAccessCredentials | null;
  onCreateVault: (options?: OnboardingVaultOptions) => Promise<void>;
  onPairWithCode: (code: string, options?: OnboardingVaultOptions) => Promise<void>;
  onRestoreRecoveryKey: (recoveryKey: string, options?: OnboardingVaultOptions) => Promise<void>;
}

function formatPairingInput(raw: string): string {
  const clean = raw
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 10);
  if (clean.length <= 4) return clean;
  if (clean.length <= 7) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return `${clean.slice(0, 4)}-${clean.slice(4, 7)}-${clean.slice(7, 10)}`;
}

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  brandName,
  domain = 'xclip.lol',
  tagline,
  initialCfAccess = null,
  onCreateVault,
  onPairWithCode,
  onRestoreRecoveryKey,
}) => {
  const [mode, setMode] = useState<OnboardingMode>('start');
  const [pairCode, setPairCode] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [showServerAccess, setShowServerAccess] = useState(false);
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [cfClientId, setCfClientId] = useState(initialCfAccess?.clientId ?? '');
  const [cfClientSecret, setCfClientSecret] = useState(initialCfAccess?.clientSecret ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildOptions = (): OnboardingVaultOptions => {
    const trimmedBootstrap = bootstrapSecret.trim();
    const ci = cfClientId.trim();
    const cs = cfClientSecret.trim();
    return {
      ...(trimmedBootstrap ? { bootstrapSecret: trimmedBootstrap } : {}),
      ...(ci && cs ? { cfAccess: { clientId: ci, clientSecret: cs } } : {}),
    };
  };

  const handleCreate = async () => {
    setBusy(true);
    setError(null);
    try {
      await onCreateVault(buildOptions());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create encrypted vault';
      if (/bootstrap|setup secret/i.test(msg)) setShowServerAccess(true);
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      parsePairingCode(pairCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enter a valid 10-character code');
      return;
    }

    setBusy(true);
    try {
      await onPairWithCode(pairCode, buildOptions());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pairing failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      parseRecoveryKey(recoveryInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid Crockford Base32 recovery key');
      return;
    }

    setBusy(true);
    try {
      await onRestoreRecoveryKey(recoveryInput, buildOptions());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not restore vault';
      if (/bootstrap|setup secret/i.test(msg)) setShowServerAccess(true);
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const hasAdvancedValues = Boolean(
    bootstrapSecret.trim() || (cfClientId.trim() && cfClientSecret.trim()),
  );

  return (
    <div className="relative z-10 flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-lg">
        {/* Hero Mark */}
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 rounded-3xl border border-white/15 bg-white/[0.04] p-2.5 shadow-2xl">
            <img src="/icons/icon.svg" alt="" width={56} height={56} className="h-14 w-14 rounded-2xl" />
          </div>
          <div className="flex items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight text-white">{brandName}</h1>
            <span className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 font-mono text-[11px] text-zinc-400">
              {domain}
            </span>
          </div>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-zinc-400">{tagline}</p>
        </div>

        {/* Liquid Glass Card */}
        <div className="glass-modal rounded-3xl p-6 sm:p-7">
          {mode === 'start' && (
            <div className="space-y-4">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCreate()}
                className="accent-btn group flex w-full items-center justify-between rounded-2xl px-5 py-4 text-left disabled:opacity-60"
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-black/15">
                    {busy ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Sparkles className="h-5 w-5" />
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Create New Vault</div>
                    <div className="text-xs opacity-80">
                      Zero signup · generates 256-bit AES-GCM key locally
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </button>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setMode('pair');
                  }}
                  className="flex flex-col items-start gap-2 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition-colors hover:border-white/20 hover:bg-white/[0.08]"
                >
                  <Smartphone className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
                  <div>
                    <div className="text-sm font-medium text-white">Pair with 10-Char Code</div>
                    <div className="mt-0.5 text-xs text-zinc-400">Link an existing iPhone or PC</div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setMode('restore');
                  }}
                  className="flex flex-col items-start gap-2 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition-colors hover:border-white/20 hover:bg-white/[0.08]"
                >
                  <KeyRound className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
                  <div>
                    <div className="text-sm font-medium text-white">Restore Recovery Key</div>
                    <div className="mt-0.5 text-xs text-zinc-400">Import your saved Base32 key</div>
                  </div>
                </button>
              </div>
            </div>
          )}

          {mode === 'pair' && (
            <form onSubmit={handlePairSubmit} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-white">Pair with 10-Character Code</h2>
                <p className="mt-1 text-xs text-zinc-400">
                  Enter the one-time code displayed on your paired device.
                </p>
              </div>

              <div>
                <label htmlFor="pair-code-input" className="sr-only">
                  10-Character Pairing Code
                </label>
                <input
                  id="pair-code-input"
                  type="text"
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  value={pairCode}
                  onChange={(e) => setPairCode(formatPairingInput(e.target.value))}
                  placeholder="XXXX-XXX-XXX"
                  className="w-full rounded-2xl border border-white/12 bg-black/60 px-4 py-3.5 text-center font-mono text-xl tracking-[0.18em] text-white placeholder-zinc-600 focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setMode('start');
                  }}
                  className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.08]"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={busy || pairCode.replace(/-/g, '').length < 10}
                  className="accent-btn inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold disabled:opacity-45"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {busy ? 'Unlocking & pairing…' : 'Pair This Browser'}
                </button>
              </div>
            </form>
          )}

          {mode === 'restore' && (
            <form onSubmit={handleRestoreSubmit} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-white">Restore from Recovery Key</h2>
                <p className="mt-1 text-xs text-zinc-400">
                  Paste your Crockford Base32 recovery key. Spaces, dashes, and letter case are
                  handled automatically.
                </p>
              </div>

              <div>
                <label htmlFor="recovery-key-input" className="sr-only">
                  Recovery Key
                </label>
                <textarea
                  id="recovery-key-input"
                  autoFocus
                  rows={3}
                  spellCheck={false}
                  value={recoveryInput}
                  onChange={(e) => setRecoveryInput(e.target.value)}
                  placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                  className="w-full resize-none rounded-2xl border border-white/12 bg-black/60 p-3.5 font-mono text-xs leading-relaxed text-white placeholder-zinc-600 focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setMode('start');
                  }}
                  className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.08]"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={busy || !recoveryInput.trim()}
                  className="accent-btn inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold disabled:opacity-45"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {busy ? 'Restoring vault…' : 'Restore Vault'}
                </button>
              </div>
            </form>
          )}

          {/* Collapsible Server Setup Secret & Optional CF Access Token */}
          <div className="mt-5 border-t border-white/[0.07] pt-4">
            <button
              type="button"
              onClick={() => setShowServerAccess((v) => !v)}
              aria-expanded={showServerAccess}
              className="flex w-full items-center justify-between text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-200"
            >
              <span className="inline-flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5" />
                Server Setup Secret
                {hasAdvancedValues && (
                  <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    Set
                  </span>
                )}
              </span>
              {showServerAccess ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            {showServerAccess && (
              <div className="mt-3 space-y-3 rounded-2xl border border-white/10 bg-black/45 p-3.5">
                <div>
                  <label
                    htmlFor="onboarding-bootstrap-secret"
                    className="mb-1 block text-[11px] font-medium text-zinc-400"
                  >
                    Bootstrap Secret (optional — required on first vault claim if configured)
                  </label>
                  <input
                    id="onboarding-bootstrap-secret"
                    type="password"
                    autoComplete="off"
                    value={bootstrapSecret}
                    onChange={(e) => setBootstrapSecret(e.target.value)}
                    placeholder="BOOTSTRAP_SECRET"
                    className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-[var(--accent-border)] focus:outline-none"
                  />
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="onboarding-cf-id"
                      className="mb-1 block text-[11px] font-medium text-zinc-400"
                    >
                      CF Access Client ID (optional)
                    </label>
                    <input
                      id="onboarding-cf-id"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={cfClientId}
                      onChange={(e) => setCfClientId(e.target.value)}
                      placeholder="xxxx.access"
                      className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-[var(--accent-border)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="onboarding-cf-secret"
                      className="mb-1 block text-[11px] font-medium text-zinc-400"
                    >
                      CF Access Client Secret
                    </label>
                    <input
                      id="onboarding-cf-secret"
                      type="password"
                      autoComplete="off"
                      value={cfClientSecret}
                      onChange={(e) => setCfClientSecret(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-[var(--accent-border)] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          <div className="mt-5 flex items-center justify-center gap-4 border-t border-white/[0.08] pt-4 text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1">
              <Lock className="h-3 w-3" />
              AES-256-GCM E2EE
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3 w-3" />
              Zero-knowledge relay
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
