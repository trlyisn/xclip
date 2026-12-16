import React, { useEffect, useMemo, useState } from 'react';
import { encodeQrPairing, formatRecoveryKey } from '@xclip/shared';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { copyTextToClipboard } from '../utils/clipboard';

export interface ActivePairingSession {
  formattedCode: string;
  slotId: string;
  expiresAt: number;
}

interface PairModalProps {
  open: boolean;
  serverUrl: string;
  vaultKeyB64: string;
  onGeneratePairingCode: () => Promise<ActivePairingSession>;
  onClose: () => void;
}

type PairTab = 'qr' | 'code' | 'recovery';

export const PairModal: React.FC<PairModalProps> = ({
  open,
  serverUrl,
  vaultKeyB64,
  onGeneratePairingCode,
  onClose,
}) => {
  const [tab, setTab] = useState<PairTab>('qr');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);

  const [session, setSession] = useState<ActivePairingSession | null>(null);
  const [generating, setGenerating] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);

  const [revealKey, setRevealKey] = useState(false);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);

  const qrUri = useMemo(() => {
    if (!vaultKeyB64 || !serverUrl) return '';
    try {
      return encodeQrPairing({ serverUrl, vaultKeyB64 });
    } catch {
      return '';
    }
  }, [serverUrl, vaultKeyB64]);

  const recoveryKey = useMemo(() => {
    if (!vaultKeyB64) return '';
    try {
      return formatRecoveryKey(vaultKeyB64);
    } catch {
      return '';
    }
  }, [vaultKeyB64]);

  useEffect(() => {
    if (!open || !qrUri) return;
    let cancelled = false;
    setQrError(null);
    QRCode.toDataURL(qrUri, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: {
        dark: '#05050a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrError('Could not render QR code in this browser');
      });
    return () => {
      cancelled = true;
    };
  }, [open, qrUri]);

  useEffect(() => {
    if (!session) {
      setSecondsLeft(0);
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) {
        setSession(null);
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [session]);

  useEffect(() => {
    if (!open) {
      setRevealKey(false);
      setCopiedLabel(null);
    }
  }, [open]);

  if (!open) return null;

  const handleCopy = async (text: string, label: string) => {
    await copyTextToClipboard(text);
    setCopiedLabel(label);
    window.setTimeout(() => setCopiedLabel((curr) => (curr === label ? null : curr)), 1800);
  };

  const handleGenerateCode = async () => {
    setGenerating(true);
    setCodeError(null);
    try {
      const created = await onGeneratePairingCode();
      setSession(created);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : 'Failed to create pairing code');
    } finally {
      setGenerating(false);
    }
  };

  const progressPct = session ? Math.min(100, Math.max(0, (secondsLeft / 120) * 100)) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pair iPhone or Device"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass-modal w-full max-w-lg rounded-3xl p-6 text-zinc-100">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl border"
              style={{
                background: 'var(--accent-surface)',
                borderColor: 'var(--accent-border)',
                color: 'var(--accent-text)',
              }}
            >
              <Smartphone className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-white">Pair a Device</h2>
              <p className="text-xs text-zinc-400">
                Your 256-bit key transfers directly without ever leaving E2EE
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pair device dialog"
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Segmented Method Switcher */}
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-2xl border border-white/10 bg-black/50 p-1">
          {[
            { id: 'qr' as const, label: 'Scan QR', icon: <QrCode className="h-3.5 w-3.5" /> },
            { id: 'code' as const, label: '10-Char Code', icon: <RefreshCw className="h-3.5 w-3.5" /> },
            { id: 'recovery' as const, label: 'Recovery Key', icon: <KeyRound className="h-3.5 w-3.5" /> },
          ].map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium transition-all ${
                  active
                    ? 'accent-badge shadow-xs'
                    : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Tab 1: QR Code */}
        {tab === 'qr' && (
          <div className="mt-5 flex flex-col items-center text-center">
            <div className="rounded-3xl bg-white p-4 shadow-2xl">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Vault pairing QR code"
                  data-testid="pair-qr-image"
                  width={224}
                  height={224}
                  className="h-56 w-56 rounded-lg"
                />
              ) : qrError ? (
                <div className="flex h-56 w-56 items-center justify-center p-4 text-xs text-zinc-700">
                  {qrError}
                </div>
              ) : (
                <div className="flex h-56 w-56 items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-zinc-700" />
                </div>
              )}
            </div>

            <p className="mt-4 max-w-sm text-xs leading-relaxed text-zinc-400">
              Open <strong className="text-zinc-200">xclip.lol</strong> on your iPhone, tap{' '}
              <strong className="text-zinc-200">Scan QR Code</strong>, and point the camera here.
              Both your server URL and vault key configure automatically.
            </p>

            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 font-mono text-[11px] text-zinc-400">
              <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
              {serverUrl}
            </div>
          </div>
        )}

        {/* Tab 2: 10-Char Pairing Code */}
        {tab === 'code' && (
          <div className="mt-5 space-y-4">
            <p className="text-xs leading-relaxed text-zinc-400">
              Generate a one-time 10-character pairing code protected by PBKDF2-SHA256 (300,000
              iterations) and AES-256-GCM. Valid for 120 seconds or 3 failed attempts.
            </p>

            {session ? (
              <div className="rounded-2xl border border-white/12 bg-black/60 p-5 text-center">
                <p className="text-[11px] font-medium tracking-wider text-zinc-400 uppercase">
                  One-Time Pairing Code
                </p>
                <p
                  data-testid="pairing-code-display"
                  className="mt-2 font-mono text-3xl font-semibold tracking-[0.14em] text-white tabular-nums"
                >
                  {session.formattedCode}
                </p>

                {/* Live 120s countdown bar */}
                <div className="mt-4 space-y-1.5">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${progressPct}%`,
                        background:
                          secondsLeft <= 20 ? '#f59e0b' : 'var(--accent-primary)',
                      }}
                    />
                  </div>
                  <p className="font-mono text-xs text-zinc-400 tabular-nums">
                    Expires in {secondsLeft}s
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy(session.formattedCode, 'code')}
                    className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    {copiedLabel === 'code' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedLabel === 'code' ? 'Copied Code' : 'Copy Code'}
                  </button>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => void handleGenerateCode()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${generating ? 'animate-spin' : ''}`} />
                    New Code
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center rounded-2xl border border-dashed border-white/15 bg-white/[0.02] px-6 py-8 text-center">
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGenerateCode()}
                  className="accent-btn inline-flex items-center gap-2 rounded-2xl px-5 py-3 text-sm font-semibold disabled:opacity-50"
                >
                  {generating ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  {generating ? 'Deriving wrapped key…' : 'Generate 10-Char Pairing Code'}
                </button>
                {codeError && <p className="mt-3 text-xs text-rose-300">{codeError}</p>}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Recovery Key */}
        {tab === 'recovery' && (
          <div className="mt-5 space-y-4">
            <p className="text-xs leading-relaxed text-zinc-400">
              Save this Crockford Base32 recovery key in a password manager (like 1Password or Apple
              Passwords). Anyone with this key can decrypt your vault.
            </p>

            <div className="rounded-2xl border border-white/12 bg-black/65 p-4">
              <p
                data-testid="recovery-key-text"
                className={`font-mono text-sm leading-relaxed break-all text-zinc-100 select-all ${
                  revealKey ? '' : 'blur-sm select-none'
                }`}
              >
                {recoveryKey}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setRevealKey((r) => !r)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
              >
                {revealKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {revealKey ? 'Hide Key' : 'Reveal Key'}
              </button>

              <button
                type="button"
                onClick={() => void handleCopy(recoveryKey, 'recovery')}
                className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
              >
                {copiedLabel === 'recovery' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedLabel === 'recovery' ? 'Copied Recovery Key' : 'Copy Recovery Key'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
