import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { base64urlEncode, encodeQrPairing, nobleCryptoAdapter } from '@xclip/shared';
import * as clipNative from '../modules/clip-native/src';
import { ASYNC_STORAGE_KEYS, SECURE_STORAGE_KEYS } from '@/store/storage';
import { useSettingsStore } from '@/store/useSettingsStore';
import { getOfflineQueueSnapshot, useVaultStore } from '@/store/useVaultStore';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      __store: store,
      getItem: jest.fn(async (key: string) => store.get(key) ?? null),
      setItem: jest.fn(async (key: string, val: string) => {
        store.set(key, val);
      }),
      removeItem: jest.fn(async (key: string) => {
        store.delete(key);
      }),
      multiRemove: jest.fn(async (keys: string[]) => {
        for (const k of keys) store.delete(k);
      }),
    },
  };
});

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, val: string) => {
      store.set(key, val);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
});

jest.mock('expo-crypto', () => {
  let seed = 1;
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    getRandomBytesAsync: jest.fn(async (n: number) => {
      const out = new Uint8Array(n);
      const base = seed++;
      for (let i = 0; i < n; i++) {
        out[i] = (base * 37 + i * 13) & 0xff;
      }
      return out;
    }),
    digestStringAsync: jest.fn(async (_alg: string, input: string) => `hash:${input}`),
  };
});

jest.mock('expo-file-system', () => {
  class MockFile {
    uri: string;
    exists = false;
    constructor(...parts: unknown[]) {
      this.uri = parts.map(String).join('/');
    }
    delete() {}
    info() {
      return { size: 0, modificationTime: 0 };
    }
  }
  class MockDirectory {
    uri: string;
    exists = false;
    constructor(...parts: unknown[]) {
      this.uri = parts.map(String).join('/');
    }
    create() {}
    delete() {}
    list() {
      return [];
    }
  }
  return {
    File: MockFile,
    Directory: MockDirectory,
    Paths: { cache: new MockDirectory('file:///cache') },
  };
});

jest.mock('../modules/clip-native/src', () => ({
  isNativeAvailable: jest.fn(() => false),
  isNativePasteButtonAvailable: jest.fn(() => false),
  isNativeQrScannerAvailable: jest.fn(() => false),
  setPrivacyShieldEnabled: jest.fn(async () => {}),
  copyImageFromFile: jest.fn(async () => false),
  prepareImageFromFile: jest.fn(),
  NativeCrypto: {
    isAvailable: () => false,
  },
  NativePasteButton: () => null,
  NativeQrScannerView: () => null,
}));

const asyncStorageMap = (
  AsyncStorage as unknown as { __store: Map<string, string> }
).__store;
const secureStoreMap = (
  SecureStore as unknown as { __store: Map<string, string> }
).__store;
const setPrivacyShieldMock = clipNative.setPrivacyShieldEnabled as jest.Mock;

describe('Settings hydration, encrypted cache & offline queue', () => {
  beforeEach(() => {
    asyncStorageMap.clear();
    secureStoreMap.clear();
    setPrivacyShieldMock.mockClear();
  });

  it('syncs privacyShieldEnabled to native bridge on toggle and resets cleanly', () => {
    useSettingsStore.getState().setPrivacyShieldEnabled(false);
    expect(useSettingsStore.getState().privacyShieldEnabled).toBe(false);
    expect(setPrivacyShieldMock).toHaveBeenCalledWith(false);

    useSettingsStore.getState().setPrivacyShieldEnabled(true);
    expect(setPrivacyShieldMock).toHaveBeenCalledWith(true);

    useSettingsStore.getState().resetSettings();
    expect(useSettingsStore.getState().hydrated).toBe(true);
  });

  it('hydrates unpaired vault cleanly when SecureStore is empty', async () => {
    await useVaultStore.getState().hydrateVault();
    expect(useVaultStore.getState().hydrated).toBe(true);
    expect(useVaultStore.getState().paired).toBe(false);
  });

  it('encrypts created text clips into AsyncStorage, queues mutations, and decrypts on re-hydration', async () => {
    const rawKey = new Uint8Array(32).fill(42);
    const vaultKeyB64 = base64urlEncode(rawKey);
    const derived = await nobleCryptoAdapter.deriveVaultKeys(vaultKeyB64);

    secureStoreMap.set(
      SECURE_STORAGE_KEYS.vaultCredentials,
      JSON.stringify({
        version: 1,
        serverUrl: 'https://xclip.lol',
        vaultKeyB64,
        vaultId: derived.vaultId,
        deviceId: 'dev-ios-1',
        deviceToken: 'tok-secret-1',
        deviceName: 'iPhone',
      })
    );

    // Hydrate with saved creds
    await useVaultStore.getState().hydrateVault();
    expect(useVaultStore.getState().paired).toBe(true);
    expect(useVaultStore.getState().vaultId).toBe(derived.vaultId);

    // Mock fetch failing offline so mutation remains queued
    const prevFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;

    try {
      const clip = await useVaultStore.getState().createTextClip({
        text: 'Your verification code is 482910',
      });

      expect(clip.payload?.smartType).toBe('otp');
      expect(clip.payload?.smartMeta?.otpCode).toBe('482910');
      expect(clip.dedupHmac).toBeTruthy();
      expect(useVaultStore.getState().pendingCount).toBe(1);
      expect(getOfflineQueueSnapshot()).toHaveLength(1);

      // Verify cache in AsyncStorage is encrypted (plaintext never stored in clear!)
      const rawCache = asyncStorageMap.get(ASYNC_STORAGE_KEYS.clipsCache);
      expect(rawCache).toBeTruthy();
      expect(rawCache!.startsWith('v1.')).toBe(true);
      expect(rawCache).not.toContain('482910');

      // Also verify burn-after-paste clips omit dedupHmac and are sealed locally
      const burnClip = await useVaultStore.getState().createTextClip({
        text: 'super-secret-password',
        burnAfterCopy: true,
      });
      expect(burnClip.sealed).toBe(true);
      expect(burnClip.payload).toBeNull();
      expect(burnClip.dedupHmac).toBeNull();
      expect(useVaultStore.getState().pendingCount).toBe(2);

      // Simulate cold boot RAM wipe & re-hydrate from encrypted AsyncStorage cache
      useVaultStore.setState({
        hydrated: false,
        paired: false,
        clips: [],
        pendingCount: 0,
      });

      await useVaultStore.getState().hydrateVault();
      expect(useVaultStore.getState().hydrated).toBe(true);
      expect(useVaultStore.getState().paired).toBe(true);
      expect(useVaultStore.getState().clips).toHaveLength(2);
      expect(useVaultStore.getState().pendingCount).toBe(2);
      const recoveredOtp = useVaultStore
        .getState()
        .clips.find((c) => c.id === clip.id);
      expect(recoveredOtp?.payload?.text).toBe('Your verification code is 482910');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('extracts and persists Cloudflare Access credentials from QR pairing and updateCfAccess', async () => {
    const rawKey = new Uint8Array(32).fill(7);
    const vaultKeyB64 = base64urlEncode(rawKey);
    const derived = await nobleCryptoAdapter.deriveVaultKeys(vaultKeyB64);

    const qrUri = encodeQrPairing({
      serverUrl: 'https://xclip.lol',
      vaultKeyB64,
      cfAccessClientId: 'cid-123.access',
      cfAccessClientSecret: 'csec-456',
    });

    const prevFetch = globalThis.fetch;
    const seenHeaders: Record<string, string>[] = [];
    globalThis.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      seenHeaders.push({
        cid: h.get('CF-Access-Client-Id') ?? '',
        csec: h.get('CF-Access-Client-Secret') ?? '',
      });
      if (_url.includes('/devices/register')) {
        return new Response(
          JSON.stringify({
            device: {
              id: 'dev-qr-1',
              name: 'iPhone',
              platform: 'ios',
              createdAt: 1,
              lastSeenAt: 1,
            },
            deviceToken: 'tok-qr-1',
            settings: { defaultTtlMs: 604800000 },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (_url.includes('/clips')) {
        return new Response(
          JSON.stringify({
            clips: [],
            tombstones: [],
            serverTime: 100,
            settings: { defaultTtlMs: 604800000 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (_url.includes('/devices')) {
        return new Response(JSON.stringify({ devices: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (_url.includes('/storage')) {
        return new Response(
          JSON.stringify({ usedBytes: 2048, maxBytes: 5368709120, singleTenant: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ticket: 't1', expiresAt: Date.now() + 30_000 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    try {
      await useVaultStore.getState().pairWithQrUri(qrUri, 'iPhone');
      expect(useVaultStore.getState().vaultId).toBe(derived.vaultId);
      expect(useVaultStore.getState().cfAccessClientId).toBe('cid-123.access');
      expect(useVaultStore.getState().cfAccessClientSecret).toBe('csec-456');
      expect(seenHeaders[0]).toEqual({ cid: 'cid-123.access', csec: 'csec-456' });

      const stored = JSON.parse(secureStoreMap.get(SECURE_STORAGE_KEYS.vaultCredentials)!);
      expect(stored.cfAccessClientId).toBe('cid-123.access');
      expect(stored.cfAccessClientSecret).toBe('csec-456');

      await useVaultStore.getState().refreshStorageStatus();
      expect(useVaultStore.getState().storageStatus).toEqual({
        usedBytes: 2048,
        maxBytes: 5368709120,
        singleTenant: true,
      });

      const pinned = await useVaultStore.getState().createTextClip({ text: 'keep me', pinned: true });
      await useVaultStore.getState().createTextClip({ text: 'drop me', pinned: false });
      const clearedCount = await useVaultStore.getState().clearUnpinnedClips();
      expect(clearedCount).toBe(1);
      expect(useVaultStore.getState().clips.map((c) => c.id)).toEqual([pinned.id]);

      await useVaultStore.getState().updateCfAccess(null);
      expect(useVaultStore.getState().cfAccessClientId).toBeNull();
      const cleared = JSON.parse(secureStoreMap.get(SECURE_STORAGE_KEYS.vaultCredentials)!);
      expect(cleared.cfAccessClientId).toBeUndefined();
      useVaultStore.getState().stopSync();
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
