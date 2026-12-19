import { create } from 'zustand';
import {
  blobAad,
  canonicalizeForDedup,
  DEFAULT_ACCENT_ID,
  decryptClipPayload,
  detectSmartContent,
  encryptClipPayload,
  generateClipId,
  generateVaultKey,
  getAccentTheme,
  getDefaultCryptoAdapter,
  OfflineMutationQueue,
  parsePairingCode,
  parseRecoveryKey,
  unwrapPairingPayload,
  wrapPairingPayload,
  XclipApiClient,
  XclipApiError,
  XclipRealtimeClient,
  type AccentId,
  type CfAccessCredentials,
  type CryptoAdapter,
  type DecryptedClipPayload,
  type DevicePlatform,
  type DeviceRecord,
  type LocalClip,
  type RealtimeStatus,
  type SyncEvent,
  type VaultSettings,
  type VaultStorageStatusResponse,
  type WireClip,
} from '@xclip/shared';
import type { ClipEditorInitial } from '../components/ClipEditorModal';
import type { ActivePairingSession } from '../components/PairModal';
import type { ToastItem } from '../components/ToastStack';
import type { WorkspaceTab } from '../components/TopBar';
import {
  idbClearCacheOnly,
  idbDeleteClips,
  idbDeleteKv,
  idbGetAllClips,
  idbGetBlob,
  idbGetCacheStats,
  idbGetKv,
  idbPutBlob,
  idbPutClips,
  idbReplaceAllClips,
  idbSetKv,
  idbWipeAll,
} from '../services/idb';
import {
  copyImageToClipboard,
  copyTextToClipboard,
  detectDesktopDeviceName,
} from '../utils/clipboard';
import {
  prepareImageForUpload,
  transcodeBlobToPng,
  type ImageQualityPreset,
} from '../utils/image';
import {
  buildZipArchive,
  extensionForMime,
  formatZipTimestamp,
  sanitizeImageFileName,
  triggerFileDownload,
  type ZipEntry,
} from '../utils/zip';

export interface StoredVaultCredentials {
  vaultKeyB64: string;
  vaultId: string;
  authSecret: string;
  encKeyB64: string;
  dedupKeyB64: string;
  deviceId: string;
  deviceToken: string;
  deviceName: string;
  serverUrl: string;
}

export interface StoredPreferences {
  accentId: AccentId;
  auroraEnabled: boolean;
  imageQuality: ImageQualityPreset;
  desktopNotifications: boolean;
}

export type AppLifecycleStatus = 'booting' | 'onboarding' | 'ready' | 'revoked';

const KV_CREDENTIALS = 'vault_credentials';
const KV_PREFERENCES = 'ui_preferences';
const KV_SETTINGS = 'vault_settings';
const KV_LAST_SYNC = 'last_sync_at';
const KV_QUEUE = 'offline_mutation_queue';
const KV_CF_ACCESS = 'cf_access';

function normalizeCfAccess(creds: CfAccessCredentials | null | undefined): CfAccessCredentials | null {
  if (!creds) return null;
  const clientId = creds.clientId.trim();
  const clientSecret = creds.clientSecret.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

const DEFAULT_PREFERENCES: StoredPreferences = {
  accentId: DEFAULT_ACCENT_ID,
  auroraEnabled: true,
  imageQuality: 'balanced',
  desktopNotifications: false,
};

const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  defaultTtlMs: 7 * 24 * 60 * 60 * 1000,
};

export function applyAccentThemeToRoot(accentId: AccentId): void {
  if (typeof document === 'undefined') return;
  const theme = getAccentTheme(accentId);
  const root = document.documentElement;
  root.style.setProperty('--accent-primary', theme.primary);
  root.style.setProperty('--accent-on-primary', theme.onPrimary);
  root.style.setProperty('--accent-text', theme.text);
  root.style.setProperty('--accent-surface', theme.surface);
  root.style.setProperty('--accent-surface-strong', theme.surfaceStrong);
  root.style.setProperty('--accent-border', theme.border);
  root.style.setProperty('--accent-glow', theme.glow);
  root.style.setProperty('--aurora-a', theme.aurora[0]);
  root.style.setProperty('--aurora-b', theme.aurora[1]);
  root.style.setProperty('--aurora-c', theme.aurora[2]);
}

function getDefaultServerUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://xclip.lol';
}

function detectDevicePlatform(): DevicePlatform {
  if (typeof navigator === 'undefined') return 'web';
  const ua = navigator.userAgent || '';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macos';
  if (/Linux/i.test(ua)) return 'linux';
  return 'web';
}

function sortClips(clips: LocalClip[]): LocalClip[] {
  return [...clips].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function filterVisibleClips(
  clips: readonly LocalClip[],
  activeTab: WorkspaceTab,
  selectedTag: string | null,
  searchQuery: string,
): LocalClip[] {
  const q = searchQuery.trim().toLowerCase();
  const tagTerms = q
    .split(/\s+/)
    .filter((token) => token.startsWith('#') && token.length > 1)
    .map((token) => token.slice(1));
  const plainQuery = q
    .split(/\s+/)
    .filter((token) => !token.startsWith('#'))
    .join(' ');

  return clips.filter((clip) => {
    if (activeTab === 'pinned' && !clip.pinned) return false;
    if (activeTab === 'images' && clip.kind !== 'image') return false;

    const tags = clip.payload?.tags ?? [];
    if (selectedTag && !tags.includes(selectedTag)) return false;

    if (tagTerms.length > 0) {
      for (const reqTag of tagTerms) {
        if (!tags.some((t) => t.toLowerCase().includes(reqTag))) return false;
      }
    }

    if (plainQuery) {
      const haystackParts = [
        clip.payload?.text ?? '',
        clip.payload?.title ?? '',
        tags.join(' '),
        clip.payload?.smartType ?? '',
        clip.payload?.smartMeta?.urlHost ?? '',
        clip.payload?.smartMeta?.otpCode ?? '',
        clip.payload?.smartMeta?.codeLang ?? '',
        clip.payload?.smartMeta?.colorHex ?? '',
        clip.payload?.image?.fileName ?? '',
        clip.kind,
        clip.burnAfterCopy ? 'burn sealed secret' : '',
      ];
      const haystack = haystackParts.join(' ').toLowerCase();
      if (!haystack.includes(plainQuery)) return false;
    }

    return true;
  });
}

export function extractTagCounts(clips: readonly LocalClip[]): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const clip of clips) {
    for (const tag of clip.payload?.tags ?? []) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

// Module-level runtime singletons (cleanly resettable in tests or on sign-out)
let cryptoAdapter: CryptoAdapter = getDefaultCryptoAdapter();
let apiClient: XclipApiClient | null = null;
let realtimeClient: XclipRealtimeClient | null = null;
let mutationQueue = new OfflineMutationQueue();
let lastSyncAt = 0;

const pendingDeletes = new Map<string, { clip: LocalClip; timer: ReturnType<typeof setTimeout> }>();
const objectUrlRegistry = new Map<string, string>();
const inFlightBlobFetches = new Map<string, Promise<Uint8Array>>();
let copyFlashTimer: ReturnType<typeof setTimeout> | null = null;
const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function setStoreCryptoAdapter(adapter: CryptoAdapter): void {
  cryptoAdapter = adapter;
}

export function setStoreApiClient(client: XclipApiClient | null): void {
  apiClient = client;
}

function revokeAllObjectUrls(): void {
  for (const url of objectUrlRegistry.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore in non-DOM environments
    }
  }
  objectUrlRegistry.clear();
  inFlightBlobFetches.clear();
}

function registerBlobUrl(key: string, mimeType: string, bytes: Uint8Array): string {
  const existing = objectUrlRegistry.get(key);
  if (existing) return existing;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  objectUrlRegistry.set(key, url);
  return url;
}

function clearPendingDeletes(): void {
  for (const entry of pendingDeletes.values()) {
    clearTimeout(entry.timer);
  }
  pendingDeletes.clear();
}

function isNetworkFailure(err: unknown): boolean {
  if (err instanceof XclipApiError) {
    return err.status >= 500 || err.status === 429;
  }
  return true;
}

export interface AppStoreState {
  status: AppLifecycleStatus;
  credentials: StoredVaultCredentials | null;
  cfAccess: CfAccessCredentials | null;
  clips: LocalClip[];
  devices: DeviceRecord[];
  devicesLoading: boolean;
  vaultSettings: VaultSettings;
  storageStatus: VaultStorageStatusResponse | null;
  storageLoading: boolean;
  connectionStatus: 'connected' | 'connecting' | 'reconnecting' | 'offline';
  queuedCount: number;
  unreadCount: number;
  accentId: AccentId;
  auroraEnabled: boolean;
  imageQuality: ImageQualityPreset;
  desktopNotifications: boolean;
  cacheStats: { clipCount: number; blobCount: number; blobBytes: number };

  // UI View State
  activeTab: WorkspaceTab;
  selectedTag: string | null;
  searchQuery: string;
  focusedIndex: number;
  recentlyCopiedId: string | null;
  thumbUrls: Record<string, string>;
  fullImageUrls: Record<string, string>;
  lightboxClipId: string | null;
  lightboxLoading: boolean;
  pairModalOpen: boolean;
  settingsOpen: boolean;
  shortcutsOpen: boolean;
  editorInitial: ClipEditorInitial | null;
  pairBannerDismissed: boolean;
  toasts: ToastItem[];
  installPromptEvent: BeforeInstallPromptEvent | null;

  // Actions
  bootstrap: () => Promise<void>;
  createNewVault: (options?: { bootstrapSecret?: string; cfAccess?: CfAccessCredentials | null }) => Promise<void>;
  pairWithCode: (rawCode: string, options?: { bootstrapSecret?: string; cfAccess?: CfAccessCredentials | null }) => Promise<void>;
  restoreFromRecoveryKey: (
    recoveryKey: string,
    options?: { bootstrapSecret?: string; cfAccess?: CfAccessCredentials | null },
  ) => Promise<void>;
  saveCfAccess: (creds: CfAccessCredentials | null) => void;
  syncClips: (full?: boolean) => Promise<void>;
  flushOfflineQueue: () => Promise<void>;

  captureText: (
    text: string,
    options?: { title?: string; tags?: string[]; pinned?: boolean; burnAfterCopy?: boolean },
  ) => Promise<void>;
  captureImage: (blob: Blob, fileName?: string) => Promise<void>;
  updateClip: (
    clipId: string,
    updates: { text?: string; title?: string; tags?: string[]; pinned?: boolean },
  ) => Promise<void>;
  togglePin: (clip: LocalClip) => Promise<void>;
  deleteClip: (clip: LocalClip) => void;
  undoDelete: (clipId: string, toastId?: string) => void;
  consumeBurnClip: (clip: LocalClip) => Promise<void>;
  copyClip: (clip: LocalClip) => void;
  copyFullClipText: (clip: LocalClip) => void;
  copyAllTextClips: (clips: LocalClip[]) => Promise<void>;
  downloadClipImage: (clip: LocalClip) => Promise<void>;
  downloadImagesZip: (clips: LocalClip[], onProgress?: (label: string) => void) => Promise<void>;
  batchTogglePin: (clips: LocalClip[]) => Promise<void>;
  batchDeleteClips: (clips: LocalClip[]) => void;

  ensureThumbUrl: (clip: LocalClip) => Promise<string | null>;
  openLightbox: (clip: LocalClip) => Promise<void>;
  closeLightbox: () => void;
  getImagePngBlob: (clip: LocalClip) => Promise<Blob>;

  generatePairingCode: () => Promise<ActivePairingSession>;
  loadDevices: () => Promise<void>;
  revokeDevice: (deviceId: string) => Promise<void>;
  rotateVaultKey: () => Promise<void>;
  updateDefaultTtl: (ttlMs: number | null) => Promise<void>;
  loadStorageStatus: () => Promise<void>;
  clearUnpinnedClips: () => Promise<void>;
  clearUnread: () => void;

  setAccent: (accentId: AccentId) => void;
  toggleAurora: (enabled: boolean) => void;
  setImageQuality: (quality: ImageQualityPreset) => void;
  setDesktopNotifications: (enabled: boolean) => Promise<void>;
  clearLocalCache: () => Promise<void>;
  signOutAndWipe: () => Promise<void>;
  handleDeviceRevoked: () => Promise<void>;
  acknowledgeRevoked: () => void;

  // UI Setters
  setActiveTab: (tab: WorkspaceTab) => void;
  setSelectedTag: (tag: string | null) => void;
  setSearchQuery: (query: string) => void;
  setFocusedIndex: (idx: number) => void;
  setPairModalOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setEditorInitial: (initial: ClipEditorInitial | null) => void;
  dismissPairBanner: () => void;
  pushToast: (
    message: string,
    tone?: ToastItem['tone'],
    options?: { durationMs?: number; undoClipId?: string },
  ) => string;
  dismissToast: (id: string) => void;
  setInstallPromptEvent: (event: BeforeInstallPromptEvent | null) => void;
  triggerInstallPwa: () => Promise<void>;
  refreshCacheStats: () => Promise<void>;
  disconnectRealtime: () => void;
}

export const useAppStore = create<AppStoreState>((set, get) => {
  async function persistQueue(): Promise<void> {
    set({ queuedCount: mutationQueue.size() });
    await idbSetKv(KV_QUEUE, mutationQueue.toJSON());
  }

  async function decryptWireClip(
    wire: WireClip,
    creds: StoredVaultCredentials,
  ): Promise<LocalClip> {
    const isSealed = Boolean(wire.sealed || (wire.burnAfterCopy && !wire.encPayload));
    if (isSealed || !wire.encPayload) {
      return {
        id: wire.id,
        kind: wire.kind,
        payload: null,
        encPayload: wire.encPayload,
        sealed: isSealed,
        dedupHmac: wire.dedupHmac,
        pinned: wire.pinned,
        burnAfterCopy: wire.burnAfterCopy,
        hasBlob: wire.hasBlob,
        blobReady: wire.blobReady,
        blobSize: wire.blobSize,
        thumbSize: wire.thumbSize,
        deviceId: wire.deviceId,
        createdAt: wire.createdAt,
        updatedAt: wire.updatedAt,
        expiresAt: wire.expiresAt,
      };
    }

    try {
      const payload = await decryptClipPayload(
        cryptoAdapter,
        creds.encKeyB64,
        creds.vaultId,
        wire.id,
        wire.encPayload,
      );
      return {
        id: wire.id,
        kind: wire.kind,
        payload,
        encPayload: wire.encPayload,
        sealed: false,
        dedupHmac: wire.dedupHmac,
        pinned: wire.pinned,
        burnAfterCopy: wire.burnAfterCopy,
        hasBlob: wire.hasBlob,
        blobReady: wire.blobReady,
        blobSize: wire.blobSize,
        thumbSize: wire.thumbSize,
        deviceId: wire.deviceId,
        createdAt: wire.createdAt,
        updatedAt: wire.updatedAt,
        expiresAt: wire.expiresAt,
      };
    } catch (err) {
      return {
        id: wire.id,
        kind: wire.kind,
        payload: null,
        encPayload: wire.encPayload,
        sealed: false,
        dedupHmac: wire.dedupHmac,
        pinned: wire.pinned,
        burnAfterCopy: wire.burnAfterCopy,
        hasBlob: wire.hasBlob,
        blobReady: wire.blobReady,
        blobSize: wire.blobSize,
        thumbSize: wire.thumbSize,
        deviceId: wire.deviceId,
        createdAt: wire.createdAt,
        updatedAt: wire.updatedAt,
        expiresAt: wire.expiresAt,
        decryptError: err instanceof Error ? err.message : 'Decryption failed',
      };
    }
  }

  function mapRealtimeStatus(status: RealtimeStatus): AppStoreState['connectionStatus'] {
    if (status === 'connected') return 'connected';
    if (status === 'connecting') return 'connecting';
    if (status === 'reconnecting') return 'reconnecting';
    return 'offline';
  }

  function attachRealtime(creds: StoredVaultCredentials): void {
    const cfAccess = normalizeCfAccess(get().cfAccess);
    realtimeClient?.disconnect();
    apiClient = new XclipApiClient({
      serverUrl: creds.serverUrl,
      vaultId: creds.vaultId,
      deviceToken: creds.deviceToken,
      cfAccess,
      onUnauthorized: () => {
        void get().handleDeviceRevoked();
      },
    });

    realtimeClient = new XclipRealtimeClient({
      api: apiClient,
      serverUrl: creds.serverUrl,
      vaultId: creds.vaultId,
      cfAccess,
      onStatusChange: (rtStatus) => {
        set({ connectionStatus: mapRealtimeStatus(rtStatus) });
      },
      onRevoked: () => {
        void get().handleDeviceRevoked();
      },
      onReconnected: () => {
        void get().flushOfflineQueue().then(() => get().syncClips(false));
      },
      onEvent: (event: SyncEvent) => {
        void handleSyncEvent(event);
      },
    });
    realtimeClient.connect();
  }

  async function handleSyncEvent(event: SyncEvent): Promise<void> {
    const creds = get().credentials;
    if (!creds) return;

    if (event.type === 'clip.created' || event.type === 'clip.updated') {
      if (pendingDeletes.has(event.clip.id)) return;
      const decoded = await decryptWireClip(event.clip, creds);
      set((state) => {
        const filtered = state.clips.filter((c) => c.id !== decoded.id);
        return { clips: sortClips([decoded, ...filtered]) };
      });
      await idbPutClips([decoded]);
      if (decoded.kind === 'image' && decoded.blobReady) {
        void get().ensureThumbUrl(decoded);
      }
      if (
        event.type === 'clip.created' &&
        event.clip.deviceId !== creds.deviceId &&
        typeof document !== 'undefined' &&
        document.hidden
      ) {
        set((state) => ({ unreadCount: state.unreadCount + 1 }));
        if (
          get().desktopNotifications &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted'
        ) {
          const body = decoded.sealed || decoded.burnAfterCopy
            ? 'Sealed burn-after-paste clip received'
            : decoded.kind === 'image'
              ? 'New encrypted image received'
              : decoded.payload?.smartType === 'otp' && decoded.payload?.smartMeta?.otpCode
                ? 'New 2FA verification code received'
                : (decoded.payload?.text ?? 'New encrypted clip').slice(0, 96);
          try {
            const notif = new Notification('New clip on xclip', {
              body,
              tag: 'xclip-incoming',
              silent: false,
            });
            notif.onclick = () => {
              window.focus();
              notif.close();
            };
          } catch {
            // Non-critical browser notification error
          }
        }
      }
      return;
    }

    if (event.type === 'clip.deleted') {
      set((state) => ({
        clips: state.clips.filter((c) => c.id !== event.id),
        lightboxClipId: state.lightboxClipId === event.id ? null : state.lightboxClipId,
      }));
      await idbDeleteClips([event.id]);
      return;
    }

    if (event.type === 'clips.purged') {
      const purgedSet = new Set(event.ids);
      set((state) => ({
        clips: state.clips.filter((c) => !purgedSet.has(c.id)),
      }));
      await idbDeleteClips(event.ids);
      return;
    }

    if (event.type === 'device.revoked') {
      if (event.deviceId === creds.deviceId) {
        await get().handleDeviceRevoked();
      } else {
        set((state) => ({
          devices: state.devices.filter((d) => d.id !== event.deviceId),
        }));
      }
      return;
    }

    if (event.type === 'settings.updated') {
      set({ vaultSettings: event.settings });
      await idbSetKv(KV_SETTINGS, event.settings);
    }
  }

  async function fetchAndDecryptBlob(
    clipId: string,
    variant: 'thumb' | 'full',
    mimeType: string,
  ): Promise<Uint8Array> {
    const cacheKey = `${clipId}:${variant}`;
    const cached = await idbGetBlob(clipId, variant);
    if (cached) {
      return new Uint8Array(cached.data);
    }

    const existingPromise = inFlightBlobFetches.get(cacheKey);
    if (existingPromise) return existingPromise;

    const creds = get().credentials;
    if (!creds || !apiClient) {
      throw new Error('Vault is not connected');
    }

    const task = (async () => {
      const encrypted = await apiClient!.downloadBlob(clipId, variant);
      const plaintext = await cryptoAdapter.decryptBytes(
        creds.encKeyB64,
        encrypted,
        blobAad(creds.vaultId, clipId, variant),
      );
      await idbPutBlob(clipId, variant, mimeType, plaintext);
      return plaintext;
    })();

    inFlightBlobFetches.set(cacheKey, task);
    try {
      return await task;
    } finally {
      inFlightBlobFetches.delete(cacheKey);
    }
  }

  function triggerCopyFlash(clipId: string): void {
    if (copyFlashTimer) clearTimeout(copyFlashTimer);
    set({ recentlyCopiedId: clipId });
    copyFlashTimer = setTimeout(() => {
      set((s) => (s.recentlyCopiedId === clipId ? { recentlyCopiedId: null } : s));
    }, 750);
  }

  async function finalizeVaultSetup(
    vaultKeyB64: string,
    serverUrl: string,
    options?: { bootstrapSecret?: string; cfAccess?: CfAccessCredentials | null },
  ): Promise<void> {
    const derived = await cryptoAdapter.deriveVaultKeys(vaultKeyB64);
    const deviceName = detectDesktopDeviceName();
    const platform = detectDevicePlatform();
    const resolvedCfAccess =
      options?.cfAccess !== undefined ? normalizeCfAccess(options.cfAccess) : normalizeCfAccess(get().cfAccess);

    const tempApi = new XclipApiClient({ serverUrl, cfAccess: resolvedCfAccess });
    const reg = await tempApi.registerDevice(derived.vaultId, {
      authSecret: derived.authSecret,
      name: deviceName,
      platform,
      ...(options?.bootstrapSecret?.trim() ? { bootstrapSecret: options.bootstrapSecret.trim() } : {}),
    });

    const creds: StoredVaultCredentials = {
      vaultKeyB64,
      vaultId: derived.vaultId,
      authSecret: derived.authSecret,
      encKeyB64: derived.encKeyB64,
      dedupKeyB64: derived.dedupKeyB64,
      deviceId: reg.device.id,
      deviceToken: reg.deviceToken,
      deviceName: reg.device.name,
      serverUrl,
    };

    lastSyncAt = 0;
    mutationQueue.clear();
    await idbSetKv(KV_CREDENTIALS, creds);
    await idbSetKv(KV_SETTINGS, reg.settings);
    await idbSetKv(KV_LAST_SYNC, 0);
    await idbSetKv(KV_QUEUE, []);
    if (resolvedCfAccess) {
      await idbSetKv(KV_CF_ACCESS, resolvedCfAccess);
    } else if (options?.cfAccess === null) {
      await idbDeleteKv(KV_CF_ACCESS);
    }

    set({
      credentials: creds,
      cfAccess: resolvedCfAccess,
      vaultSettings: reg.settings,
      devices: [reg.device],
      clips: [],
      status: 'ready',
      queuedCount: 0,
      pairBannerDismissed: false,
    });

    attachRealtime(creds);
    await Promise.all([get().syncClips(true), get().loadDevices()]);
    await get().refreshCacheStats();
  }

  return {
    status: 'booting',
    credentials: null,
    cfAccess: null,
    clips: [],
    devices: [],
    devicesLoading: false,
    vaultSettings: DEFAULT_VAULT_SETTINGS,
    storageStatus: null,
    storageLoading: false,
    connectionStatus: 'offline',
    queuedCount: 0,
    unreadCount: 0,
    accentId: DEFAULT_PREFERENCES.accentId,
    auroraEnabled: DEFAULT_PREFERENCES.auroraEnabled,
    imageQuality: DEFAULT_PREFERENCES.imageQuality,
    desktopNotifications: DEFAULT_PREFERENCES.desktopNotifications,
    cacheStats: { clipCount: 0, blobCount: 0, blobBytes: 0 },

    activeTab: 'stream',
    selectedTag: null,
    searchQuery: '',
    focusedIndex: 0,
    recentlyCopiedId: null,
    thumbUrls: {},
    fullImageUrls: {},
    lightboxClipId: null,
    lightboxLoading: false,
    pairModalOpen: false,
    settingsOpen: false,
    shortcutsOpen: false,
    editorInitial: null,
    pairBannerDismissed: false,
    toasts: [],
    installPromptEvent: null,

    bootstrap: async () => {
      const prefs = (await idbGetKv<StoredPreferences>(KV_PREFERENCES)) ?? DEFAULT_PREFERENCES;
      applyAccentThemeToRoot(prefs.accentId);
      set({
        accentId: prefs.accentId,
        auroraEnabled: prefs.auroraEnabled,
        imageQuality: prefs.imageQuality,
        desktopNotifications: Boolean(prefs.desktopNotifications),
      });

      const [creds, savedCfAccess] = await Promise.all([
        idbGetKv<StoredVaultCredentials>(KV_CREDENTIALS),
        idbGetKv<CfAccessCredentials>(KV_CF_ACCESS),
      ]);
      const cfAccess = normalizeCfAccess(savedCfAccess);
      set({ cfAccess });
      if (!creds) {
        set({ status: 'onboarding' });
        return;
      }

      const [cachedClips, cachedSettings, savedQueue, savedSyncAt, stats] = await Promise.all([
        idbGetAllClips<LocalClip>(),
        idbGetKv<VaultSettings>(KV_SETTINGS),
        idbGetKv<unknown>(KV_QUEUE),
        idbGetKv<number>(KV_LAST_SYNC),
        idbGetCacheStats(),
      ]);

      mutationQueue = OfflineMutationQueue.fromJSON(savedQueue);
      lastSyncAt = savedSyncAt ?? 0;

      set({
        credentials: creds,
        clips: sortClips(cachedClips),
        vaultSettings: cachedSettings ?? DEFAULT_VAULT_SETTINGS,
        queuedCount: mutationQueue.size(),
        cacheStats: stats,
        status: 'ready',
      });

      attachRealtime(creds);
      void get().flushOfflineQueue().then(() => get().syncClips(false));
      void get().loadDevices();
    },

    createNewVault: async (options) => {
      const vaultKeyB64 = await generateVaultKey(cryptoAdapter);
      await finalizeVaultSetup(vaultKeyB64, getDefaultServerUrl(), options);
      get().pushToast('Encrypted vault created', 'success');
    },

    pairWithCode: async (rawCode: string, options) => {
      const parts = parsePairingCode(rawCode);
      const serverUrl = getDefaultServerUrl();
      const initialCfAccess =
        options?.cfAccess !== undefined
          ? normalizeCfAccess(options.cfAccess)
          : normalizeCfAccess(get().cfAccess);
      const tempApi = new XclipApiClient({ serverUrl, cfAccess: initialCfAccess });

      const saltRes = await tempApi.getPairingSalt(parts.slotId);
      const derivedPair = await cryptoAdapter.pbkdf2PairingDerive(parts.pin, saltRes.saltB64);

      try {
        const claimRes = await tempApi.claimPairing(parts.slotId, {
          claimVerifierB64: derivedPair.claimVerifierB64,
        });
        const unwrapped = await unwrapPairingPayload(
          cryptoAdapter,
          claimRes.wrappedPayload,
          parts.slotId,
          derivedPair.wrapKeyB64,
        );
        const transferredCfAccess =
          unwrapped.cfAccessClientId && unwrapped.cfAccessClientSecret
            ? {
                clientId: unwrapped.cfAccessClientId,
                clientSecret: unwrapped.cfAccessClientSecret,
              }
            : initialCfAccess;
        await finalizeVaultSetup(unwrapped.vaultKeyB64, unwrapped.serverUrl ?? serverUrl, {
          bootstrapSecret: options?.bootstrapSecret,
          cfAccess: transferredCfAccess,
        });
        get().pushToast('Browser paired to your vault', 'success');
      } catch (err) {
        if (err instanceof XclipApiError && err.code === 'INVALID_CODE') {
          const left = err.attemptsLeft;
          throw new Error(
            left !== undefined
              ? `Incorrect code (${left} ${left === 1 ? 'attempt' : 'attempts'} left)`
              : 'Incorrect pairing code',
          );
        }
        if (err instanceof XclipApiError && err.code === 'PAIRING_BURNED') {
          throw new Error('Pairing code burned after 3 failed attempts. Generate a new code.');
        }
        throw err;
      }
    },

    restoreFromRecoveryKey: async (recoveryKey: string, options) => {
      const vaultKeyB64 = parseRecoveryKey(recoveryKey);
      await finalizeVaultSetup(vaultKeyB64, getDefaultServerUrl(), options);
      get().pushToast('Vault restored from recovery key', 'success');
    },

    saveCfAccess: (rawCreds) => {
      const next = normalizeCfAccess(rawCreds);
      set({ cfAccess: next });
      apiClient?.setCfAccess(next);
      realtimeClient?.setCfAccess(next);
      if (next) {
        void idbSetKv(KV_CF_ACCESS, next);
        get().pushToast('Cloudflare Access token saved & included in QR', 'success');
      } else {
        void idbDeleteKv(KV_CF_ACCESS);
        get().pushToast('Cloudflare Access token removed', 'default');
      }
    },

    syncClips: async (full = false) => {
      const creds = get().credentials;
      if (!creds || !apiClient) return;

      try {
        const since = full || lastSyncAt <= 0 ? undefined : lastSyncAt;
        const res = await apiClient.listClips(since);
        const decoded = await Promise.all(
          res.clips
            .filter((c) => !pendingDeletes.has(c.id))
            .map((wire) => decryptWireClip(wire, creds)),
        );

        const tombstonedIds = new Set(res.tombstones.map((t) => t.clipId));

        set((state) => {
          const byId = new Map<string, LocalClip>();
          if (!full) {
            for (const existing of state.clips) {
              if (!tombstonedIds.has(existing.id)) {
                byId.set(existing.id, existing);
              }
            }
          }
          for (const clip of decoded) {
            if (!tombstonedIds.has(clip.id)) {
              byId.set(clip.id, clip);
            }
          }
          return {
            clips: sortClips(Array.from(byId.values())),
            vaultSettings: res.settings,
          };
        });

        lastSyncAt = res.serverTime;
        await idbSetKv(KV_LAST_SYNC, lastSyncAt);
        await idbSetKv(KV_SETTINGS, res.settings);
        if (full) {
          await idbReplaceAllClips(get().clips);
        } else {
          if (decoded.length > 0) await idbPutClips(decoded);
          if (tombstonedIds.size > 0) await idbDeleteClips(Array.from(tombstonedIds));
        }
        await get().refreshCacheStats();
      } catch {
        // Offline or transient failure: local IDB cache remains available
      }
    },

    flushOfflineQueue: async () => {
      const creds = get().credentials;
      if (!creds || !apiClient || mutationQueue.size() === 0) return;

      const result = await mutationQueue.flush(apiClient, {
        onDeduplicated: async ({ localClipId, existingClip }) => {
          const decoded = await decryptWireClip(existingClip, creds);
          set((state) => ({
            clips: sortClips([
              decoded,
              ...state.clips.filter((c) => c.id !== localClipId && c.id !== decoded.id),
            ]),
          }));
          await idbDeleteClips([localClipId]);
          await idbPutClips([decoded]);
        },
        onSynced: (mut) => {
          if (mut.kind === 'create' || mut.kind === 'patch') {
            set((state) => ({
              clips: state.clips.map((c) =>
                c.id === mut.clipId ? { ...c, pendingSync: false } : c,
              ),
            }));
          }
        },
      });

      await persistQueue();
      if (result.succeeded > 0) {
        await idbPutClips(get().clips);
      }
    },

    captureText: async (rawText, options = {}) => {
      const creds = get().credentials;
      if (!creds) return;
      const text = rawText;
      if (!text.trim()) return;

      const now = Date.now();
      const clipId = await generateClipId(cryptoAdapter);
      const burnAfterCopy = Boolean(options.burnAfterCopy);
      const pinned = burnAfterCopy ? false : Boolean(options.pinned);
      const { smartType, smartMeta } = detectSmartContent(text);

      const payload: DecryptedClipPayload = {
        v: 1,
        kind: 'text',
        text,
        ...(options.title ? { title: options.title } : {}),
        ...(options.tags && options.tags.length > 0 ? { tags: options.tags } : {}),
        smartType,
        smartMeta,
      };

      const encPayload = await encryptClipPayload(
        cryptoAdapter,
        creds.encKeyB64,
        creds.vaultId,
        clipId,
        payload,
      );

      // Compute blind dedup HMAC ONLY for unpinned non-burn text clips
      const dedupHmac =
        !pinned && !burnAfterCopy
          ? await cryptoAdapter.hmacDedup(creds.dedupKeyB64, canonicalizeForDedup(text))
          : null;

      const ttlMs = burnAfterCopy
        ? 15 * 60 * 1000
        : pinned
          ? null
          : get().vaultSettings.defaultTtlMs;

      const optimistic: LocalClip = {
        id: clipId,
        kind: 'text',
        payload: burnAfterCopy ? null : payload,
        encPayload: burnAfterCopy ? null : encPayload,
        sealed: burnAfterCopy,
        dedupHmac,
        pinned,
        burnAfterCopy,
        hasBlob: false,
        blobReady: false,
        blobSize: null,
        thumbSize: null,
        deviceId: creds.deviceId,
        createdAt: now,
        updatedAt: now,
        expiresAt: ttlMs ? now + ttlMs : null,
        pendingSync: true,
      };

      set((state) => ({
        clips: sortClips([optimistic, ...state.clips]),
        focusedIndex: 0,
      }));
      await idbPutClips([optimistic]);

      const reqBody = {
        id: clipId,
        kind: 'text' as const,
        encPayload,
        dedupHmac,
        pinned,
        burnAfterCopy,
        hasBlob: false,
        ttlMs,
      };

      if (!apiClient) return;

      try {
        const res = await apiClient.createClip(reqBody);
        const serverClip = await decryptWireClip(res.clip, creds);
        set((state) => ({
          clips: sortClips([
            serverClip,
            ...state.clips.filter((c) => c.id !== clipId && c.id !== serverClip.id),
          ]),
        }));
        if (res.deduplicated && serverClip.id !== clipId) {
          await idbDeleteClips([clipId]);
          get().pushToast('Clip bumped to top (deduplicated)', 'default');
        } else {
          get().pushToast(
            burnAfterCopy ? 'Sealed burn clip encrypted' : 'Clip encrypted & synced',
            burnAfterCopy ? 'warning' : 'success',
          );
        }
        await idbPutClips([serverClip]);
        await get().refreshCacheStats();
      } catch (err) {
        if (isNetworkFailure(err)) {
          mutationQueue.enqueueCreate(clipId, reqBody);
          await persistQueue();
          get().pushToast('Saved offline · queued to sync', 'default');
        } else {
          set((state) => ({ clips: state.clips.filter((c) => c.id !== clipId) }));
          await idbDeleteClips([clipId]);
          get().pushToast(err instanceof Error ? err.message : 'Failed to save clip', 'error');
        }
      }
    },

    captureImage: async (blob, fileName) => {
      const creds = get().credentials;
      if (!creds || !apiClient) return;

      let clipId = '';
      try {
        const prepared = await prepareImageForUpload(blob, get().imageQuality);
        clipId = await generateClipId(cryptoAdapter);
        const now = Date.now();

        const [encThumb, encFull] = await Promise.all([
          cryptoAdapter.encryptBytes(
            creds.encKeyB64,
            prepared.thumbBytes,
            blobAad(creds.vaultId, clipId, 'thumb'),
          ),
          cryptoAdapter.encryptBytes(
            creds.encKeyB64,
            prepared.fullBytes,
            blobAad(creds.vaultId, clipId, 'full'),
          ),
        ]);

        // Cache decrypted copies immediately for instant preview & copy
        await Promise.all([
          idbPutBlob(clipId, 'thumb', 'image/jpeg', prepared.thumbBytes),
          idbPutBlob(clipId, 'full', prepared.mimeType, prepared.fullBytes),
        ]);

        const thumbUrl = registerBlobUrl(`${clipId}:thumb`, 'image/jpeg', prepared.thumbBytes);
        const fullUrl = registerBlobUrl(`${clipId}:full`, prepared.mimeType, prepared.fullBytes);

        const payload: DecryptedClipPayload = {
          v: 1,
          kind: 'image',
          image: {
            mimeType: prepared.mimeType,
            width: prepared.width,
            height: prepared.height,
            byteSize: prepared.byteSize,
            thumbByteSize: prepared.thumbByteSize,
            thumbMimeType: 'image/jpeg',
            downscaled: prepared.downscaled,
            ...(fileName ? { fileName } : {}),
          },
        };

        const encPayload = await encryptClipPayload(
          cryptoAdapter,
          creds.encKeyB64,
          creds.vaultId,
          clipId,
          payload,
        );

        const ttlMs = get().vaultSettings.defaultTtlMs;
        const optimistic: LocalClip = {
          id: clipId,
          kind: 'image',
          payload,
          encPayload,
          sealed: false,
          pinned: false,
          burnAfterCopy: false,
          hasBlob: true,
          blobReady: false,
          blobSize: prepared.byteSize,
          thumbSize: prepared.thumbByteSize,
          deviceId: creds.deviceId,
          createdAt: now,
          updatedAt: now,
          expiresAt: ttlMs ? now + ttlMs : null,
          pendingSync: true,
        };

        set((state) => ({
          clips: sortClips([optimistic, ...state.clips]),
          thumbUrls: { ...state.thumbUrls, [clipId]: thumbUrl },
          fullImageUrls: { ...state.fullImageUrls, [clipId]: fullUrl },
          focusedIndex: 0,
        }));
        await idbPutClips([optimistic]);

        // STEP 1: Create clip metadata FIRST (required before uploading R2 blobs!)
        const created = await apiClient.createClip({
          id: clipId,
          kind: 'image',
          encPayload,
          hasBlob: true,
          ttlMs,
        });

        // STEP 2: Upload encrypted thumbnail, then encrypted full image
        await apiClient.uploadBlob(created.clip.id, 'thumb', encThumb);
        const uploadFullRes = await apiClient.uploadBlob(created.clip.id, 'full', encFull);

        const finalized: LocalClip = {
          ...optimistic,
          id: created.clip.id,
          createdAt: created.clip.createdAt,
          updatedAt: created.clip.updatedAt,
          expiresAt: created.clip.expiresAt,
          blobReady: uploadFullRes.blobReady,
          blobSize: uploadFullRes.size,
          pendingSync: false,
        };

        set((state) => ({
          clips: sortClips([finalized, ...state.clips.filter((c) => c.id !== finalized.id)]),
        }));
        await idbPutClips([finalized]);
        await get().refreshCacheStats();
        get().pushToast('Image encrypted & synced', 'success');
      } catch (err) {
        if (clipId) {
          set((state) => ({ clips: state.clips.filter((c) => c.id !== clipId) }));
          await idbDeleteClips([clipId]);
        }
        const message =
          err instanceof XclipApiError && err.status === 507
            ? 'Vault R2 5 GB storage cap reached — delete older images first'
            : err instanceof Error
              ? err.message
              : 'Image upload failed';
        get().pushToast(message, 'error');
      }
    },

    updateClip: async (clipId, updates) => {
      const creds = get().credentials;
      const existing = get().clips.find((c) => c.id === clipId);
      if (!creds || !existing || existing.sealed) return;

      const basePayload: DecryptedClipPayload = existing.payload ?? {
        v: 1,
        kind: existing.kind,
      };

      const nextText = updates.text !== undefined ? updates.text : basePayload.text;
      const smart =
        existing.kind === 'text' && nextText !== undefined
          ? detectSmartContent(nextText)
          : { smartType: basePayload.smartType, smartMeta: basePayload.smartMeta };

      const nextPayload: DecryptedClipPayload = {
        ...basePayload,
        ...(nextText !== undefined ? { text: nextText } : {}),
        ...(updates.title !== undefined ? { title: updates.title || undefined } : {}),
        ...(updates.tags !== undefined ? { tags: updates.tags } : {}),
        smartType: smart.smartType,
        smartMeta: smart.smartMeta,
      };

      const encPayload = await encryptClipPayload(
        cryptoAdapter,
        creds.encKeyB64,
        creds.vaultId,
        clipId,
        nextPayload,
      );

      const nextPinned = updates.pinned !== undefined ? updates.pinned : existing.pinned;
      const dedupHmac =
        existing.kind === 'text' && !nextPinned && nextText
          ? await cryptoAdapter.hmacDedup(creds.dedupKeyB64, canonicalizeForDedup(nextText))
          : null;

      const now = Date.now();
      const updatedLocal: LocalClip = {
        ...existing,
        payload: nextPayload,
        encPayload,
        dedupHmac,
        pinned: nextPinned,
        updatedAt: now,
        expiresAt: nextPinned ? null : existing.expiresAt,
        pendingSync: true,
      };

      set((state) => ({
        clips: sortClips([updatedLocal, ...state.clips.filter((c) => c.id !== clipId)]),
      }));
      await idbPutClips([updatedLocal]);

      const patchBody = {
        encPayload,
        dedupHmac,
        pinned: nextPinned,
      };

      if (!apiClient) return;

      try {
        const res = await apiClient.patchClip(clipId, patchBody);
        const decoded = await decryptWireClip(res.clip, creds);
        set((state) => ({
          clips: sortClips([decoded, ...state.clips.filter((c) => c.id !== clipId)]),
        }));
        await idbPutClips([decoded]);
        get().pushToast('Clip updated', 'success');
      } catch (err) {
        if (isNetworkFailure(err)) {
          mutationQueue.enqueuePatch(clipId, patchBody);
          await persistQueue();
          get().pushToast('Edit queued offline', 'default');
        } else {
          get().pushToast(err instanceof Error ? err.message : 'Failed to update clip', 'error');
        }
      }
    },

    togglePin: async (clip) => {
      if (clip.burnAfterCopy || clip.sealed) return;
      const nextPinned = !clip.pinned;
      const creds = get().credentials;
      if (!creds) return;

      const updated: LocalClip = {
        ...clip,
        pinned: nextPinned,
        expiresAt: nextPinned ? null : clip.expiresAt,
        pendingSync: true,
      };

      set((state) => ({
        clips: state.clips.map((c) => (c.id === clip.id ? updated : c)),
      }));
      await idbPutClips([updated]);

      if (!apiClient) return;

      try {
        const res = await apiClient.patchClip(clip.id, { pinned: nextPinned });
        const decoded = await decryptWireClip(res.clip, creds);
        set((state) => ({
          clips: state.clips.map((c) => (c.id === clip.id ? decoded : c)),
        }));
        await idbPutClips([decoded]);
        get().pushToast(nextPinned ? 'Pinned to Vault' : 'Unpinned clip', 'success');
      } catch (err) {
        if (isNetworkFailure(err)) {
          mutationQueue.enqueuePatch(clip.id, { pinned: nextPinned });
          await persistQueue();
        } else {
          set((state) => ({
            clips: state.clips.map((c) => (c.id === clip.id ? clip : c)),
          }));
          get().pushToast('Failed to update pin state', 'error');
        }
      }
    },

    deleteClip: (clip) => {
      // Cancel any existing pending delete for the same clip
      const prev = pendingDeletes.get(clip.id);
      if (prev) clearTimeout(prev.timer);

      set((state) => ({
        clips: state.clips.filter((c) => c.id !== clip.id),
        lightboxClipId: state.lightboxClipId === clip.id ? null : state.lightboxClipId,
      }));

      const timer = setTimeout(() => {
        pendingDeletes.delete(clip.id);
        void (async () => {
          await idbDeleteClips([clip.id]);
          if (!apiClient) return;
          try {
            await apiClient.deleteClip(clip.id);
          } catch (err) {
            if (isNetworkFailure(err)) {
              mutationQueue.enqueueDelete(clip.id);
              await persistQueue();
            }
          }
          await get().refreshCacheStats();
        })();
      }, 5_000);

      pendingDeletes.set(clip.id, { clip, timer });
      get().pushToast('Clip deleted', 'default', { durationMs: 5_000, undoClipId: clip.id });
    },

    undoDelete: (clipId, toastId) => {
      const pending = pendingDeletes.get(clipId);
      if (pending) {
        clearTimeout(pending.timer);
        pendingDeletes.delete(clipId);
        set((state) => ({
          clips: sortClips([pending.clip, ...state.clips.filter((c) => c.id !== clipId)]),
        }));
      }
      if (toastId) {
        get().dismissToast(toastId);
      }
      get().pushToast('Delete undone', 'success', { durationMs: 2_000 });
    },

    consumeBurnClip: async (clip) => {
      const creds = get().credentials;
      if (!creds || !apiClient) return;

      try {
        const res = await apiClient.consumeClip(clip.id);
        const decoded = await decryptClipPayload(
          cryptoAdapter,
          creds.encKeyB64,
          creds.vaultId,
          clip.id,
          res.encPayload,
        );

        const textToCopy =
          decoded.smartType === 'otp' && decoded.smartMeta?.otpCode
            ? decoded.smartMeta.otpCode
            : decoded.text ?? '';

        await copyTextToClipboard(textToCopy);
        set((state) => ({ clips: state.clips.filter((c) => c.id !== clip.id) }));
        await idbDeleteClips([clip.id]);
        get().pushToast('Copied & burned across all devices', 'warning', { durationMs: 3_500 });
      } catch (err) {
        if (err instanceof XclipApiError && err.status === 410) {
          set((state) => ({ clips: state.clips.filter((c) => c.id !== clip.id) }));
          await idbDeleteClips([clip.id]);
          get().pushToast('This burn clip was already consumed', 'warning');
          return;
        }
        get().pushToast(
          err instanceof Error ? err.message : 'Failed to consume burn clip',
          'error',
        );
      }
    },

    copyClip: (clip) => {
      if (clip.sealed || clip.burnAfterCopy) {
        void get().consumeBurnClip(clip);
        return;
      }

      if (clip.kind === 'image') {
        // CRITICAL: synchronous call inside user gesture so Chrome/Edge never rejects!
        copyImageToClipboard(() => get().getImagePngBlob(clip))
          .then(() => {
            triggerCopyFlash(clip.id);
            get().pushToast('Image copied to clipboard', 'success', { durationMs: 2_200 });
          })
          .catch((err) => {
            get().pushToast(
              err instanceof Error ? err.message : 'Could not copy image to clipboard',
              'error',
            );
          });
        return;
      }

      const payload = clip.payload;
      if (!payload) return;

      const isOtp = payload.smartType === 'otp' && Boolean(payload.smartMeta?.otpCode);
      const value = isOtp ? payload.smartMeta!.otpCode! : payload.text ?? '';
      if (!value) return;

      void copyTextToClipboard(value)
        .then(() => {
          triggerCopyFlash(clip.id);
          get().pushToast(
            isOtp ? `Copied code ${value}` : 'Copied to clipboard',
            'success',
            { durationMs: 2_000 },
          );
        })
        .catch((err) => {
          get().pushToast(err instanceof Error ? err.message : 'Copy failed', 'error');
        });
    },

    copyFullClipText: (clip) => {
      const text = clip.payload?.text;
      if (!text) return;
      void copyTextToClipboard(text).then(() => {
        triggerCopyFlash(clip.id);
        get().pushToast('Copied full message', 'success', { durationMs: 2_000 });
      });
    },

    copyAllTextClips: async (targetClips) => {
      const items: string[] = [];
      for (const clip of targetClips) {
        if (clip.kind !== 'text' || clip.burnAfterCopy || clip.sealed) continue;
        const text = clip.payload?.text;
        if (text && text.length > 0) items.push(text);
      }
      if (items.length === 0) {
        get().pushToast('No copyable text clips in selection', 'warning');
        return;
      }
      try {
        await copyTextToClipboard(items.join('\n\n'));
        get().pushToast(
          `Copied ${items.length} ${items.length === 1 ? 'clip' : 'clips'}`,
          'success',
          { durationMs: 2_400 },
        );
      } catch (err) {
        get().pushToast(err instanceof Error ? err.message : 'Copy failed', 'error');
      }
    },

    downloadClipImage: async (clip) => {
      if (clip.kind !== 'image' || !clip.blobReady) return;
      try {
        const mime = clip.payload?.image?.mimeType ?? 'image/png';
        const bytes = await fetchAndDecryptBlob(clip.id, 'full', mime);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy], { type: mime });
        const rawBase = (clip.payload?.title || clip.payload?.image?.fileName || 'xclip-image')
          .replace(/\.[^./\\]+$/, '')
          .replace(/[^a-zA-Z0-9_-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48);
        const fileName = `${rawBase || 'xclip-image'}.${extensionForMime(mime)}`;
        triggerFileDownload(blob, fileName);
        get().pushToast(`Downloaded ${fileName}`, 'success', { durationMs: 2_200 });
      } catch (err) {
        get().pushToast(err instanceof Error ? err.message : 'Download failed', 'error');
      }
    },

    downloadImagesZip: async (targetClips, onProgress) => {
      const images = targetClips.filter((c) => c.kind === 'image' && c.blobReady);
      if (images.length === 0) {
        get().pushToast('No synced images to download', 'warning');
        return;
      }

      try {
        const entries: ZipEntry[] = [];
        const concurrency = 4;
        let completed = 0;

        for (let i = 0; i < images.length; i += concurrency) {
          const chunk = images.slice(i, i + concurrency);
          const results = await Promise.all(
            chunk.map(async (clip, offset) => {
              const idx = i + offset;
              const mime = clip.payload?.image?.mimeType ?? 'image/png';
              const data = await fetchAndDecryptBlob(clip.id, 'full', mime);
              completed += 1;
              onProgress?.(`Packing ${completed}/${images.length}…`);
              return {
                name: sanitizeImageFileName(
                  clip.payload?.title || clip.payload?.image?.fileName,
                  idx,
                  mime,
                ),
                data,
                modifiedAt: new Date(clip.updatedAt),
              } satisfies ZipEntry;
            }),
          );
          entries.push(...results);
        }

        const zipBytes = buildZipArchive(entries);
        const zipCopy = new Uint8Array(zipBytes.byteLength);
        zipCopy.set(zipBytes);
        const zipName = `xclip-images-${formatZipTimestamp()}.zip`;
        triggerFileDownload(new Blob([zipCopy], { type: 'application/zip' }), zipName);
        get().pushToast(
          `Downloaded ${entries.length} ${entries.length === 1 ? 'image' : 'images'} as ${zipName}`,
          'success',
          { durationMs: 3_000 },
        );
      } catch (err) {
        get().pushToast(err instanceof Error ? err.message : 'ZIP download failed', 'error');
      }
    },

    batchTogglePin: async (targetClips) => {
      const pinnable = targetClips.filter((c) => !c.burnAfterCopy && !c.sealed);
      if (pinnable.length === 0) return;
      const shouldPin = pinnable.some((c) => !c.pinned);
      const toChange = pinnable.filter((c) => c.pinned !== shouldPin);
      for (const clip of toChange) {
        await get().togglePin(clip);
      }
    },

    batchDeleteClips: (targetClips) => {
      if (targetClips.length === 0) return;
      for (const clip of targetClips) {
        get().deleteClip(clip);
      }
    },

    ensureThumbUrl: async (clip) => {
      const existing = get().thumbUrls[clip.id];
      if (existing) return existing;
      if (clip.kind !== 'image' || !clip.blobReady) return null;

      try {
        const bytes = await fetchAndDecryptBlob(clip.id, 'thumb', 'image/jpeg');
        const url = registerBlobUrl(`${clip.id}:thumb`, 'image/jpeg', bytes);
        set((state) => ({ thumbUrls: { ...state.thumbUrls, [clip.id]: url } }));
        return url;
      } catch {
        return null;
      }
    },

    openLightbox: async (clip) => {
      set({ lightboxClipId: clip.id, lightboxLoading: true });
      const existing = get().fullImageUrls[clip.id];
      if (existing) {
        set({ lightboxLoading: false });
        return;
      }

      try {
        const mime = clip.payload?.image?.mimeType ?? 'image/png';
        const bytes = await fetchAndDecryptBlob(clip.id, 'full', mime);
        const url = registerBlobUrl(`${clip.id}:full`, mime, bytes);
        set((state) => ({
          fullImageUrls: { ...state.fullImageUrls, [clip.id]: url },
          lightboxLoading: false,
        }));
      } catch (err) {
        set({ lightboxLoading: false });
        get().pushToast(
          err instanceof Error ? err.message : 'Failed to decrypt full image',
          'error',
        );
      }
    },

    closeLightbox: () => {
      set({ lightboxClipId: null, lightboxLoading: false });
    },

    getImagePngBlob: async (clip) => {
      const mime = clip.payload?.image?.mimeType ?? 'image/png';
      const bytes = await fetchAndDecryptBlob(clip.id, 'full', mime);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const rawBlob = new Blob([copy], { type: mime });
      return transcodeBlobToPng(rawBlob);
    },

    generatePairingCode: async () => {
      const creds = get().credentials;
      if (!creds || !apiClient) {
        throw new Error('Vault is not connected');
      }

      const cfAccess = normalizeCfAccess(get().cfAccess);
      const bundle = await wrapPairingPayload(cryptoAdapter, {
        vaultKeyB64: creds.vaultKeyB64,
        serverUrl: creds.serverUrl,
        ...(cfAccess
          ? {
              cfAccessClientId: cfAccess.clientId,
              cfAccessClientSecret: cfAccess.clientSecret,
            }
          : {}),
      });

      const res = await apiClient.createPairing({
        slotId: bundle.parts.slotId,
        saltB64: bundle.saltB64,
        verifierHashHex: bundle.verifierHashHex,
        wrappedPayload: bundle.wrappedPayload,
      });

      return {
        formattedCode: bundle.parts.formatted,
        slotId: res.slotId,
        expiresAt: res.expiresAt,
      };
    },

    loadDevices: async () => {
      if (!apiClient) return;
      set({ devicesLoading: true });
      try {
        const res = await apiClient.listDevices();
        set({ devices: res.devices, devicesLoading: false });
      } catch {
        set({ devicesLoading: false });
      }
    },

    revokeDevice: async (deviceId) => {
      if (!apiClient) return;
      await apiClient.deleteDevice(deviceId);
      set((state) => ({
        devices: state.devices.filter((d) => d.id !== deviceId),
      }));
      get().pushToast('Device access revoked', 'warning');
    },

    rotateVaultKey: async () => {
      const oldCreds = get().credentials;
      if (!oldCreds || !apiClient) return;

      const snapshotClips = get().clips.filter((c) => !c.burnAfterCopy && !c.sealed && c.payload);
      const oldSettings = get().vaultSettings;
      const newVaultKeyB64 = await generateVaultKey(cryptoAdapter);
      const newDerived = await cryptoAdapter.deriveVaultKeys(newVaultKeyB64);

      // Transfer single-tenant owner lock cleanly to new vault ID
      await apiClient.rotateOwner(newDerived.vaultId);

      // Register current browser on the new rotated vault
      const newApi = new XclipApiClient({
        serverUrl: oldCreds.serverUrl,
        cfAccess: normalizeCfAccess(get().cfAccess),
      });
      const reg = await newApi.registerDevice(newDerived.vaultId, {
        authSecret: newDerived.authSecret,
        name: oldCreds.deviceName,
        platform: detectDevicePlatform(),
      });
      newApi.setCredentials({ vaultId: newDerived.vaultId, deviceToken: reg.deviceToken });

      // Preserve default TTL on the rotated vault
      await newApi.patchSettings({ defaultTtlMs: oldSettings.defaultTtlMs });

      // Re-encrypt & migrate clips in oldest-first order so recency order is preserved
      const ordered = [...snapshotClips].reverse();
      const migratedClips: LocalClip[] = [];

      for (const clip of ordered) {
        if (!clip.payload) continue;
        const newClipId = await generateClipId(cryptoAdapter);
        const encPayload = await encryptClipPayload(
          cryptoAdapter,
          newDerived.encKeyB64,
          newDerived.vaultId,
          newClipId,
          clip.payload,
        );

        if (clip.kind === 'image' && clip.blobReady) {
          try {
            const mime = clip.payload.image?.mimeType ?? 'image/png';
            const [thumbBytes, fullBytes] = await Promise.all([
              fetchAndDecryptBlob(clip.id, 'thumb', 'image/jpeg'),
              fetchAndDecryptBlob(clip.id, 'full', mime),
            ]);
            const [encThumb, encFull] = await Promise.all([
              cryptoAdapter.encryptBytes(
                newDerived.encKeyB64,
                thumbBytes,
                blobAad(newDerived.vaultId, newClipId, 'thumb'),
              ),
              cryptoAdapter.encryptBytes(
                newDerived.encKeyB64,
                fullBytes,
                blobAad(newDerived.vaultId, newClipId, 'full'),
              ),
            ]);
            const created = await newApi.createClip({
              id: newClipId,
              kind: 'image',
              encPayload,
              pinned: clip.pinned,
              hasBlob: true,
              ttlMs: clip.pinned ? null : oldSettings.defaultTtlMs,
            });
            await newApi.uploadBlob(created.clip.id, 'thumb', encThumb);
            const fullUp = await newApi.uploadBlob(created.clip.id, 'full', encFull);
            await Promise.all([
              idbPutBlob(created.clip.id, 'thumb', 'image/jpeg', thumbBytes),
              idbPutBlob(created.clip.id, 'full', mime, fullBytes),
            ]);
            migratedClips.push({
              ...clip,
              id: created.clip.id,
              encPayload,
              blobReady: fullUp.blobReady,
              blobSize: fullUp.size,
              deviceId: reg.device.id,
              createdAt: created.clip.createdAt,
              updatedAt: created.clip.updatedAt,
              expiresAt: created.clip.expiresAt,
              pendingSync: false,
            });
          } catch {
            // Skip unreadable image blob during rotation rather than aborting entire rotation
          }
        } else if (clip.kind === 'text') {
          const dedupHmac =
            !clip.pinned && clip.payload.text
              ? await cryptoAdapter.hmacDedup(
                  newDerived.dedupKeyB64,
                  canonicalizeForDedup(clip.payload.text),
                )
              : null;
          const created = await newApi.createClip({
            id: newClipId,
            kind: 'text',
            encPayload,
            dedupHmac,
            pinned: clip.pinned,
            hasBlob: false,
            ttlMs: clip.pinned ? null : oldSettings.defaultTtlMs,
          });
          migratedClips.push({
            ...clip,
            id: created.clip.id,
            encPayload,
            dedupHmac,
            deviceId: reg.device.id,
            createdAt: created.clip.createdAt,
            updatedAt: created.clip.updatedAt,
            expiresAt: created.clip.expiresAt,
            pendingSync: false,
          });
        }
      }

      const newCreds: StoredVaultCredentials = {
        vaultKeyB64: newVaultKeyB64,
        vaultId: newDerived.vaultId,
        authSecret: newDerived.authSecret,
        encKeyB64: newDerived.encKeyB64,
        dedupKeyB64: newDerived.dedupKeyB64,
        deviceId: reg.device.id,
        deviceToken: reg.deviceToken,
        deviceName: reg.device.name,
        serverUrl: oldCreds.serverUrl,
      };

      revokeAllObjectUrls();
      mutationQueue.clear();
      lastSyncAt = Date.now();
      await idbSetKv(KV_CREDENTIALS, newCreds);
      await idbSetKv(KV_LAST_SYNC, lastSyncAt);
      await idbSetKv(KV_QUEUE, []);
      await idbReplaceAllClips(sortClips(migratedClips));

      set({
        credentials: newCreds,
        clips: sortClips(migratedClips),
        devices: [reg.device],
        thumbUrls: {},
        fullImageUrls: {},
        queuedCount: 0,
      });

      attachRealtime(newCreds);
      get().pushToast('Vault key rotated · re-pair your iPhone', 'warning', { durationMs: 5_000 });
    },

    updateDefaultTtl: async (ttlMs) => {
      if (!apiClient) return;
      const res = await apiClient.patchSettings({ defaultTtlMs: ttlMs });
      set({ vaultSettings: res.settings });
      await idbSetKv(KV_SETTINGS, res.settings);
      get().pushToast('Retention policy updated', 'success');
    },

    loadStorageStatus: async () => {
      if (!apiClient) return;
      set({ storageLoading: true });
      try {
        const storageStatus = await apiClient.getStorageStatus();
        set({ storageStatus, storageLoading: false });
      } catch {
        set({ storageLoading: false });
      }
    },

    clearUnpinnedClips: async () => {
      const unpinned = get().clips.filter((c) => !c.pinned);
      if (unpinned.length === 0) {
        get().pushToast('No unpinned clips to clear', 'default');
        return;
      }
      const ids = unpinned.map((c) => c.id);
      const idSet = new Set(ids);
      for (const id of ids) {
        const pending = pendingDeletes.get(id);
        if (pending) {
          clearTimeout(pending.timer);
          pendingDeletes.delete(id);
        }
      }
      set((state) => ({
        clips: state.clips.filter((c) => !idSet.has(c.id)),
        lightboxClipId:
          state.lightboxClipId && idSet.has(state.lightboxClipId) ? null : state.lightboxClipId,
      }));
      await idbDeleteClips(ids);
      if (apiClient) {
        for (const id of ids) {
          try {
            await apiClient.deleteClip(id);
          } catch (err) {
            if (isNetworkFailure(err)) {
              mutationQueue.enqueueDelete(id);
            }
          }
        }
        await persistQueue();
      }
      await Promise.all([get().refreshCacheStats(), get().loadStorageStatus()]);
      get().pushToast(
        `Cleared ${ids.length} unpinned ${ids.length === 1 ? 'clip' : 'clips'}`,
        'success',
      );
    },

    clearUnread: () => {
      if (get().unreadCount > 0) set({ unreadCount: 0 });
    },

    setAccent: (accentId) => {
      applyAccentThemeToRoot(accentId);
      set({ accentId });
      const { auroraEnabled, imageQuality, desktopNotifications } = get();
      void idbSetKv<StoredPreferences>(KV_PREFERENCES, {
        accentId,
        auroraEnabled,
        imageQuality,
        desktopNotifications,
      });
    },

    toggleAurora: (auroraEnabled) => {
      set({ auroraEnabled });
      const { accentId, imageQuality, desktopNotifications } = get();
      void idbSetKv<StoredPreferences>(KV_PREFERENCES, {
        accentId,
        auroraEnabled,
        imageQuality,
        desktopNotifications,
      });
    },

    setImageQuality: (imageQuality) => {
      set({ imageQuality });
      const { accentId, auroraEnabled, desktopNotifications } = get();
      void idbSetKv<StoredPreferences>(KV_PREFERENCES, {
        accentId,
        auroraEnabled,
        imageQuality,
        desktopNotifications,
      });
    },

    setDesktopNotifications: async (enabled) => {
      if (enabled) {
        if (typeof Notification === 'undefined') {
          get().pushToast('Browser notifications are not supported here', 'warning');
          return;
        }
        let perm = Notification.permission;
        if (perm === 'default') {
          try {
            perm = await Notification.requestPermission();
          } catch {
            perm = 'denied';
          }
        }
        if (perm !== 'granted') {
          set({ desktopNotifications: false });
          const { accentId, auroraEnabled, imageQuality } = get();
          void idbSetKv<StoredPreferences>(KV_PREFERENCES, {
            accentId,
            auroraEnabled,
            imageQuality,
            desktopNotifications: false,
          });
          get().pushToast('Notifications blocked in browser settings', 'warning');
          return;
        }
      }
      set({ desktopNotifications: enabled });
      const { accentId, auroraEnabled, imageQuality } = get();
      void idbSetKv<StoredPreferences>(KV_PREFERENCES, {
        accentId,
        auroraEnabled,
        imageQuality,
        desktopNotifications: enabled,
      });
      get().pushToast(
        enabled ? 'Desktop notifications enabled' : 'Desktop notifications off',
        enabled ? 'success' : 'default',
      );
    },

    clearLocalCache: async () => {
      revokeAllObjectUrls();
      await idbClearCacheOnly();
      set({ thumbUrls: {}, fullImageUrls: {} });
      await get().syncClips(true);
      await get().refreshCacheStats();
      get().pushToast('Local cache cleared & re-synced', 'success');
    },

    signOutAndWipe: async () => {
      realtimeClient?.disconnect();
      realtimeClient = null;
      apiClient = null;
      clearPendingDeletes();
      revokeAllObjectUrls();
      mutationQueue.clear();
      lastSyncAt = 0;
      await idbWipeAll();

      set({
        status: 'onboarding',
        credentials: null,
        cfAccess: null,
        clips: [],
        devices: [],
        thumbUrls: {},
        fullImageUrls: {},
        queuedCount: 0,
        settingsOpen: false,
        pairModalOpen: false,
        lightboxClipId: null,
        editorInitial: null,
        connectionStatus: 'offline',
      });
    },

    handleDeviceRevoked: async () => {
      realtimeClient?.disconnect();
      realtimeClient = null;
      apiClient = null;
      clearPendingDeletes();
      revokeAllObjectUrls();
      mutationQueue.clear();
      lastSyncAt = 0;
      await idbWipeAll();

      set({
        status: 'revoked',
        credentials: null,
        cfAccess: null,
        clips: [],
        devices: [],
        thumbUrls: {},
        fullImageUrls: {},
        queuedCount: 0,
        settingsOpen: false,
        pairModalOpen: false,
        lightboxClipId: null,
        editorInitial: null,
        connectionStatus: 'offline',
      });
    },

    acknowledgeRevoked: () => {
      set({ status: 'onboarding' });
    },

    setActiveTab: (activeTab) => set({ activeTab, focusedIndex: 0 }),
    setSelectedTag: (selectedTag) => set({ selectedTag, focusedIndex: 0 }),
    setSearchQuery: (searchQuery) => set({ searchQuery, focusedIndex: 0 }),
    setFocusedIndex: (focusedIndex) => set({ focusedIndex }),
    setPairModalOpen: (pairModalOpen) => set({ pairModalOpen }),
    setSettingsOpen: (settingsOpen) => {
      set({ settingsOpen });
      if (settingsOpen) {
        void get().refreshCacheStats();
        void get().loadStorageStatus();
      }
    },
    setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
    setEditorInitial: (editorInitial) => set({ editorInitial }),
    dismissPairBanner: () => set({ pairBannerDismissed: true }),

    pushToast: (message, tone = 'default', options = {}) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const durationMs = options.durationMs ?? 2_800;
      const item: ToastItem = {
        id,
        message,
        tone,
        undoClipId: options.undoClipId,
        createdAt: Date.now(),
        durationMs,
      };
      set((state) => ({ toasts: [...state.toasts.slice(-3), item] }));

      const timer = setTimeout(() => {
        toastTimers.delete(id);
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
      }, durationMs);
      toastTimers.set(id, timer);
      return id;
    },

    dismissToast: (id) => {
      const timer = toastTimers.get(id);
      if (timer) {
        clearTimeout(timer);
        toastTimers.delete(id);
      }
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
    },

    setInstallPromptEvent: (installPromptEvent) => set({ installPromptEvent }),

    triggerInstallPwa: async () => {
      const evt = get().installPromptEvent;
      if (!evt) return;
      await evt.prompt();
      set({ installPromptEvent: null });
    },

    refreshCacheStats: async () => {
      const stats = await idbGetCacheStats();
      set({ cacheStats: stats });
    },

    disconnectRealtime: () => {
      realtimeClient?.disconnect();
      realtimeClient = null;
    },
  };
});
