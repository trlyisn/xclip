import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_ACCENT_ID, type AccentId } from '@xclip/shared';
import type { RelockTimeoutOption } from '@/services/security/lockPolicy';
import { ASYNC_STORAGE_KEYS, zustandAsyncStorage } from '@/store/storage';
import { syncPrivacyShieldToNative } from '@/services/nativeBridge';

export type ImageQualityPreset = 'high' | 'balanced';

export interface SettingsState {
  accentId: AccentId;
  auroraEnabled: boolean;
  hapticsEnabled: boolean;
  imageQuality: ImageQualityPreset;
  lockEnabled: boolean;
  biometricsEnabled: boolean;
  relockTimeoutSec: RelockTimeoutOption;
  privacyShieldEnabled: boolean;
  defaultTtlMs: number | null;
  hydrated: boolean;

  setAccentId: (accentId: AccentId) => void;
  setAuroraEnabled: (enabled: boolean) => void;
  setHapticsEnabled: (enabled: boolean) => void;
  setImageQuality: (quality: ImageQualityPreset) => void;
  setLockEnabled: (enabled: boolean) => void;
  setBiometricsEnabled: (enabled: boolean) => void;
  setRelockTimeoutSec: (sec: RelockTimeoutOption) => void;
  setPrivacyShieldEnabled: (enabled: boolean) => void;
  setDefaultTtlMs: (ttlMs: number | null) => void;
  markHydrated: () => void;
  resetSettings: () => void;
}

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const INITIAL_PERSISTED_STATE = {
  accentId: DEFAULT_ACCENT_ID as AccentId,
  auroraEnabled: true,
  hapticsEnabled: true,
  imageQuality: 'high' as ImageQualityPreset,
  lockEnabled: false,
  biometricsEnabled: true,
  relockTimeoutSec: 60 as RelockTimeoutOption,
  privacyShieldEnabled: true,
  defaultTtlMs: DEFAULT_TTL_MS as number | null,
};

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      ...INITIAL_PERSISTED_STATE,
      hydrated: false,

      setAccentId: (accentId) => set({ accentId }),
      setAuroraEnabled: (auroraEnabled) => set({ auroraEnabled }),
      setHapticsEnabled: (hapticsEnabled) => set({ hapticsEnabled }),
      setImageQuality: (imageQuality) => set({ imageQuality }),
      setLockEnabled: (lockEnabled) => set({ lockEnabled }),
      setBiometricsEnabled: (biometricsEnabled) => set({ biometricsEnabled }),
      setRelockTimeoutSec: (relockTimeoutSec) => set({ relockTimeoutSec }),
      setPrivacyShieldEnabled: (privacyShieldEnabled) => {
        set({ privacyShieldEnabled });
        void syncPrivacyShieldToNative(privacyShieldEnabled);
      },
      setDefaultTtlMs: (defaultTtlMs) => set({ defaultTtlMs }),
      markHydrated: () => set({ hydrated: true }),
      resetSettings: () => {
        set({ ...INITIAL_PERSISTED_STATE, hydrated: true });
        void syncPrivacyShieldToNative(INITIAL_PERSISTED_STATE.privacyShieldEnabled);
      },
    }),
    {
      name: ASYNC_STORAGE_KEYS.settings,
      storage: zustandAsyncStorage,
      partialize: (state) => ({
        accentId: state.accentId,
        auroraEnabled: state.auroraEnabled,
        hapticsEnabled: state.hapticsEnabled,
        imageQuality: state.imageQuality,
        lockEnabled: state.lockEnabled,
        biometricsEnabled: state.biometricsEnabled,
        relockTimeoutSec: state.relockTimeoutSec,
        privacyShieldEnabled: state.privacyShieldEnabled,
        defaultTtlMs: state.defaultTtlMs,
      }),
      onRehydrateStorage: () => (state) => {
        const privacyShield = state?.privacyShieldEnabled ?? true;
        void syncPrivacyShieldToNative(privacyShield);
        if (state) {
          state.markHydrated();
        } else {
          useSettingsStore.setState({ hydrated: true });
        }
      },
    }
  )
);

export function getImageQualityLimits(preset: ImageQualityPreset): {
  maxBytes: number;
  maxDimension: number;
  thumbMaxDimension: number;
} {
  if (preset === 'balanced') {
    return {
      maxBytes: 3 * 1024 * 1024,
      maxDimension: 1600,
      thumbMaxDimension: 320,
    };
  }
  return {
    maxBytes: 10 * 1024 * 1024,
    maxDimension: 2560,
    thumbMaxDimension: 320,
  };
}
