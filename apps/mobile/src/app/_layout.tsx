import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View, type AppStateStatus } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppLockOverlay } from '@/components/AppLockOverlay';
import { ToastBanner } from '@/components/ToastBanner';
import { parseIncomingDeepLink } from '@/services/deepLink';
import { triggerHapticSuccess } from '@/services/haptics';
import { evaluateAppStateLockTransition } from '@/services/security/lockPolicy';
import { hasPinConfigured } from '@/services/security/pin';
import { useSecurityUiStore } from '@/store/useSecurityUiStore';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useToastStore } from '@/store/useToastStore';
import { useVaultStore } from '@/store/useVaultStore';
import { useAccent } from '@/theme/useAccent';
import { OLED } from '@/theme/tokens';

void SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const router = useRouter();
  const accent = useAccent();

  const settingsHydrated = useSettingsStore((s) => s.hydrated);
  const lockEnabled = useSettingsStore((s) => s.lockEnabled);
  const biometricsEnabled = useSettingsStore((s) => s.biometricsEnabled);
  const relockTimeoutSec = useSettingsStore((s) => s.relockTimeoutSec);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const vaultHydrated = useVaultStore((s) => s.hydrated);
  const paired = useVaultStore((s) => s.paired);
  const hydrateVault = useVaultStore((s) => s.hydrateVault);
  const startSync = useVaultStore((s) => s.startSync);
  const stopSync = useVaultStore((s) => s.stopSync);
  const pullDelta = useVaultStore((s) => s.pullDelta);
  const flushOfflineQueue = useVaultStore((s) => s.flushOfflineQueue);
  const createTextClip = useVaultStore((s) => s.createTextClip);

  const isLocked = useSecurityUiStore((s) => s.isLocked);
  const lockNow = useSecurityUiStore((s) => s.lockNow);

  const toast = useToastStore((s) => s.current);
  const showToast = useToastStore((s) => s.show);
  const dismissToast = useToastStore((s) => s.dismiss);

  const [bootReady, setBootReady] = useState(false);

  const lastBackgroundAtRef = useRef<number | null>(null);
  const pendingCopyLatestRef = useRef(false);
  const bootEvaluatedRef = useRef(false);

  // Hydrate vault credentials + encrypted local clip cache on cold boot
  useEffect(() => {
    void hydrateVault();
  }, [hydrateVault]);

  // Zero-flash cold boot gate: evaluate initial lock BEFORE lifting #000000 bootCover
  useEffect(() => {
    if (!settingsHydrated || !vaultHydrated || bootEvaluatedRef.current) return;
    bootEvaluatedRef.current = true;
    let active = true;

    void (async () => {
      if (lockEnabled) {
        const pinReady = await hasPinConfigured();
        if (active && (biometricsEnabled || pinReady)) {
          lockNow();
        }
      }
      if (active) {
        setBootReady(true);
        void SplashScreen.hideAsync().catch(() => {});
      }
    })();

    return () => {
      active = false;
    };
  }, [settingsHydrated, vaultHydrated, lockEnabled, biometricsEnabled, lockNow]);

  // Realtime sync lifecycle
  useEffect(() => {
    if (!bootReady || !paired) {
      stopSync();
      return;
    }
    startSync();
    void flushOfflineQueue();
    void pullDelta(false);

    return () => {
      stopSync();
    };
  }, [bootReady, paired, startSync, stopSync, flushOfflineQueue, pullDelta]);

  const executeCopyLatest = useCallback(async () => {
    const clips = useVaultStore.getState().clips;
    const newest = clips.find(
      (c) => c.kind === 'text' && !c.burnAfterCopy && !c.sealed && c.payload?.text
    );
    if (!newest?.payload?.text) {
      showToast('No recent text clip to copy', { tone: 'warning' });
      return;
    }
    const copyVal =
      newest.payload.smartType === 'otp' && newest.payload.smartMeta?.otpCode
        ? newest.payload.smartMeta.otpCode
        : newest.payload.text;
    await Clipboard.setStringAsync(copyVal);
    triggerHapticSuccess(useSettingsStore.getState().hapticsEnabled);
    showToast('Latest clip copied to clipboard', { tone: 'success' });
  }, [showToast]);

  // Handle incoming deep links (xclip://capture, xclip://copy-latest, cvpair://v1)
  const handleDeepLinkUrl = useCallback(
    async (rawUrl: string | null) => {
      if (!rawUrl) return;
      const parsed = parseIncomingDeepLink(rawUrl);
      if (parsed.type === 'unknown') return;

      if (parsed.type === 'pair-qr') {
        router.push({
          pathname: '/pair',
          params: { qr: parsed.rawUri },
        });
        return;
      }

      if (parsed.type === 'capture') {
        const vault = useVaultStore.getState();
        if (!vault.paired) {
          showToast('Pair a vault first to capture via Shortcuts', { tone: 'warning' });
          return;
        }
        try {
          // Encrypt & queue even while locked without revealing vault UI
          await createTextClip({
            text: parsed.text,
            title: parsed.title,
            pinned: parsed.pinned,
            burnAfterCopy: parsed.burnAfterCopy,
          });
          triggerHapticSuccess(useSettingsStore.getState().hapticsEnabled);
          if (!useSecurityUiStore.getState().isLocked) {
            showToast(
              parsed.burnAfterCopy
                ? 'Captured & sealed (burn after paste)'
                : 'Captured & synced to vault',
              { tone: 'success' }
            );
          }
        } catch (err) {
          showToast(
            err instanceof Error ? err.message : 'Shortcut capture failed',
            { tone: 'danger' }
          );
        }
        return;
      }

      if (parsed.type === 'copy-latest') {
        if (useSecurityUiStore.getState().isLocked) {
          pendingCopyLatestRef.current = true;
          return;
        }
        await executeCopyLatest();
      }
    },
    [createTextClip, executeCopyLatest, router, showToast]
  );

  useEffect(() => {
    if (!bootReady) return;
    void Linking.getInitialURL().then((url) => {
      if (url) void handleDeepLinkUrl(url);
    });
    const sub = Linking.addEventListener('url', (event) => {
      void handleDeepLinkUrl(event.url);
    });
    return () => {
      sub.remove();
    };
  }, [bootReady, handleDeepLinkUrl]);

  // Anti-loop AppState re-lock policy & foreground delta refresh
  useEffect(() => {
    const subscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        void (async () => {
          const settings = useSettingsStore.getState();
          const sec = useSecurityUiStore.getState();
          const pinReady = settings.lockEnabled ? await hasPinConfigured() : false;

          const decision = evaluateAppStateLockTransition({
            nextState,
            now: Date.now(),
            lastBackgroundAt: lastBackgroundAtRef.current,
            lockEnabled: settings.lockEnabled,
            hasUnlockCredential: settings.biometricsEnabled || pinReady,
            relockTimeoutSec: settings.relockTimeoutSec,
            isLocked: sec.isLocked,
            biometricInFlight: sec.biometricInFlight,
          });

          lastBackgroundAtRef.current = decision.nextLastBackgroundAt;

          if (decision.shouldLock) {
            sec.lockNow();
            return;
          }

          if (nextState === 'active' && !sec.isLocked && useVaultStore.getState().paired) {
            void useVaultStore.getState().flushOfflineQueue();
            void useVaultStore.getState().pullDelta(false);
          }
        })();
      }
    );

    return () => {
      subscription.remove();
    };
  }, [relockTimeoutSec]);

  const handleUnlocked = useCallback(() => {
    if (pendingCopyLatestRef.current) {
      pendingCopyLatestRef.current = false;
      void executeCopyLatest();
    }
    if (useVaultStore.getState().paired) {
      void useVaultStore.getState().flushOfflineQueue();
      void useVaultStore.getState().pullDelta(false);
    }
  }, [executeCopyLatest]);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <StatusBar style="light" />

        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: OLED.black },
            animation: 'fade',
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="pair"
            options={{ animation: 'slide_from_bottom' }}
          />
          <Stack.Screen
            name="clip/[id]"
            options={{ animation: 'fade_from_bottom' }}
          />
        </Stack>

        {!isLocked ? (
          <ToastBanner
            toast={toast}
            accentColor={accent.primary}
            onDismiss={dismissToast}
          />
        ) : null}

        <AppLockOverlay
          accentColor={accent.primary}
          accentTint={accent.tint}
          accentBorder={accent.border}
          biometricsEnabled={biometricsEnabled}
          hapticsEnabled={hapticsEnabled}
          onUnlocked={handleUnlocked}
        />

        {/* Zero-flash opaque #000000 boot cover until hydration + lock check finish */}
        {!bootReady ? <View style={styles.bootCover} /> : null}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: OLED.black,
  },
  bootCover: {
    ...StyleSheet.absoluteFill,
    backgroundColor: OLED.black,
    zIndex: 10002,
  },
});
