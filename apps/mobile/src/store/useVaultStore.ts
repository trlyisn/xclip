import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import {
  BRAND,
  OfflineMutationQueue,
  XclipApiClient,
  XclipApiError,
  XclipRealtimeClient,
  canonicalizeForDedup,
  decodeQrPairing,
  decryptClipPayload,
  detectSmartContent,
  encryptClipPayload,
  generateClipId,
  generateVaultKey,
  parsePairingCode,
  parseRecoveryKey,
  unwrapPairingPayload,
  wrapPairingPayload,
  type BlobVariant,
  type CfAccessCredentials,
  type CreateClipRequest,
  type DecryptedClipPayload,
  type DeviceRecord,
  type LocalClip,
  type OfflineMutation,
  type RealtimeStatus,
  type SyncEvent,
  type VaultStorageStatusResponse,
  type WireClip,
} from '@xclip/shared';
import { mobileCryptoAdapter } from '@/services/crypto';
import {
  cacheLocalImageCopy,
  clearImageCache,
  encryptAndUploadImage,
  fetchAndDecryptImage,
  getCachedImageUri,
} from '@/services/imageCache';
import type { PreparedImage } from '@/services/nativeBridge';
import { clearPin } from '@/services/security/pin';
import {
  ASYNC_STORAGE_KEYS,
  clearAllAsyncStorageKeys,
  deleteVaultCredentials,
  readVaultCredentials,
  saveVaultCredentials,
  type StoredVaultCredentials,
} from '@/store/storage';
import { useSecurityUiStore } from '@/store/useSecurityUiStore';
import { useSettingsStore } from '@/store/useSettingsStore';

const MAX_LOCAL_UNPINNED = 200;

let apiClient: XclipApiClient | null = null;
let realtimeClient: XclipRealtimeClient | null = null;
let mutationQueue = new OfflineMutationQueue();
let flushInFlight = false;

export interface VaultConnectOptions {
  cfAccess?: CfAccessCredentials | null;
  bootstrapSecret?: string;
}

export interface VaultState {
  hydrated: boolean;
  paired: boolean;
  revoked: boolean;
  serverUrl: string;
  vaultId: string | null;
  vaultKeyB64: string | null;
  encKeyB64: string | null;
  dedupKeyB64: string | null;
  authSecret: string | null;
  deviceId: string | null;
  deviceToken: string | null;
  deviceName: string;
  cfAccessClientId: string | null;
  cfAccessClientSecret: string | null;
  devices: DeviceRecord[];
  clips: LocalClip[];
  realtimeStatus: RealtimeStatus;
  pendingCount: number;
  lastSyncedAt: number;
  lastSyncError: string | null;
  syncing: boolean;
  storageStatus: VaultStorageStatusResponse | null;

  hydrateVault: () => Promise<void>;
  createNewVault: (
    serverUrl?: string,
    deviceName?: string,
    options?: VaultConnectOptions
  ) => Promise<void>;
  pairWithQrUri: (qrUri: string, deviceName?: string) => Promise<void>;
  pairWithCode: (
    serverUrl: string,
    codeInput: string,
    deviceName?: string,
    options?: VaultConnectOptions
  ) => Promise<void>;
  restoreFromRecoveryKey: (
    serverUrl: string,
    recoveryKeyInput: string,
    deviceName?: string,
    options?: VaultConnectOptions
  ) => Promise<void>;
  generatePairingCode: () => Promise<{ formatted: string; expiresAt: number }>;
  updateCfAccess: (creds: CfAccessCredentials | null) => Promise<void>;
  startSync: () => void;
  stopSync: () => void;
  pullDelta: (fullRefresh?: boolean) => Promise<void>;
  flushOfflineQueue: () => Promise<void>;
  createTextClip: (input: {
    text: string;
    title?: string;
    tags?: string[];
    pinned?: boolean;
    burnAfterCopy?: boolean;
  }) => Promise<LocalClip>;
  createImageClip: (prepared: PreparedImage) => Promise<LocalClip>;
  updateClip: (
    clipId: string,
    patch: { text?: string; title?: string; tags?: string[]; pinned?: boolean }
  ) => Promise<void>;
  togglePin: (clipId: string) => Promise<void>;
  deleteClip: (clipId: string) => Promise<LocalClip | null>;
  deleteClips: (clipIds: string[]) => Promise<number>;
  clearUnpinnedClips: () => Promise<number>;
  restoreDeletedClip: (clip: LocalClip) => Promise<void>;
  consumeBurnClip: (clipId: string) => Promise<string>;
  ensureImageLoaded: (clipId: string, variant: BlobVariant) => Promise<string | null>;
  refreshDevices: () => Promise<void>;
  refreshStorageStatus: () => Promise<void>;
  revokeDevice: (deviceId: string) => Promise<void>;
  updateServerUrl: (nextUrl: string) => Promise<void>;
  updateRetentionTtl: (ttlMs: number | null) => Promise<void>;
  rotateVaultKey: () => Promise<void>;
  handleRevokedDevice: () => Promise<void>;
  wipeDevice: () => Promise<void>;
}

function normalizeServerUrlInput(url?: string): string {
  const raw = (url ?? BRAND.defaultServerUrl).trim();
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return withScheme.replace(/\/+$/, '');
}

function sortClips(clips: LocalClip[]): LocalClip[] {
  return [...clips].sort((a, b) => b.updatedAt - a.updatedAt);
}

function pruneUnpinnedLocal(clips: LocalClip[]): LocalClip[] {
  const pinned: LocalClip[] = [];
  const unpinned: LocalClip[] = [];
  for (const clip of sortClips(clips)) {
    if (clip.pinned) pinned.push(clip);
    else unpinned.push(clip);
  }
  return sortClips([...pinned, ...unpinned.slice(0, MAX_LOCAL_UNPINNED)]);
}

function cacheAad(vaultId: string, scope: 'clips' | 'queue'): string {
  return `cache:${vaultId}:${scope}`;
}

async function persistEncryptedClips(
  vaultId: string | null,
  encKeyB64: string | null,
  clips: LocalClip[],
  lastSyncedAt: number
): Promise<void> {
  if (!vaultId || !encKeyB64) return;
  try {
    // Strip transient decrypt errors and keep sealed burn clips sealed
    const serialized = JSON.stringify({ v: 1, clips, lastSyncedAt });
    const envelope = await mobileCryptoAdapter.encryptText(
      encKeyB64,
      serialized,
      cacheAad(vaultId, 'clips')
    );
    await AsyncStorage.setItem(ASYNC_STORAGE_KEYS.clipsCache, envelope);
  } catch {
    // Cache write failure is non-fatal
  }
}

async function loadEncryptedClips(
  vaultId: string,
  encKeyB64: string
): Promise<{ clips: LocalClip[]; lastSyncedAt: number }> {
  try {
    const envelope = await AsyncStorage.getItem(ASYNC_STORAGE_KEYS.clipsCache);
    if (!envelope) return { clips: [], lastSyncedAt: 0 };
    const raw = await mobileCryptoAdapter.decryptText(
      encKeyB64,
      envelope,
      cacheAad(vaultId, 'clips')
    );
    const parsed = JSON.parse(raw) as {
      v?: number;
      clips?: LocalClip[];
      lastSyncedAt?: number;
    };
    if (parsed.v !== 1 || !Array.isArray(parsed.clips)) {
      return { clips: [], lastSyncedAt: 0 };
    }
    // Re-attach any cached image URIs that still exist on disk
    const hydrated = parsed.clips.map((clip) => {
      if (clip.kind !== 'image') return clip;
      const mime = clip.payload?.image?.mimeType;
      return {
        ...clip,
        localThumbUri: getCachedImageUri(clip.id, 'thumb', mime) ?? undefined,
        localFullUri: getCachedImageUri(clip.id, 'full', mime) ?? undefined,
      };
    });
    return {
      clips: sortClips(hydrated),
      lastSyncedAt: typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : 0,
    };
  } catch {
    return { clips: [], lastSyncedAt: 0 };
  }
}

async function persistEncryptedQueue(
  vaultId: string | null,
  encKeyB64: string | null
): Promise<void> {
  if (!vaultId || !encKeyB64) return;
  try {
    const items = mutationQueue.toJSON();
    const envelope = await mobileCryptoAdapter.encryptText(
      encKeyB64,
      JSON.stringify(items),
      cacheAad(vaultId, 'queue')
    );
    await AsyncStorage.setItem(ASYNC_STORAGE_KEYS.offlineQueue, envelope);
  } catch {
    // Non-fatal
  }
}

async function loadEncryptedQueue(
  vaultId: string,
  encKeyB64: string
): Promise<OfflineMutationQueue> {
  try {
    const envelope = await AsyncStorage.getItem(ASYNC_STORAGE_KEYS.offlineQueue);
    if (!envelope) return new OfflineMutationQueue();
    const raw = await mobileCryptoAdapter.decryptText(
      encKeyB64,
      envelope,
      cacheAad(vaultId, 'queue')
    );
    const items = JSON.parse(raw) as OfflineMutation[];
    return OfflineMutationQueue.fromJSON(items);
  } catch {
    return new OfflineMutationQueue();
  }
}

async function decryptWireClip(
  wire: WireClip,
  vaultId: string,
  encKeyB64: string,
  existing?: LocalClip
): Promise<LocalClip> {
  const isSealed = Boolean(wire.sealed || (wire.burnAfterCopy && !wire.encPayload));
  let payload: DecryptedClipPayload | null = null;
  let decryptError: string | undefined;

  if (!isSealed && wire.encPayload) {
    try {
      payload = await decryptClipPayload(
        mobileCryptoAdapter,
        encKeyB64,
        vaultId,
        wire.id,
        wire.encPayload
      );
    } catch (err) {
      decryptError = err instanceof Error ? err.message : 'Unable to decrypt clip';
    }
  }

  const mime = payload?.image?.mimeType;
  const localThumbUri =
    wire.kind === 'image'
      ? existing?.localThumbUri ?? getCachedImageUri(wire.id, 'thumb', mime) ?? undefined
      : undefined;
  const localFullUri =
    wire.kind === 'image'
      ? existing?.localFullUri ?? getCachedImageUri(wire.id, 'full', mime) ?? undefined
      : undefined;

  return {
    id: wire.id,
    kind: wire.kind,
    payload,
    encPayload: wire.encPayload,
    sealed: isSealed,
    dedupHmac: wire.dedupHmac ?? null,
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
    pendingSync: false,
    localThumbUri,
    localFullUri,
    decryptError,
  };
}

function normalizeCfAccess(
  creds?: CfAccessCredentials | null
): CfAccessCredentials | null {
  if (!creds) return null;
  const clientId = creds.clientId.trim();
  const clientSecret = creds.clientSecret.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function getStateCfAccess(state: {
  cfAccessClientId: string | null;
  cfAccessClientSecret: string | null;
}): CfAccessCredentials | null {
  if (state.cfAccessClientId && state.cfAccessClientSecret) {
    return {
      clientId: state.cfAccessClientId,
      clientSecret: state.cfAccessClientSecret,
    };
  }
  return null;
}

function buildApiClient(
  serverUrl: string,
  vaultId: string,
  deviceToken: string,
  cfAccess: CfAccessCredentials | null,
  onRevoked: () => void
): XclipApiClient {
  return new XclipApiClient({
    serverUrl,
    vaultId,
    deviceToken,
    cfAccess,
    onUnauthorized: onRevoked,
  });
}

export const useVaultStore = create<VaultState>((set, get) => {
  const registerAndConnectVault = async (params: {
    serverUrl: string;
    vaultKeyB64: string;
    deviceName: string;
    cfAccess?: CfAccessCredentials | null;
    bootstrapSecret?: string;
  }) => {
    const normalizedUrl = normalizeServerUrlInput(params.serverUrl);
    const resolvedCfAccess =
      params.cfAccess !== undefined
        ? normalizeCfAccess(params.cfAccess)
        : getStateCfAccess(get());
    const derived = await mobileCryptoAdapter.deriveVaultKeys(params.vaultKeyB64);
    const tempApi = new XclipApiClient({
      serverUrl: normalizedUrl,
      cfAccess: resolvedCfAccess,
    });
    const bootstrapSecret = params.bootstrapSecret?.trim();
    const reg = await tempApi.registerDevice(derived.vaultId, {
      authSecret: derived.authSecret,
      name: params.deviceName,
      platform: 'ios',
      ...(bootstrapSecret ? { bootstrapSecret } : {}),
    });

    const creds: StoredVaultCredentials = {
      version: 1,
      serverUrl: normalizedUrl,
      vaultKeyB64: params.vaultKeyB64,
      vaultId: derived.vaultId,
      deviceId: reg.device.id,
      deviceToken: reg.deviceToken,
      deviceName: reg.device.name,
      ...(resolvedCfAccess
        ? {
            cfAccessClientId: resolvedCfAccess.clientId,
            cfAccessClientSecret: resolvedCfAccess.clientSecret,
          }
        : {}),
    };
    await saveVaultCredentials(creds);
    useSettingsStore.getState().setDefaultTtlMs(reg.settings.defaultTtlMs);

    mutationQueue = new OfflineMutationQueue();
    apiClient = buildApiClient(
      creds.serverUrl,
      creds.vaultId,
      creds.deviceToken,
      resolvedCfAccess,
      () => void get().handleRevokedDevice()
    );

    set({
      hydrated: true,
      paired: true,
      revoked: false,
      serverUrl: creds.serverUrl,
      vaultId: creds.vaultId,
      vaultKeyB64: creds.vaultKeyB64,
      encKeyB64: derived.encKeyB64,
      dedupKeyB64: derived.dedupKeyB64,
      authSecret: derived.authSecret,
      deviceId: creds.deviceId,
      deviceToken: creds.deviceToken,
      deviceName: creds.deviceName,
      cfAccessClientId: resolvedCfAccess?.clientId ?? null,
      cfAccessClientSecret: resolvedCfAccess?.clientSecret ?? null,
      clips: [],
      pendingCount: 0,
      lastSyncedAt: 0,
      lastSyncError: null,
    });

    get().startSync();
    await get().pullDelta(true);
    await get().refreshDevices().catch(() => {});
  };

  const applySyncEvent = async (event: SyncEvent) => {
    const state = get();
    if (!state.vaultId || !state.encKeyB64) return;

    if (event.type === 'clip.created' || event.type === 'clip.updated') {
      const existing = state.clips.find((c) => c.id === event.clip.id);
      const local = await decryptWireClip(
        event.clip,
        state.vaultId,
        state.encKeyB64,
        existing
      );
      const filtered = state.clips.filter((c) => c.id !== local.id);
      const nextClips = pruneUnpinnedLocal([local, ...filtered]);
      const nextSyncedAt = Math.max(state.lastSyncedAt, event.clip.updatedAt);
      set({ clips: nextClips, lastSyncedAt: nextSyncedAt });
      void persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, nextSyncedAt);
      if (local.kind === 'image' && local.blobReady && !local.localThumbUri) {
        void get().ensureImageLoaded(local.id, 'thumb');
      }
      return;
    }

    if (event.type === 'clip.deleted') {
      const nextClips = state.clips.filter((c) => c.id !== event.id);
      const nextSyncedAt = Math.max(state.lastSyncedAt, event.deletedAt);
      set({ clips: nextClips, lastSyncedAt: nextSyncedAt });
      void persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, nextSyncedAt);
      return;
    }

    if (event.type === 'clips.purged') {
      const idSet = new Set(event.ids);
      const nextClips = state.clips.filter((c) => !idSet.has(c.id));
      const nextSyncedAt = Math.max(state.lastSyncedAt, event.purgedAt);
      set({ clips: nextClips, lastSyncedAt: nextSyncedAt });
      void persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, nextSyncedAt);
      return;
    }

    if (event.type === 'device.revoked') {
      if (event.deviceId === state.deviceId) {
        await get().handleRevokedDevice();
      } else {
        set({ devices: state.devices.filter((d) => d.id !== event.deviceId) });
      }
      return;
    }

    if (event.type === 'settings.updated') {
      useSettingsStore.getState().setDefaultTtlMs(event.settings.defaultTtlMs);
    }
  };

  return {
    hydrated: false,
    paired: false,
    revoked: false,
    serverUrl: BRAND.defaultServerUrl,
    vaultId: null,
    vaultKeyB64: null,
    encKeyB64: null,
    dedupKeyB64: null,
    authSecret: null,
    deviceId: null,
    deviceToken: null,
    deviceName: 'iPhone',
    cfAccessClientId: null,
    cfAccessClientSecret: null,
    devices: [],
    clips: [],
    realtimeStatus: 'disconnected',
    pendingCount: 0,
    lastSyncedAt: 0,
    lastSyncError: null,
    syncing: false,
    storageStatus: null,

    hydrateVault: async () => {
      try {
        const creds = await readVaultCredentials();
        if (!creds) {
          set({ hydrated: true, paired: false });
          return;
        }
        const derived = await mobileCryptoAdapter.deriveVaultKeys(creds.vaultKeyB64);
        const [cached, queue] = await Promise.all([
          loadEncryptedClips(derived.vaultId, derived.encKeyB64),
          loadEncryptedQueue(derived.vaultId, derived.encKeyB64),
        ]);
        const cfAccess =
          creds.cfAccessClientId && creds.cfAccessClientSecret
            ? {
                clientId: creds.cfAccessClientId,
                clientSecret: creds.cfAccessClientSecret,
              }
            : null;
        mutationQueue = queue;
        apiClient = buildApiClient(
          creds.serverUrl,
          derived.vaultId,
          creds.deviceToken,
          cfAccess,
          () => void get().handleRevokedDevice()
        );

        set({
          hydrated: true,
          paired: true,
          revoked: false,
          serverUrl: creds.serverUrl,
          vaultId: derived.vaultId,
          vaultKeyB64: creds.vaultKeyB64,
          encKeyB64: derived.encKeyB64,
          dedupKeyB64: derived.dedupKeyB64,
          authSecret: derived.authSecret,
          deviceId: creds.deviceId,
          deviceToken: creds.deviceToken,
          deviceName: creds.deviceName,
          cfAccessClientId: cfAccess?.clientId ?? null,
          cfAccessClientSecret: cfAccess?.clientSecret ?? null,
          clips: cached.clips,
          lastSyncedAt: cached.lastSyncedAt,
          pendingCount: mutationQueue.size(),
        });
      } catch {
        set({ hydrated: true, paired: false });
      }
    },

    createNewVault: async (serverUrl, deviceName = 'iPhone', options) => {
      const vaultKeyB64 = await generateVaultKey(mobileCryptoAdapter);
      await registerAndConnectVault({
        serverUrl: serverUrl ?? BRAND.defaultServerUrl,
        vaultKeyB64,
        deviceName,
        cfAccess: options?.cfAccess,
        bootstrapSecret: options?.bootstrapSecret,
      });
    },

    pairWithQrUri: async (qrUri, deviceName = 'iPhone') => {
      const parsed = decodeQrPairing(qrUri);
      const cfAccess =
        parsed.cfAccessClientId && parsed.cfAccessClientSecret
          ? {
              clientId: parsed.cfAccessClientId,
              clientSecret: parsed.cfAccessClientSecret,
            }
          : undefined;
      await registerAndConnectVault({
        serverUrl: parsed.serverUrl,
        vaultKeyB64: parsed.vaultKeyB64,
        deviceName,
        cfAccess,
      });
    },

    pairWithCode: async (serverUrl, codeInput, deviceName = 'iPhone', options) => {
      const normalizedUrl = normalizeServerUrlInput(serverUrl);
      const parts = parsePairingCode(codeInput);
      const initialCfAccess =
        options?.cfAccess !== undefined
          ? normalizeCfAccess(options.cfAccess)
          : getStateCfAccess(get());
      const tempApi = new XclipApiClient({
        serverUrl: normalizedUrl,
        cfAccess: initialCfAccess,
      });
      const { saltB64 } = await tempApi.getPairingSalt(parts.slotId);
      const derived = await mobileCryptoAdapter.pbkdf2PairingDerive(
        parts.pin,
        saltB64
      );
      const claimed = await tempApi.claimPairing(parts.slotId, {
        claimVerifierB64: derived.claimVerifierB64,
      });
      const unwrapped = await unwrapPairingPayload(
        mobileCryptoAdapter,
        claimed.wrappedPayload,
        parts.slotId,
        derived.wrapKeyB64
      );
      const transferredCfAccess =
        unwrapped.cfAccessClientId && unwrapped.cfAccessClientSecret
          ? {
              clientId: unwrapped.cfAccessClientId,
              clientSecret: unwrapped.cfAccessClientSecret,
            }
          : initialCfAccess;
      await registerAndConnectVault({
        serverUrl: unwrapped.serverUrl ?? normalizedUrl,
        vaultKeyB64: unwrapped.vaultKeyB64,
        deviceName,
        cfAccess: transferredCfAccess,
        bootstrapSecret: options?.bootstrapSecret,
      });
    },

    restoreFromRecoveryKey: async (
      serverUrl,
      recoveryKeyInput,
      deviceName = 'iPhone',
      options
    ) => {
      const vaultKeyB64 = parseRecoveryKey(recoveryKeyInput);
      await registerAndConnectVault({
        serverUrl,
        vaultKeyB64,
        deviceName,
        cfAccess: options?.cfAccess,
        bootstrapSecret: options?.bootstrapSecret,
      });
    },

    generatePairingCode: async () => {
      const state = get();
      if (!apiClient || !state.vaultKeyB64) {
        throw new Error('Vault is not paired.');
      }
      const cfAccess = getStateCfAccess(state);
      const bundle = await wrapPairingPayload(mobileCryptoAdapter, {
        vaultKeyB64: state.vaultKeyB64,
        serverUrl: state.serverUrl,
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
        formatted: bundle.parts.formatted,
        expiresAt: res.expiresAt,
      };
    },

    updateCfAccess: async (rawCreds) => {
      const next = normalizeCfAccess(rawCreds);
      const state = get();
      set({
        cfAccessClientId: next?.clientId ?? null,
        cfAccessClientSecret: next?.clientSecret ?? null,
      });
      apiClient?.setCfAccess(next);
      realtimeClient?.setCfAccess(next);

      if (
        state.paired &&
        state.vaultKeyB64 &&
        state.vaultId &&
        state.deviceId &&
        state.deviceToken
      ) {
        const creds: StoredVaultCredentials = {
          version: 1,
          serverUrl: state.serverUrl,
          vaultKeyB64: state.vaultKeyB64,
          vaultId: state.vaultId,
          deviceId: state.deviceId,
          deviceToken: state.deviceToken,
          deviceName: state.deviceName,
          ...(next
            ? {
                cfAccessClientId: next.clientId,
                cfAccessClientSecret: next.clientSecret,
              }
            : {}),
        };
        await saveVaultCredentials(creds);
        get().startSync();
        await get().pullDelta(false).catch(() => {});
      }
    },

    startSync: () => {
      const state = get();
      if (!state.paired || !state.vaultId || !apiClient) return;
      if (realtimeClient) {
        realtimeClient.disconnect();
        realtimeClient = null;
      }

      const client = new XclipRealtimeClient({
        api: apiClient,
        serverUrl: state.serverUrl,
        vaultId: state.vaultId,
        cfAccess: getStateCfAccess(state),
        onEvent: (event) => {
          void applySyncEvent(event);
        },
        onStatusChange: (realtimeStatus) => {
          set({ realtimeStatus });
        },
        onRevoked: () => {
          void get().handleRevokedDevice();
        },
        onReconnected: () => {
          void get().flushOfflineQueue();
          void get().pullDelta(false);
        },
      });
      realtimeClient = client;
      client.connect();
    },

    stopSync: () => {
      if (realtimeClient) {
        realtimeClient.disconnect();
        realtimeClient = null;
      }
      set({ realtimeStatus: 'disconnected' });
    },

    pullDelta: async (fullRefresh = false) => {
      const state = get();
      if (!apiClient || !state.vaultId || !state.encKeyB64) return;
      set({ syncing: true, lastSyncError: null });
      try {
        const since = fullRefresh || state.lastSyncedAt <= 0 ? undefined : state.lastSyncedAt;
        const res = await apiClient.listClips(since);
        useSettingsStore.getState().setDefaultTtlMs(res.settings.defaultTtlMs);

        const existingMap = new Map<string, LocalClip>();
        for (const clip of get().clips) {
          existingMap.set(clip.id, clip);
        }

        for (const tomb of res.tombstones) {
          existingMap.delete(tomb.clipId);
        }

        const decryptedBatch = await Promise.all(
          res.clips.map((wire) =>
            decryptWireClip(wire, state.vaultId!, state.encKeyB64!, existingMap.get(wire.id))
          )
        );

        if (fullRefresh) {
          // Keep optimistic pending clips that haven't flushed yet
          const pendingOnly = get().clips.filter((c) => c.pendingSync);
          const merged = new Map<string, LocalClip>();
          for (const item of decryptedBatch) merged.set(item.id, item);
          for (const item of pendingOnly) {
            if (!merged.has(item.id)) merged.set(item.id, item);
          }
          const nextClips = pruneUnpinnedLocal(Array.from(merged.values()));
          set({
            clips: nextClips,
            lastSyncedAt: res.serverTime,
            syncing: false,
          });
          void persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, res.serverTime);
        } else {
          for (const item of decryptedBatch) {
            existingMap.set(item.id, item);
          }
          const nextClips = pruneUnpinnedLocal(Array.from(existingMap.values()));
          set({
            clips: nextClips,
            lastSyncedAt: res.serverTime,
            syncing: false,
          });
          void persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, res.serverTime);
        }

        // Prefetch thumbnails for recent visible image clips
        const currentClips = get().clips;
        for (const clip of currentClips.slice(0, 12)) {
          if (clip.kind === 'image' && clip.blobReady && !clip.localThumbUri) {
            void get().ensureImageLoaded(clip.id, 'thumb');
          }
        }
      } catch (err) {
        set({
          syncing: false,
          lastSyncError: err instanceof Error ? err.message : 'Sync failed',
        });
      }
    },

    flushOfflineQueue: async () => {
      if (flushInFlight || !apiClient) return;
      const state = get();
      if (!state.vaultId || !state.encKeyB64) return;
      if (mutationQueue.size() === 0) return;

      flushInFlight = true;
      try {
        await mutationQueue.flush(apiClient, {
          onDeduplicated: ({ localClipId, existingClip }) => {
            void (async () => {
              const s = get();
              if (!s.vaultId || !s.encKeyB64) return;
              const existingLocal = s.clips.find((c) => c.id === existingClip.id);
              const decrypted = await decryptWireClip(
                existingClip,
                s.vaultId,
                s.encKeyB64,
                existingLocal
              );
              const nextClips = pruneUnpinnedLocal([
                decrypted,
                ...s.clips.filter((c) => c.id !== localClipId && c.id !== existingClip.id),
              ]);
              set({ clips: nextClips });
              void persistEncryptedClips(s.vaultId, s.encKeyB64, nextClips, s.lastSyncedAt);
            })();
          },
          onSynced: (mutation) => {
            if (mutation.kind === 'create' || mutation.kind === 'patch') {
              set((prev) => ({
                clips: prev.clips.map((c) =>
                  c.id === mutation.clipId ? { ...c, pendingSync: false } : c
                ),
              }));
            }
          },
        });

        set({ pendingCount: mutationQueue.size() });
        await persistEncryptedQueue(state.vaultId, state.encKeyB64);
      } finally {
        flushInFlight = false;
      }
    },

    createTextClip: async (input) => {
      const state = get();
      if (!state.vaultId || !state.encKeyB64 || !state.dedupKeyB64 || !state.deviceId) {
        throw new Error('Pair your vault before saving clips.');
      }

      const clipId = await generateClipId(mobileCryptoAdapter);
      const smart = detectSmartContent(input.text);
      const burnAfterCopy = Boolean(input.burnAfterCopy);
      const pinned = burnAfterCopy ? false : Boolean(input.pinned);
      const payload: DecryptedClipPayload = {
        v: 1,
        kind: 'text',
        text: input.text,
        ...(input.title ? { title: input.title } : {}),
        ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
        smartType: smart.smartType,
        smartMeta: smart.smartMeta,
      };

      const encPayload = await encryptClipPayload(
        mobileCryptoAdapter,
        state.encKeyB64,
        state.vaultId,
        clipId,
        payload
      );

      let dedupHmac: string | null = null;
      if (!pinned && !burnAfterCopy) {
        const canonical = canonicalizeForDedup(input.text);
        if (canonical.length > 0) {
          dedupHmac = await mobileCryptoAdapter.hmacDedup(
            state.dedupKeyB64,
            canonical
          );
        }
      }

      const now = Date.now();
      const defaultTtl = useSettingsStore.getState().defaultTtlMs;
      const ttlMs = burnAfterCopy ? 15 * 60 * 1000 : pinned ? null : defaultTtl;

      const localClip: LocalClip = {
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
        deviceId: state.deviceId,
        createdAt: now,
        updatedAt: now,
        expiresAt: ttlMs ? now + ttlMs : null,
        pendingSync: true,
      };

      const nextClips = pruneUnpinnedLocal([localClip, ...state.clips]);
      const req: CreateClipRequest = {
        id: clipId,
        kind: 'text',
        encPayload,
        dedupHmac,
        pinned,
        burnAfterCopy,
        hasBlob: false,
        ttlMs,
      };

      mutationQueue.enqueueCreate(clipId, req, now);
      set({ clips: nextClips, pendingCount: mutationQueue.size() });
      await Promise.all([
        persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, state.lastSyncedAt),
        persistEncryptedQueue(state.vaultId, state.encKeyB64),
      ]);

      void get().flushOfflineQueue();
      return localClip;
    },

    createImageClip: async (prepared) => {
      const state = get();
      if (!apiClient || !state.vaultId || !state.encKeyB64 || !state.deviceId) {
        throw new Error('Pair your vault before uploading images.');
      }

      const clipId = await generateClipId(mobileCryptoAdapter);
      const [cachedFullUri, cachedThumbUri] = await Promise.all([
        cacheLocalImageCopy(clipId, 'full', prepared.uri, prepared.mimeType),
        cacheLocalImageCopy(clipId, 'thumb', prepared.thumbUri, 'image/jpeg'),
      ]);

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
        },
      };

      const encPayload = await encryptClipPayload(
        mobileCryptoAdapter,
        state.encKeyB64,
        state.vaultId,
        clipId,
        payload
      );

      const now = Date.now();
      const defaultTtl = useSettingsStore.getState().defaultTtlMs;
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
        deviceId: state.deviceId,
        createdAt: now,
        updatedAt: now,
        expiresAt: defaultTtl ? now + defaultTtl : null,
        pendingSync: true,
        localThumbUri: cachedThumbUri,
        localFullUri: cachedFullUri,
      };

      set((prev) => ({
        clips: pruneUnpinnedLocal([optimistic, ...prev.clips]),
      }));

      try {
        await apiClient.createClip({
          id: clipId,
          kind: 'image',
          encPayload,
          pinned: false,
          burnAfterCopy: false,
          hasBlob: true,
          ttlMs: defaultTtl,
        });

        // Upload encrypted thumb first, then encrypted full image
        await encryptAndUploadImage({
          api: apiClient,
          encKeyB64: state.encKeyB64,
          vaultId: state.vaultId,
          clipId,
          variant: 'thumb',
          plainUri: cachedThumbUri,
        });

        await encryptAndUploadImage({
          api: apiClient,
          encKeyB64: state.encKeyB64,
          vaultId: state.vaultId,
          clipId,
          variant: 'full',
          plainUri: cachedFullUri,
        });

        set((prev) => ({
          clips: prev.clips.map((c) =>
            c.id === clipId ? { ...c, blobReady: true, pendingSync: false } : c
          ),
        }));

        const latest = get();
        void persistEncryptedClips(
          latest.vaultId,
          latest.encKeyB64,
          latest.clips,
          latest.lastSyncedAt
        );
        return get().clips.find((c) => c.id === clipId) ?? optimistic;
      } catch (err) {
        // Remove failed optimistic upload so user isn't left with broken image stub
        set((prev) => ({
          clips: prev.clips.filter((c) => c.id !== clipId),
        }));
        throw err;
      }
    },

    updateClip: async (clipId, patch) => {
      const state = get();
      if (!state.vaultId || !state.encKeyB64 || !state.dedupKeyB64) return;
      const target = state.clips.find((c) => c.id === clipId);
      if (!target || !target.payload) return;

      const nextText =
        target.kind === 'text' ? (patch.text ?? target.payload.text ?? '') : undefined;
      const smart =
        target.kind === 'text' && nextText !== undefined
          ? detectSmartContent(nextText)
          : undefined;

      const nextPayload: DecryptedClipPayload = {
        ...target.payload,
        ...(nextText !== undefined ? { text: nextText } : {}),
        title: patch.title,
        tags: patch.tags && patch.tags.length > 0 ? patch.tags : undefined,
        ...(smart ? { smartType: smart.smartType, smartMeta: smart.smartMeta } : {}),
      };

      const nextPinned = patch.pinned ?? target.pinned;
      const encPayload = await encryptClipPayload(
        mobileCryptoAdapter,
        state.encKeyB64,
        state.vaultId,
        clipId,
        nextPayload
      );

      let dedupHmac: string | null = null;
      if (target.kind === 'text' && !nextPinned && !target.burnAfterCopy && nextText) {
        const canonical = canonicalizeForDedup(nextText);
        if (canonical) {
          dedupHmac = await mobileCryptoAdapter.hmacDedup(state.dedupKeyB64, canonical);
        }
      }

      const now = Date.now();
      const updated: LocalClip = {
        ...target,
        payload: nextPayload,
        encPayload,
        dedupHmac,
        pinned: nextPinned,
        updatedAt: now,
        expiresAt: nextPinned ? null : target.expiresAt,
        pendingSync: true,
      };

      const nextClips = sortClips(
        state.clips.map((c) => (c.id === clipId ? updated : c))
      );

      mutationQueue.enqueuePatch(
        clipId,
        {
          encPayload,
          dedupHmac,
          pinned: nextPinned,
          ttlMs: nextPinned ? null : useSettingsStore.getState().defaultTtlMs,
        },
        now
      );

      set({ clips: nextClips, pendingCount: mutationQueue.size() });
      await Promise.all([
        persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, state.lastSyncedAt),
        persistEncryptedQueue(state.vaultId, state.encKeyB64),
      ]);
      void get().flushOfflineQueue();
    },

    togglePin: async (clipId) => {
      const state = get();
      const target = state.clips.find((c) => c.id === clipId);
      if (!target || target.burnAfterCopy) return;

      const nextPinned = !target.pinned;
      const now = Date.now();
      const defaultTtl = useSettingsStore.getState().defaultTtlMs;
      const nextClips = state.clips.map((c) =>
        c.id === clipId
          ? {
              ...c,
              pinned: nextPinned,
              expiresAt: nextPinned ? null : defaultTtl ? now + defaultTtl : null,
              pendingSync: true,
            }
          : c
      );

      mutationQueue.enqueuePatch(
        clipId,
        {
          pinned: nextPinned,
          ttlMs: nextPinned ? null : defaultTtl,
        },
        now
      );

      set({ clips: nextClips, pendingCount: mutationQueue.size() });
      await Promise.all([
        persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, state.lastSyncedAt),
        persistEncryptedQueue(state.vaultId, state.encKeyB64),
      ]);
      void get().flushOfflineQueue();
    },

    deleteClip: async (clipId) => {
      const state = get();
      const snapshot = state.clips.find((c) => c.id === clipId) ?? null;
      if (!snapshot) return null;

      const nextClips = state.clips.filter((c) => c.id !== clipId);
      mutationQueue.enqueueDelete(clipId, Date.now());
      set({ clips: nextClips, pendingCount: mutationQueue.size() });
      await Promise.all([
        persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, state.lastSyncedAt),
        persistEncryptedQueue(state.vaultId, state.encKeyB64),
      ]);
      void get().flushOfflineQueue();
      return snapshot;
    },

    deleteClips: async (clipIds) => {
      const idSet = new Set(clipIds);
      if (idSet.size === 0) return 0;
      const state = get();
      const existingIds = state.clips.filter((c) => idSet.has(c.id)).map((c) => c.id);
      if (existingIds.length === 0) return 0;

      const now = Date.now();
      for (const id of existingIds) {
        mutationQueue.enqueueDelete(id, now);
      }
      const existingSet = new Set(existingIds);
      const nextClips = state.clips.filter((c) => !existingSet.has(c.id));
      set({ clips: nextClips, pendingCount: mutationQueue.size() });
      await Promise.all([
        persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, state.lastSyncedAt),
        persistEncryptedQueue(state.vaultId, state.encKeyB64),
      ]);
      void get().flushOfflineQueue();
      return existingIds.length;
    },

    clearUnpinnedClips: async () => {
      const ids = get()
        .clips.filter((c) => !c.pinned)
        .map((c) => c.id);
      if (ids.length === 0) return 0;
      const count = await get().deleteClips(ids);
      void get().refreshStorageStatus();
      return count;
    },

    restoreDeletedClip: async (clip) => {
      if (clip.kind === 'text' && clip.payload?.text) {
        await get().createTextClip({
          text: clip.payload.text,
          title: clip.payload.title,
          tags: clip.payload.tags,
          pinned: clip.pinned,
          burnAfterCopy: false,
        });
      }
    },

    consumeBurnClip: async (clipId) => {
      const state = get();
      if (!apiClient || !state.vaultId || !state.encKeyB64) {
        throw new Error('Not connected to vault.');
      }
      try {
        const res = await apiClient.consumeClip(clipId);
        const decrypted = await decryptClipPayload(
          mobileCryptoAdapter,
          state.encKeyB64,
          state.vaultId,
          res.id,
          res.encPayload
        );
        const nextClips = state.clips.filter((c) => c.id !== clipId);
        set({ clips: nextClips });
        void persistEncryptedClips(state.vaultId, state.encKeyB64, nextClips, state.lastSyncedAt);
        return decrypted.text ?? '';
      } catch (err) {
        if (err instanceof XclipApiError && err.status === 410) {
          set((prev) => ({ clips: prev.clips.filter((c) => c.id !== clipId) }));
          throw new Error('This burn clip was already consumed or expired.');
        }
        throw err;
      }
    },

    ensureImageLoaded: async (clipId, variant) => {
      const state = get();
      if (!apiClient || !state.vaultId || !state.encKeyB64) return null;
      const clip = state.clips.find((c) => c.id === clipId);
      if (!clip || clip.kind !== 'image') return null;

      if (variant === 'thumb' && clip.localThumbUri) return clip.localThumbUri;
      if (variant === 'full' && clip.localFullUri) return clip.localFullUri;
      if (!clip.blobReady) return null;

      try {
        const uri = await fetchAndDecryptImage({
          api: apiClient,
          encKeyB64: state.encKeyB64,
          vaultId: state.vaultId,
          clipId,
          variant,
          mimeType: clip.payload?.image?.mimeType,
        });
        set((prev) => ({
          clips: prev.clips.map((c) =>
            c.id === clipId
              ? variant === 'thumb'
                ? { ...c, localThumbUri: uri }
                : { ...c, localFullUri: uri }
              : c
          ),
        }));
        return uri;
      } catch {
        return null;
      }
    },

    refreshDevices: async () => {
      if (!apiClient) return;
      const res = await apiClient.listDevices();
      set({ devices: res.devices });
    },

    refreshStorageStatus: async () => {
      if (!apiClient) return;
      try {
        const storageStatus = await apiClient.getStorageStatus();
        set({ storageStatus });
      } catch {
        // Non-fatal telemetry refresh
      }
    },

    revokeDevice: async (targetDeviceId) => {
      if (!apiClient) return;
      await apiClient.deleteDevice(targetDeviceId);
      if (targetDeviceId === get().deviceId) {
        await get().handleRevokedDevice();
        return;
      }
      set((prev) => ({
        devices: prev.devices.filter((d) => d.id !== targetDeviceId),
      }));
    },

    updateServerUrl: async (nextUrl) => {
      const state = get();
      if (!state.vaultKeyB64) {
        set({ serverUrl: normalizeServerUrlInput(nextUrl) });
        return;
      }
      await registerAndConnectVault({
        serverUrl: nextUrl,
        vaultKeyB64: state.vaultKeyB64,
        deviceName: state.deviceName,
      });
    },

    updateRetentionTtl: async (ttlMs) => {
      useSettingsStore.getState().setDefaultTtlMs(ttlMs);
      if (apiClient) {
        await apiClient.patchSettings({ defaultTtlMs: ttlMs });
      }
    },

    rotateVaultKey: async () => {
      const state = get();
      if (!apiClient || !state.vaultKeyB64) {
        throw new Error('Vault is not paired.');
      }

      const preservedTextClips = state.clips.filter(
        (c) => c.kind === 'text' && !c.burnAfterCopy && c.payload?.text
      );

      const nextVaultKeyB64 = await generateVaultKey(mobileCryptoAdapter);
      const nextDerived = await mobileCryptoAdapter.deriveVaultKeys(nextVaultKeyB64);

      // Transfer single-tenant ownership lock first
      await apiClient.rotateOwner(nextDerived.vaultId);

      // Register this device on the rotated vault
      await registerAndConnectVault({
        serverUrl: state.serverUrl,
        vaultKeyB64: nextVaultKeyB64,
        deviceName: state.deviceName,
      });

      // Re-encrypt pinned clips first so Vault snippets survive key rotation
      for (const clip of preservedTextClips.filter((c) => c.pinned)) {
        if (clip.payload?.text) {
          await get().createTextClip({
            text: clip.payload.text,
            title: clip.payload.title,
            tags: clip.payload.tags,
            pinned: true,
            burnAfterCopy: false,
          });
        }
      }
    },

    handleRevokedDevice: async () => {
      get().stopSync();
      await deleteVaultCredentials();
      await clearAllAsyncStorageKeys();
      clearImageCache();
      apiClient = null;
      mutationQueue = new OfflineMutationQueue();
      set({
        paired: false,
        revoked: true,
        vaultId: null,
        vaultKeyB64: null,
        encKeyB64: null,
        dedupKeyB64: null,
        authSecret: null,
        deviceId: null,
        deviceToken: null,
        cfAccessClientId: null,
        cfAccessClientSecret: null,
        devices: [],
        clips: [],
        pendingCount: 0,
        lastSyncedAt: 0,
        storageStatus: null,
        realtimeStatus: 'revoked',
      });
    },

    wipeDevice: async () => {
      get().stopSync();
      apiClient = null;
      mutationQueue = new OfflineMutationQueue();
      await Promise.all([
        deleteVaultCredentials(),
        clearPin(),
        clearAllAsyncStorageKeys(),
      ]);
      clearImageCache();
      useSettingsStore.getState().resetSettings();
      useSecurityUiStore.getState().resetSecurityUi();
      set({
        hydrated: true,
        paired: false,
        revoked: false,
        serverUrl: BRAND.defaultServerUrl,
        vaultId: null,
        vaultKeyB64: null,
        encKeyB64: null,
        dedupKeyB64: null,
        authSecret: null,
        deviceId: null,
        deviceToken: null,
        deviceName: 'iPhone',
        cfAccessClientId: null,
        cfAccessClientSecret: null,
        devices: [],
        clips: [],
        realtimeStatus: 'disconnected',
        pendingCount: 0,
        lastSyncedAt: 0,
        lastSyncError: null,
        storageStatus: null,
      });
    },
  };
});

export function getOfflineQueueSnapshot(): OfflineMutation[] {
  return mutationQueue.toJSON();
}
