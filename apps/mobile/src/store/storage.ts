import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { createJSONStorage } from 'zustand/middleware';

export const ASYNC_STORAGE_KEYS = {
  settings: 'xclip.settings.v1',
  clipsCache: 'xclip.clips.enc.v1',
  offlineQueue: 'xclip.queue.enc.v1',
  syncMeta: 'xclip.sync.meta.v1',
} as const;

export const SECURE_STORAGE_KEYS = {
  vaultCredentials: 'xclip.vault.creds.v1',
  pinRecord: 'xclip.security.pin.v1',
} as const;

export interface StoredVaultCredentials {
  version: 1;
  serverUrl: string;
  vaultKeyB64: string;
  vaultId: string;
  deviceId: string;
  deviceToken: string;
  deviceName: string;
  cfAccessClientId?: string;
  cfAccessClientSecret?: string;
}

export const zustandAsyncStorage = createJSONStorage(() => AsyncStorage);

export async function readVaultCredentials(): Promise<StoredVaultCredentials | null> {
  try {
    const raw = await SecureStore.getItemAsync(SECURE_STORAGE_KEYS.vaultCredentials);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredVaultCredentials>;
    if (
      parsed.version !== 1 ||
      typeof parsed.serverUrl !== 'string' ||
      typeof parsed.vaultKeyB64 !== 'string' ||
      typeof parsed.vaultId !== 'string' ||
      typeof parsed.deviceId !== 'string' ||
      typeof parsed.deviceToken !== 'string'
    ) {
      return null;
    }
    const ci =
      typeof parsed.cfAccessClientId === 'string'
        ? parsed.cfAccessClientId.trim()
        : '';
    const cs =
      typeof parsed.cfAccessClientSecret === 'string'
        ? parsed.cfAccessClientSecret.trim()
        : '';

    return {
      version: 1,
      serverUrl: parsed.serverUrl,
      vaultKeyB64: parsed.vaultKeyB64,
      vaultId: parsed.vaultId,
      deviceId: parsed.deviceId,
      deviceToken: parsed.deviceToken,
      deviceName: typeof parsed.deviceName === 'string' ? parsed.deviceName : 'iPhone',
      ...(ci && cs ? { cfAccessClientId: ci, cfAccessClientSecret: cs } : {}),
    };
  } catch {
    return null;
  }
}

export async function saveVaultCredentials(creds: StoredVaultCredentials): Promise<void> {
  await SecureStore.setItemAsync(
    SECURE_STORAGE_KEYS.vaultCredentials,
    JSON.stringify(creds)
  );
}

export async function deleteVaultCredentials(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(SECURE_STORAGE_KEYS.vaultCredentials);
  } catch {
    // Ignore missing entry
  }
}

export async function clearAllAsyncStorageKeys(): Promise<void> {
  await AsyncStorage.multiRemove(Object.values(ASYNC_STORAGE_KEYS));
}
