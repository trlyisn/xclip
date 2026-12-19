import React, { useEffect, useState } from 'react';
import {
  ACCENT_IDS,
  ACCENT_THEMES,
  type AccentId,
  type CfAccessCredentials,
  type DeviceRecord,
  type VaultSettings,
  type VaultStorageStatusResponse,
} from '@xclip/shared';
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  HardDrive,
  Laptop,
  Loader2,
  LogOut,
  Monitor,
  Palette,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ImageQualityPreset } from '../utils/image';
import { formatBytes, formatPlatformLabel, formatRelativeTime, TTL_PRESETS } from '../utils/time';

type SettingsSection = 'summary' | 'devices' | 'retention' | 'appearance' | 'data';

interface SettingsDrawerProps {
  open: boolean;
  vaultId: string;
  currentDeviceId: string;
  serverUrl: string;
  devices: DeviceRecord[];
  devicesLoading: boolean;
  vaultSettings: VaultSettings;
  storageStatus?: VaultStorageStatusResponse | null;
  storageLoading?: boolean;
  unpinnedCount?: number;
  cfAccess: CfAccessCredentials | null;
  accentId: AccentId;
  auroraEnabled: boolean;
  imageQuality: ImageQualityPreset;
  desktopNotifications?: boolean;
  cacheStats: { clipCount: number; blobCount: number; blobBytes: number };
  canInstallPwa: boolean;
  onClose: () => void;
  onRefreshDevices: () => Promise<void>;
  onRevokeDevice: (deviceId: string) => Promise<void>;
  onRotateVaultKey: () => Promise<void>;
  onSaveCfAccess: (creds: CfAccessCredentials | null) => void;
  onUpdateDefaultTtl: (ttlMs: number | null) => Promise<void>;
  onRefreshStorage?: () => Promise<void>;
  onClearUnpinned?: () => Promise<void>;
  onSetAccent: (accent: AccentId) => void;
  onToggleAurora: (enabled: boolean) => void;
  onSetImageQuality: (preset: ImageQualityPreset) => void;
  onToggleDesktopNotifications?: (enabled: boolean) => Promise<void>;
  onClearCache: () => Promise<void>;
  onInstallPwa: () => Promise<void>;
  onSignOutAndWipe: () => Promise<void>;
}

function renderPlatformIcon(platform: DeviceRecord['platform']): React.ReactNode {
  if (platform === 'ios') return <Smartphone className="h-4 w-4" />;
  if (platform === 'macos') return <Laptop className="h-4 w-4" />;
  return <Monitor className="h-4 w-4" />;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  open,
  vaultId,
  currentDeviceId,
  serverUrl,
  devices,
  devicesLoading,
  vaultSettings,
  storageStatus = null,
  storageLoading = false,
  unpinnedCount = 0,
  cfAccess,
  accentId,
  auroraEnabled,
  imageQuality,
  desktopNotifications = false,
  cacheStats,
  canInstallPwa,
  onClose,
  onRefreshDevices,
  onRevokeDevice,
  onRotateVaultKey,
  onSaveCfAccess,
  onUpdateDefaultTtl,
  onRefreshStorage,
  onClearUnpinned,
  onSetAccent,
  onToggleAurora,
  onSetImageQuality,
  onToggleDesktopNotifications,
  onClearCache,
  onInstallPwa,
  onSignOutAndWipe,
}) => {
  const [section, setSection] = useState<SettingsSection>('summary');
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [confirmClearUnpinned, setConfirmClearUnpinned] = useState(false);
  const [clearingUnpinned, setClearingUnpinned] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [savingTtl, setSavingTtl] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);

  const [cfIdDraft, setCfIdDraft] = useState('');
  const [cfSecretDraft, setCfSecretDraft] = useState('');
  const [editingCf, setEditingCf] = useState(false);

  useEffect(() => {
    if (!open) {
      setSection('summary');
      setConfirmRotate(false);
      setConfirmWipe(false);
      setConfirmClearUnpinned(false);
      setRevokingId(null);
      setEditingCf(false);
    } else {
      setCfIdDraft(cfAccess?.clientId ?? '');
      setCfSecretDraft(cfAccess?.clientSecret ?? '');
    }
  }, [open, cfAccess]);

  useEffect(() => {
    if (open && section === 'devices') {
      void onRefreshDevices();
    }
  }, [open, section, onRefreshDevices]);

  if (!open) return null;

  const hasCfAccess = Boolean(cfAccess?.clientId && cfAccess?.clientSecret);
  const currentTtlLabel =
    TTL_PRESETS.find((p) => p.value === vaultSettings.defaultTtlMs)?.label ?? '7 days';
  const currentTheme = ACCENT_THEMES[accentId];

  const sectionTitle: Record<SettingsSection, string> = {
    summary: 'Settings',
    devices: 'Vault & Devices',
    retention: 'Retention',
    appearance: 'Appearance',
    data: 'About & Data',
  };

  const handleSaveCf = (e: React.FormEvent) => {
    e.preventDefault();
    const ci = cfIdDraft.trim();
    const cs = cfSecretDraft.trim();
    if (!ci || !cs) return;
    onSaveCfAccess({ clientId: ci, clientSecret: cs });
    setEditingCf(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass-modal flex h-full w-full max-w-md flex-col border-y-0 border-r-0 text-zinc-100">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2">
            {section !== 'summary' && (
              <button
                type="button"
                onClick={() => {
                  setSection('summary');
                  setConfirmRotate(false);
                  setConfirmWipe(false);
                  setEditingCf(false);
                }}
                aria-label="Back to settings overview"
                className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 hover:text-white"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
            <h2 className="text-base font-semibold tracking-tight text-white">
              {sectionTitle[section]}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {/* Calm Summary Rows */}
          {section === 'summary' && (
            <div className="space-y-2.5">
              {[
                {
                  id: 'devices' as const,
                  title: 'Vault & Devices',
                  subtitle: `${devices.length || 1} paired ${devices.length === 1 ? 'device' : 'devices'} · ${
                    hasCfAccess ? 'CF Access active' : 'key rotation'
                  }`,
                  icon: <Shield className="h-4 w-4" />,
                },
                {
                  id: 'retention' as const,
                  title: 'Retention',
                  subtitle: `Auto-expire unpinned clips after ${currentTtlLabel}`,
                  icon: <Clock className="h-4 w-4" />,
                },
                {
                  id: 'appearance' as const,
                  title: 'Appearance',
                  subtitle: `${currentTheme.name} · Aurora ${auroraEnabled ? 'On' : 'Off'} · ${
                    imageQuality === 'high' ? 'High' : 'Balanced'
                  } images`,
                  icon: <Palette className="h-4 w-4" />,
                },
                {
                  id: 'data' as const,
                  title: 'About & Data',
                  subtitle: `${cacheStats.clipCount} cached clips · ${formatBytes(cacheStats.blobBytes)} images`,
                  icon: <HardDrive className="h-4 w-4" />,
                },
              ].map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => setSection(row.id)}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5 text-left transition-colors hover:border-white/20 hover:bg-white/[0.08]"
                >
                  <div className="flex items-center gap-3.5">
                    <div
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
                      style={{
                        background: 'var(--accent-surface)',
                        borderColor: 'var(--accent-border)',
                        color: 'var(--accent-text)',
                      }}
                    >
                      {row.icon}
                    </div>
                    <div>
                      <div className="text-sm font-medium text-white">{row.title}</div>
                      <div className="mt-0.5 text-xs text-zinc-400">{row.subtitle}</div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" />
                </button>
              ))}

              {canInstallPwa && (
                <button
                  type="button"
                  onClick={() => void onInstallPwa()}
                  className="accent-btn mt-4 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-xs font-semibold"
                >
                  <Download className="h-4 w-4" />
                  Install Desktop App (PWA)
                </button>
              )}
            </div>
          )}

          {/* Section 1: Vault & Devices */}
          {section === 'devices' && (
            <div className="space-y-5">
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
                    Paired Devices
                  </h3>
                  <button
                    type="button"
                    disabled={devicesLoading}
                    onClick={() => void onRefreshDevices()}
                    className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white"
                  >
                    <RefreshCw className={`h-3 w-3 ${devicesLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                {devicesLoading && devices.length === 0 ? (
                  <div className="flex items-center justify-center py-8 text-zinc-400">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                ) : (
                  <div className="space-y-2">
                    {devices.map((dev) => {
                      const isCurrent = dev.id === currentDeviceId;
                      return (
                        <div
                          key={dev.id}
                          className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-3"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/50 text-zinc-200">
                              {renderPlatformIcon(dev.platform)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-white">
                                  {dev.name}
                                </span>
                                {isCurrent && (
                                  <span className="accent-badge rounded-full px-2 py-0.5 text-[10px] font-medium">
                                    This browser
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-zinc-400">
                                {formatPlatformLabel(dev.platform)} · Active{' '}
                                {formatRelativeTime(dev.lastSeenAt)}
                              </p>
                            </div>
                          </div>

                          {!isCurrent && (
                            <button
                              type="button"
                              disabled={revokingId === dev.id}
                              onClick={async () => {
                                setRevokingId(dev.id);
                                try {
                                  await onRevokeDevice(dev.id);
                                } finally {
                                  setRevokingId(null);
                                }
                              }}
                              className="shrink-0 rounded-xl border border-rose-500/30 bg-rose-500/12 px-2.5 py-1.5 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/25 disabled:opacity-50"
                            >
                              {revokingId === dev.id ? 'Revoking…' : 'Revoke'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Cloudflare Zero Trust Access Service Token */}
              <div className="rounded-2xl border border-white/12 bg-white/[0.04] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      className="h-4 w-4"
                      style={{ color: hasCfAccess ? '#34d399' : 'var(--accent-text)' }}
                    />
                    <h3 className="text-sm font-semibold text-white">Cloudflare Access</h3>
                  </div>
                  {hasCfAccess && (
                    <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                      Active
                    </span>
                  )}
                </div>

                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  Save your Cloudflare Zero Trust Service Token locally so pairing QR codes and
                  10-character codes configure iPhone automatically. Never synced as clip data.
                </p>

                {!editingCf ? (
                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
                    {hasCfAccess ? (
                      <span className="truncate font-mono text-[11px] text-zinc-300">
                        ID: {cfAccess!.clientId.slice(0, 14)}…
                      </span>
                    ) : (
                      <span className="text-xs text-zinc-500">Not configured</span>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingCf(true)}
                        className="rounded-xl border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/[0.12]"
                      >
                        {hasCfAccess ? 'Update Token' : 'Add Service Token'}
                      </button>
                      {hasCfAccess && (
                        <button
                          type="button"
                          onClick={() => {
                            onSaveCfAccess(null);
                            setCfIdDraft('');
                            setCfSecretDraft('');
                          }}
                          className="rounded-xl border border-rose-500/30 bg-rose-500/12 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSaveCf} className="mt-3.5 space-y-2.5">
                    <div>
                      <label
                        htmlFor="settings-cf-id"
                        className="mb-1 block text-[11px] font-medium text-zinc-400"
                      >
                        CF-Access-Client-Id
                      </label>
                      <input
                        id="settings-cf-id"
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        value={cfIdDraft}
                        onChange={(e) => setCfIdDraft(e.target.value)}
                        placeholder="xxxxxxxxxxxxxxxx.access"
                        className="w-full rounded-xl border border-white/10 bg-black/55 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-[var(--accent-border)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="settings-cf-secret"
                        className="mb-1 block text-[11px] font-medium text-zinc-400"
                      >
                        CF-Access-Client-Secret
                      </label>
                      <input
                        id="settings-cf-secret"
                        type="password"
                        autoComplete="off"
                        value={cfSecretDraft}
                        onChange={(e) => setCfSecretDraft(e.target.value)}
                        placeholder="Paste service token secret…"
                        className="w-full rounded-xl border border-white/10 bg-black/55 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-[var(--accent-border)] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingCf(false)}
                        className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/10"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={!cfIdDraft.trim() || !cfSecretDraft.trim()}
                        className="accent-btn rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40"
                      >
                        Save Token
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Rotate Vault Key */}
              <div className="rounded-2xl border border-amber-400/25 bg-amber-500/[0.06] p-4">
                <h3 className="text-sm font-semibold text-amber-100">Rotate Vault Key</h3>
                <p className="mt-1 text-xs leading-relaxed text-amber-200/75">
                  Generates a brand-new 256-bit AES-GCM key, re-encrypts your current clips, and
                  transfers ownership. Other paired devices will need to pair again with the new key.
                </p>

                {!confirmRotate ? (
                  <button
                    type="button"
                    onClick={() => setConfirmRotate(true)}
                    className="mt-3.5 inline-flex items-center gap-1.5 rounded-xl border border-amber-300/35 bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-50 hover:bg-amber-500/30"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Rotate Vault Key…
                  </button>
                ) : (
                  <div className="mt-3.5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={rotating}
                      onClick={async () => {
                        setRotating(true);
                        try {
                          await onRotateVaultKey();
                          setConfirmRotate(false);
                        } finally {
                          setRotating(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-semibold text-black hover:bg-amber-300 disabled:opacity-50"
                    >
                      {rotating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {rotating ? 'Re-encrypting vault…' : 'Confirm Key Rotation'}
                    </button>
                    <button
                      type="button"
                      disabled={rotating}
                      onClick={() => setConfirmRotate(false)}
                      className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-300 hover:bg-white/10"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Section 2: Retention */}
          {section === 'retention' && (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-zinc-400">
                Choose how long unpinned clips remain in your encrypted vault before automatic
                deletion. Pinned Vault clips never expire.
              </p>

              <div className="space-y-2">
                {TTL_PRESETS.map((preset) => {
                  const active = vaultSettings.defaultTtlMs === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={savingTtl}
                      onClick={async () => {
                        setSavingTtl(true);
                        try {
                          await onUpdateDefaultTtl(preset.value);
                        } finally {
                          setSavingTtl(false);
                        }
                      }}
                      className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition-all ${
                        active
                          ? 'accent-badge'
                          : 'border-white/10 bg-white/[0.04] text-zinc-200 hover:border-white/20 hover:bg-white/[0.08]'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-medium">{preset.label}</div>
                        <div className="text-xs opacity-75">{preset.description}</div>
                      </div>
                      <span
                        className={`h-4 w-4 rounded-full border-2 ${
                          active
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]'
                            : 'border-white/25'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section 3: Appearance */}
          {section === 'appearance' && (
            <div className="space-y-6">
              <div>
                <h3 className="mb-3 text-xs font-semibold tracking-wider text-zinc-400 uppercase">
                  OLED Accent Theme
                </h3>
                <div className="grid grid-cols-2 gap-2.5">
                  {ACCENT_IDS.map((id) => {
                    const theme = ACCENT_THEMES[id];
                    const active = accentId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onSetAccent(id)}
                        aria-pressed={active}
                        className={`flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-all ${
                          active
                            ? 'border-white/30 bg-white/[0.09]'
                            : 'border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.06]'
                        }`}
                        style={
                          active
                            ? {
                                borderColor: theme.border,
                                background: theme.surface,
                              }
                            : undefined
                        }
                      >
                        <span
                          className="h-5 w-5 shrink-0 rounded-full border border-white/25 shadow-sm"
                          style={{ backgroundColor: theme.primary }}
                        />
                        <span className="text-xs font-medium text-white">{theme.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Aurora Toggle */}
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5">
                <div className="flex items-center gap-3">
                  <Sparkles className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
                  <div>
                    <div className="text-sm font-medium text-white">Aurora Ambient Glow</div>
                    <div className="text-xs text-zinc-400">
                      Subtle drifting light behind the workspace (hidden on lightbox)
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={auroraEnabled}
                  aria-label="Toggle Aurora ambient glow"
                  onClick={() => onToggleAurora(!auroraEnabled)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                    auroraEnabled ? 'bg-[var(--accent-primary)]' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      auroraEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Desktop Notifications Toggle */}
              {onToggleDesktopNotifications && (
                <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5">
                  <div className="flex items-center gap-3">
                    <Bell className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
                    <div>
                      <div className="text-sm font-medium text-white">Desktop Notifications</div>
                      <div className="text-xs text-zinc-400">
                        Alert when a clip arrives from iPhone while this tab is hidden
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={desktopNotifications}
                    aria-label="Toggle desktop notifications"
                    onClick={() => void onToggleDesktopNotifications(!desktopNotifications)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                      desktopNotifications ? 'bg-[var(--accent-primary)]' : 'bg-white/15'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        desktopNotifications ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              )}

              {/* Image Upload Quality */}
              <div>
                <h3 className="mb-2.5 text-xs font-semibold tracking-wider text-zinc-400 uppercase">
                  Image Upload Quality
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    {
                      id: 'balanced' as const,
                      title: 'Balanced',
                      desc: 'Up to 1920px · faster sync',
                    },
                    {
                      id: 'high' as const,
                      title: 'High Quality',
                      desc: 'Up to 2560px · crisper detail',
                    },
                  ].map((opt) => {
                    const active = imageQuality === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onSetImageQuality(opt.id)}
                        className={`rounded-2xl border p-3 text-left transition-colors ${
                          active
                            ? 'accent-badge'
                            : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/20'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.title}</div>
                        <div className="mt-0.5 text-[11px] opacity-75">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Section 4: About & Data */}
          {section === 'data' && (
            <div className="space-y-5">
              <div className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-400">Vault ID</span>
                  <span className="font-mono text-zinc-200">{vaultId.slice(0, 12)}…</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-400">Relay Server</span>
                  <span className="truncate font-mono text-zinc-200">{serverUrl}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-400">Local IndexedDB Cache</span>
                  <span className="font-mono text-zinc-200">
                    {cacheStats.clipCount} clips · {formatBytes(cacheStats.blobBytes)}
                  </span>
                </div>
              </div>

              {/* Cloudflare R2 Storage Usage */}
              {storageStatus && (() => {
                const maxBytes = Math.max(1, storageStatus.maxBytes);
                const pct = Math.min(100, Math.max(0, (storageStatus.usedBytes / maxBytes) * 100));
                const barColor =
                  pct >= 92 ? '#f43f5e' : pct >= 80 ? '#f59e0b' : 'var(--accent-primary)';
                return (
                  <div
                    data-testid="r2-storage-card"
                    className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">Cloudflare R2 Storage</span>
                      {onRefreshStorage && (
                        <button
                          type="button"
                          disabled={storageLoading}
                          onClick={() => void onRefreshStorage()}
                          aria-label="Refresh R2 storage"
                          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3 w-3 ${storageLoading ? 'animate-spin' : ''}`} />
                          Refresh
                        </button>
                      )}
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(pct > 0 ? 2 : 0, pct)}%`, background: barColor }}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
                      <span>
                        {formatBytes(storageStatus.usedBytes)} / {formatBytes(storageStatus.maxBytes)}
                      </span>
                      <span>{pct < 0.1 && pct > 0 ? '<0.1' : pct.toFixed(1)}%</span>
                    </div>
                  </div>
                );
              })()}

              {/* Clear Unpinned Stream */}
              {onClearUnpinned && (
                <div className="rounded-2xl border border-amber-400/20 bg-amber-500/[0.06] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-amber-100">Clear Unpinned Stream</h3>
                    <span className="font-mono text-[11px] text-amber-200/80">
                      {unpinnedCount} {unpinnedCount === 1 ? 'clip' : 'clips'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-amber-200/70">
                    Deletes temporary stream clips &amp; screenshots across devices. Pinned Vault
                    snippets stay untouched.
                  </p>
                  {!confirmClearUnpinned ? (
                    <button
                      type="button"
                      disabled={unpinnedCount === 0 || clearingUnpinned}
                      onClick={() => setConfirmClearUnpinned(true)}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-amber-300/35 bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-50 hover:bg-amber-500/30 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear Unpinned ({unpinnedCount})
                    </button>
                  ) : (
                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={clearingUnpinned}
                        onClick={async () => {
                          setClearingUnpinned(true);
                          try {
                            await onClearUnpinned();
                            setConfirmClearUnpinned(false);
                          } finally {
                            setClearingUnpinned(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-semibold text-black hover:bg-amber-300 disabled:opacity-50"
                      >
                        {clearingUnpinned ? 'Clearing…' : 'Confirm Clear'}
                      </button>
                      <button
                        type="button"
                        disabled={clearingUnpinned}
                        onClick={() => setConfirmClearUnpinned(false)}
                        className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-300 hover:bg-white/10"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={clearingCache}
                onClick={async () => {
                  setClearingCache(true);
                  try {
                    await onClearCache();
                  } finally {
                    setClearingCache(false);
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.1] disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {clearingCache ? 'Clearing local cache…' : 'Clear Local Cache (Keep Vault Paired)'}
              </button>

              <div className="rounded-2xl border border-rose-500/25 bg-rose-500/[0.07] p-4">
                <h3 className="text-sm font-semibold text-rose-200">Sign Out &amp; Wipe Browser</h3>
                <p className="mt-1 text-xs leading-relaxed text-rose-200/75">
                  Removes your vault key, Cloudflare Access token, and cached clips from this
                  browser. Make sure you have your Recovery Key or another paired device first.
                </p>

                {!confirmWipe ? (
                  <button
                    type="button"
                    onClick={() => setConfirmWipe(true)}
                    className="mt-3.5 inline-flex items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-100 hover:bg-rose-500/30"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign Out &amp; Wipe…
                  </button>
                ) : (
                  <div className="mt-3.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void onSignOutAndWipe()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-400"
                    >
                      Confirm Wipe
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmWipe(false)}
                      className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-300 hover:bg-white/10"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
