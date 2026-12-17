import React, { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { BRAND } from '@xclip/shared';
import { hasPinConfigured, verifyPin } from '@/services/security/pin';
import { useSecurityUiStore } from '@/store/useSecurityUiStore';
import { FONTS, OLED, RADII, SPACING } from '@/theme/tokens';

export interface AppLockOverlayProps {
  accentColor: string;
  accentTint: string;
  accentBorder: string;
  biometricsEnabled: boolean;
  hapticsEnabled: boolean;
  onUnlocked?: () => void;
}

const KEYPAD_ROWS: readonly (readonly string[])[] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['bio', '0', 'del'],
];

/**
 * Pure OLED #000000 Lock Overlay (NO Aurora background).
 * Supports Face ID / Touch ID + salted SHA-256 PIN fallback in BOTH portrait & landscape.
 */
export function AppLockOverlay({
  accentColor,
  accentTint,
  accentBorder,
  biometricsEnabled,
  hapticsEnabled,
  onUnlocked,
}: AppLockOverlayProps) {
  const isLocked = useSecurityUiStore((s) => s.isLocked);
  const lockSessionId = useSecurityUiStore((s) => s.lockSessionId);
  const unlock = useSecurityUiStore((s) => s.unlock);
  const setBiometricInFlight = useSecurityUiStore((s) => s.setBiometricInFlight);

  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;

  const [pinInput, setPinInput] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [pinAvailable, setPinAvailable] = useState(false);
  const [bioAvailable, setBioAvailable] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const triggerHaptic = useCallback(
    (style: 'light' | 'success' | 'error') => {
      if (!hapticsEnabled) return;
      if (style === 'light') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } else if (style === 'success') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      }
    },
    [hapticsEnabled]
  );

  const completeUnlock = useCallback(() => {
    setPinInput('');
    setErrorText(null);
    triggerHaptic('success');
    unlock();
    onUnlocked?.();
  }, [onUnlocked, triggerHaptic, unlock]);

  const runBiometricAuth = useCallback(async () => {
    if (!biometricsEnabled) return;
    try {
      const hasHw = await LocalAuthentication.hasHardwareAsync();
      const enrolled = await LocalAuthentication.isEnrolledAsync();
      if (!hasHw || !enrolled) {
        setBioAvailable(false);
        return;
      }
      setBioAvailable(true);
      setBiometricInFlight(true);
      const res = await LocalAuthentication.authenticateAsync({
        promptMessage: `Unlock ${BRAND.displayName}`,
        cancelLabel: 'Use PIN',
        disableDeviceFallback: false,
      });
      setBiometricInFlight(false);
      if (res.success) {
        completeUnlock();
      }
    } catch {
      setBiometricInFlight(false);
    }
  }, [biometricsEnabled, completeUnlock, setBiometricInFlight]);

  useEffect(() => {
    if (!isLocked) return;
    let active = true;
    void (async () => {
      const [hasPin, hasHw, enrolled] = await Promise.all([
        hasPinConfigured(),
        LocalAuthentication.hasHardwareAsync().catch(() => false),
        LocalAuthentication.isEnrolledAsync().catch(() => false),
      ]);
      if (!active) return;
      setPinAvailable(hasPin);
      const canBio = Boolean(biometricsEnabled && hasHw && enrolled);
      setBioAvailable(canBio);
      setPinInput('');
      setErrorText(null);
      if (canBio) {
        await runBiometricAuth();
      }
    })();
    return () => {
      active = false;
    };
  }, [isLocked, lockSessionId, biometricsEnabled, runBiometricAuth]);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (verifying || candidate.length < 4) return;
      setVerifying(true);
      const ok = await verifyPin(candidate);
      setVerifying(false);
      if (ok) {
        completeUnlock();
      } else {
        triggerHaptic('error');
        setErrorText('Incorrect PIN');
        setPinInput('');
      }
    },
    [completeUnlock, triggerHaptic, verifying]
  );

  const handleKeyPress = useCallback(
    (key: string) => {
      if (key === 'bio') {
        void runBiometricAuth();
        return;
      }
      if (key === 'del') {
        triggerHaptic('light');
        setPinInput((prev) => prev.slice(0, -1));
        setErrorText(null);
        return;
      }
      triggerHaptic('light');
      setErrorText(null);
      setPinInput((prev) => {
        if (prev.length >= 8) return prev;
        const next = prev + key;
        if (next.length === 4 || next.length === 6) {
          void verifyPin(next).then((matched) => {
            if (matched) {
              completeUnlock();
            }
          });
        }
        return next;
      });
    },
    [completeUnlock, runBiometricAuth, triggerHaptic]
  );

  if (!isLocked) return null;

  const keySize = isLandscape ? 54 : 68;

  const statusBlock = (
    <View style={[styles.statusBlock, isLandscape && styles.statusBlockLandscape]}>
      <View
        style={[
          styles.lockBadge,
          { backgroundColor: accentTint, borderColor: accentBorder },
        ]}
      >
        <Ionicons name="lock-closed" size={26} color={accentColor} />
      </View>
      <Text style={styles.title}>Vault Locked</Text>
      <Text style={styles.subtitle}>
        {pinAvailable
          ? 'Authenticate with Face ID or enter your PIN'
          : 'Authenticate with Face ID to unlock your clipboard'}
      </Text>

      {pinAvailable ? (
        <View style={styles.dotsRow}>
          {Array.from({ length: Math.max(4, Math.min(8, pinInput.length || 4)) }).map(
            (_, idx) => {
              const filled = idx < pinInput.length;
              return (
                <View
                  key={idx}
                  style={[
                    styles.pinDot,
                    filled
                      ? { backgroundColor: accentColor, borderColor: accentColor }
                      : undefined,
                  ]}
                />
              );
            }
          )}
        </View>
      ) : null}

      {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}

      {!pinAvailable ? (
        <Pressable
          onPress={() => void runBiometricAuth()}
          style={({ pressed }) => [
            styles.bioPrimaryBtn,
            { backgroundColor: accentColor, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <Ionicons name="scan-outline" size={20} color="#000000" />
          <Text style={styles.bioPrimaryText}>Unlock with Face ID</Text>
        </Pressable>
      ) : pinInput.length >= 4 ? (
        <Pressable
          onPress={() => void submitPin(pinInput)}
          disabled={verifying}
          style={({ pressed }) => [
            styles.submitPinBtn,
            {
              backgroundColor: accentTint,
              borderColor: accentBorder,
              opacity: pressed || verifying ? 0.7 : 1,
            },
          ]}
        >
          <Text style={[styles.submitPinText, { color: accentColor }]}>
            {verifying ? 'Checking…' : 'Unlock'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  const keypadBlock = pinAvailable ? (
    <View style={styles.keypad}>
      {KEYPAD_ROWS.map((row, rowIdx) => (
        <View key={rowIdx} style={styles.keypadRow}>
          {row.map((key) => {
            if (key === 'bio' && !bioAvailable) {
              return <View key={key} style={{ width: keySize, height: keySize }} />;
            }
            return (
              <Pressable
                key={key}
                onPress={() => handleKeyPress(key)}
                accessibilityRole="button"
                accessibilityLabel={
                  key === 'bio' ? 'Use Face ID' : key === 'del' ? 'Delete' : key
                }
                style={({ pressed }) => [
                  styles.keyButton,
                  {
                    width: keySize,
                    height: keySize,
                    borderRadius: keySize / 2,
                    backgroundColor: pressed
                      ? 'rgba(255, 255, 255, 0.16)'
                      : 'rgba(255, 255, 255, 0.06)',
                  },
                ]}
              >
                {key === 'bio' ? (
                  <Ionicons name="scan-outline" size={22} color={accentColor} />
                ) : key === 'del' ? (
                  <Ionicons
                    name="backspace-outline"
                    size={22}
                    color={OLED.textSecondary}
                  />
                ) : (
                  <Text style={styles.keyText}>{key}</Text>
                )}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  ) : null;

  return (
    <View
      style={[
        styles.overlay,
        {
          paddingTop: insets.top + SPACING.lg,
          paddingBottom: insets.bottom + SPACING.lg,
          paddingLeft: insets.left + SPACING.lg,
          paddingRight: insets.right + SPACING.lg,
        },
      ]}
    >
      <View style={[styles.content, isLandscape && styles.contentLandscape]}>
        {statusBlock}
        {keypadBlock}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: OLED.black,
    zIndex: 10000,
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xxl,
  },
  contentLandscape: {
    maxWidth: 680,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    gap: SPACING.xl,
  },
  statusBlock: {
    alignItems: 'center',
    gap: SPACING.sm,
  },
  statusBlockLandscape: {
    flex: 1,
    maxWidth: 280,
  },
  lockBadge: {
    width: 60,
    height: 60,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.xs,
  },
  title: {
    color: OLED.textPrimary,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  subtitle: {
    color: OLED.textSecondary,
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 260,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: SPACING.md,
    minHeight: 20,
  },
  pinDot: {
    width: 13,
    height: 13,
    borderRadius: RADII.pill,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    backgroundColor: 'transparent',
  },
  errorText: {
    color: OLED.danger,
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
  },
  bioPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.xl,
    paddingVertical: 13,
    borderRadius: RADII.pill,
    marginTop: SPACING.md,
  },
  bioPrimaryText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '700',
  },
  submitPinBtn: {
    paddingHorizontal: SPACING.xl,
    paddingVertical: 9,
    borderRadius: RADII.pill,
    borderWidth: 1,
    marginTop: SPACING.sm,
  },
  submitPinText: {
    fontSize: 14,
    fontWeight: '700',
  },
  keypad: {
    gap: 12,
  },
  keypadRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 18,
  },
  keyButton: {
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyText: {
    color: OLED.textPrimary,
    fontSize: 24,
    fontWeight: '500',
    fontFamily: FONTS.mono,
  },
});
