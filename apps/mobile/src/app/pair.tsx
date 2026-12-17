import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { BRAND, XclipApiError } from '@xclip/shared';
import { AuroraBackground } from '@/components/AuroraBackground';
import { LiquidGlassSurface } from '@/components/LiquidGlassSurface';
import {
  triggerHapticError,
  triggerHapticLight,
  triggerHapticSuccess,
} from '@/services/haptics';
import {
  NativeQrScannerView,
  isNativeQrScannerAvailable,
} from '@/services/nativeBridge';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useToastStore } from '@/store/useToastStore';
import { useVaultStore } from '@/store/useVaultStore';
import { useAccent } from '@/theme/useAccent';
import { FONTS, OLED, RADII, SPACING } from '@/theme/tokens';

type PairMode = 'qr' | 'code' | 'new' | 'recovery';

const MODES: readonly {
  id: PairMode;
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
}[] = [
  { id: 'qr', label: 'Scan QR', icon: 'qr-code-outline' },
  { id: 'code', label: '10-Char Code', icon: 'keypad-outline' },
  { id: 'new', label: 'New Vault', icon: 'add-circle-outline' },
  { id: 'recovery', label: 'Recovery Key', icon: 'key-outline' },
];

export default function PairScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ qr?: string }>();
  const insets = useSafeAreaInsets();
  const accent = useAccent();

  const paired = useVaultStore((s) => s.paired);
  const revoked = useVaultStore((s) => s.revoked);
  const currentServerUrl = useVaultStore((s) => s.serverUrl);
  const pairWithQrUri = useVaultStore((s) => s.pairWithQrUri);
  const pairWithCode = useVaultStore((s) => s.pairWithCode);
  const createNewVault = useVaultStore((s) => s.createNewVault);
  const restoreFromRecoveryKey = useVaultStore((s) => s.restoreFromRecoveryKey);

  const auroraEnabled = useSettingsStore((s) => s.auroraEnabled);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const showToast = useToastStore((s) => s.show);

  const [mode, setMode] = useState<PairMode>('qr');
  const [serverUrl, setServerUrl] = useState(
    currentServerUrl || BRAND.defaultServerUrl
  );
  const [pairCode, setPairCode] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [deviceName, setDeviceName] = useState('iPhone');
  const [accessExpanded, setAccessExpanded] = useState(false);
  const [cfClientId, setCfClientId] = useState('');
  const [cfClientSecret, setCfClientSecret] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [cameraDenied, setCameraDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildConnectOptions = useCallback(() => {
    const ci = cfClientId.trim();
    const cs = cfClientSecret.trim();
    const bs = bootstrapSecret.trim();
    return {
      ...(ci && cs ? { cfAccess: { clientId: ci, clientSecret: cs } } : {}),
      ...(bs ? { bootstrapSecret: bs } : {}),
    };
  }, [bootstrapSecret, cfClientId, cfClientSecret]);

  const formatPairingError = useCallback((err: unknown, fallback: string): string => {
    if (err instanceof XclipApiError && err.code === 'CF_ACCESS_REQUIRED') {
      setAccessExpanded(true);
      return 'Cloudflare Access blocked this request. Enter your Service Token below or scan the Desktop Pair QR.';
    }
    if (err instanceof XclipApiError && err.code === 'BOOTSTRAP_SECRET_REQUIRED') {
      setAccessExpanded(true);
      return 'Server Setup Secret required to register the owner vault.';
    }
    return err instanceof Error ? err.message : fallback;
  }, []);

  const qrHandledRef = useRef(false);

  const finishSuccess = useCallback(
    (msg: string) => {
      triggerHapticSuccess(hapticsEnabled);
      showToast(msg, { tone: 'success' });
      router.replace('/(tabs)');
    },
    [hapticsEnabled, router, showToast]
  );

  const handleQrData = useCallback(
    async (rawUri: string) => {
      if (busy || qrHandledRef.current) return;
      qrHandledRef.current = true;
      setBusy(true);
      setError(null);
      try {
        await pairWithQrUri(rawUri, deviceName.trim() || 'iPhone');
        finishSuccess('Paired via QR code');
      } catch (err) {
        qrHandledRef.current = false;
        triggerHapticError(hapticsEnabled);
        setError(formatPairingError(err, 'Invalid pairing QR code'));
      } finally {
        setBusy(false);
      }
    },
    [busy, deviceName, finishSuccess, formatPairingError, hapticsEnabled, pairWithQrUri]
  );

  // Auto-handle deep-linked cvpair://v1 URI if passed via route param
  useEffect(() => {
    const incomingQr = typeof params.qr === 'string' ? params.qr : null;
    if (incomingQr && !qrHandledRef.current) {
      void handleQrData(incomingQr);
    }
  }, [handleQrData, params.qr]);

  const handlePairCodeSubmit = async () => {
    if (!pairCode.trim()) {
      setError('Enter the 10-character code shown on your desktop.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await pairWithCode(
        serverUrl,
        pairCode,
        deviceName.trim() || 'iPhone',
        buildConnectOptions()
      );
      finishSuccess('Device paired securely');
    } catch (err) {
      triggerHapticError(hapticsEnabled);
      if (err instanceof XclipApiError && err.code === 'INVALID_CODE') {
        const left =
          typeof err.attemptsLeft === 'number'
            ? ` (${err.attemptsLeft} attempts remaining)`
            : '';
        setError(`Incorrect pairing code${left}.`);
      } else if (err instanceof XclipApiError && err.status === 410) {
        setError('Pairing code expired or burned. Generate a fresh code on desktop.');
      } else {
        setError(formatPairingError(err, 'Pairing failed'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateVault = async () => {
    setBusy(true);
    setError(null);
    try {
      await createNewVault(
        serverUrl,
        deviceName.trim() || 'iPhone',
        buildConnectOptions()
      );
      finishSuccess('Encrypted vault created');
    } catch (err) {
      triggerHapticError(hapticsEnabled);
      setError(formatPairingError(err, 'Could not create vault'));
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreRecoveryKey = async () => {
    if (!recoveryKey.trim()) {
      setError('Paste your Crockford Base32 recovery key.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await restoreFromRecoveryKey(
        serverUrl,
        recoveryKey,
        deviceName.trim() || 'iPhone',
        buildConnectOptions()
      );
      finishSuccess('Vault restored from Recovery Key');
    } catch (err) {
      triggerHapticError(hapticsEnabled);
      setError(formatPairingError(err, 'Invalid recovery key'));
    } finally {
      setBusy(false);
    }
  };

  const qrNativeReady = isNativeQrScannerAvailable();

  return (
    <View style={styles.container}>
      <AuroraBackground
        enabled={auroraEnabled}
        primaryColor={accent.aurora[0]}
        secondaryColor={accent.aurora[1]}
        tertiaryColor={accent.aurora[2]}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: insets.top + SPACING.lg,
              paddingBottom: insets.bottom + SPACING.xxl,
            },
          ]}
        >
          {/* Top Bar */}
          <View style={styles.topRow}>
            {paired ? (
              <Pressable
                onPress={() => router.back()}
                style={({ pressed }) => [
                  styles.backBtn,
                  { opacity: pressed ? 0.72 : 1 },
                ]}
              >
                <Ionicons name="chevron-back" size={18} color={OLED.textPrimary} />
                <Text style={styles.backText}>Back</Text>
              </Pressable>
            ) : (
              <View />
            )}
            <View
              style={[
                styles.e2ePill,
                { backgroundColor: accent.tint, borderColor: accent.border },
              ]}
            >
              <Ionicons name="lock-closed" size={12} color={accent.text} />
              <Text style={[styles.e2ePillText, { color: accent.text }]}>
                Zero-Knowledge E2EE
              </Text>
            </View>
          </View>

          <View style={styles.hero}>
            <Text style={styles.heroTitle}>{BRAND.displayName}</Text>
            <Text style={styles.heroSubtitle}>
              Pair with your desktop vault or start a fresh zero-signup clipboard vault.
            </Text>
          </View>

          {revoked ? (
            <View style={styles.revokedBanner}>
              <Ionicons name="warning-outline" size={18} color={OLED.danger} />
              <Text style={styles.revokedText}>
                This device was revoked from another device. Local keys have been wiped—pair again to reconnect.
              </Text>
            </View>
          ) : null}

          {/* Mode Tabs */}
          <View style={styles.modeGrid}>
            {MODES.map((m) => {
              const active = mode === m.id;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => {
                    triggerHapticLight(hapticsEnabled);
                    setMode(m.id);
                    setError(null);
                  }}
                  style={[
                    styles.modeBtn,
                    active && {
                      backgroundColor: accent.tint,
                      borderColor: accent.border,
                    },
                  ]}
                >
                  <Ionicons
                    name={m.icon}
                    size={16}
                    color={active ? accent.text : OLED.textSecondary}
                  />
                  <Text
                    style={[
                      styles.modeBtnText,
                      active && { color: accent.text, fontWeight: '700' },
                    ]}
                  >
                    {m.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Active Mode Card */}
          <LiquidGlassSurface
            borderRadius={RADII.xl}
            borderColor={OLED.specularBorder}
            intensity={58}
            contentStyle={styles.cardBody}
          >
            {mode === 'qr' ? (
              <View style={styles.modeBlock}>
                <Text style={styles.blockTitle}>Scan Desktop Pairing QR</Text>
                <Text style={styles.blockSub}>
                  Open {BRAND.displayName} on desktop, click “Pair iPhone”, and point your camera at the QR code. Server URL, encryption key, and Cloudflare Access token configure automatically.
                </Text>

                <View style={styles.scannerBox}>
                  {qrNativeReady && !cameraDenied ? (
                    <>
                      <NativeQrScannerView
                        active={mode === 'qr' && !busy}
                        onCodeScanned={(e) => void handleQrData(e.data)}
                        onPermissionDenied={() => setCameraDenied(true)}
                        style={StyleSheet.absoluteFill}
                      />
                      <View pointerEvents="none" style={styles.reticleFrame}>
                        <View
                          style={[styles.reticleBox, { borderColor: accent.primary }]}
                        />
                      </View>
                    </>
                  ) : (
                    <View style={styles.scannerFallback}>
                      <Ionicons
                        name="camera-outline"
                        size={30}
                        color={OLED.textTertiary}
                      />
                      <Text style={styles.fallbackTitle}>
                        {cameraDenied
                          ? 'Camera access denied'
                          : 'Native QR scanner available on iPhone'}
                      </Text>
                      <Text style={styles.fallbackSub}>
                        {cameraDenied
                          ? 'Allow camera access in iOS Settings, or switch to the 10-Char Code tab.'
                          : 'Use the 10-Char Code or Recovery Key tab when running outside an iOS build.'}
                      </Text>
                    </View>
                  )}
                </View>
              </View>
            ) : null}

            {mode === 'code' ? (
              <View style={styles.modeBlock}>
                <Text style={styles.blockTitle}>Pair with 10-Char Code</Text>
                <Text style={styles.blockSub}>
                  Enter the one-time code from your desktop. Only 3 attempts are allowed before it burns automatically.
                </Text>

                <Text style={styles.fieldLabel}>Server URL</Text>
                <TextInput
                  value={serverUrl}
                  onChangeText={setServerUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder={BRAND.defaultServerUrl}
                  placeholderTextColor={OLED.textTertiary}
                  style={styles.input}
                />

                <Text style={styles.fieldLabel}>Pairing Code</Text>
                <TextInput
                  value={pairCode}
                  onChangeText={(v) => {
                    setPairCode(v.toUpperCase());
                    setError(null);
                  }}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  placeholder="XXXX-XXX-XXX"
                  placeholderTextColor={OLED.textTertiary}
                  style={[styles.input, styles.codeInput]}
                />

                <Text style={styles.fieldLabel}>Device Name</Text>
                <TextInput
                  value={deviceName}
                  onChangeText={setDeviceName}
                  placeholder="iPhone"
                  placeholderTextColor={OLED.textTertiary}
                  style={styles.input}
                />

                <Pressable
                  onPress={() => void handlePairCodeSubmit()}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.submitBtn,
                    {
                      backgroundColor: accent.primary,
                      opacity: pressed || busy ? 0.78 : 1,
                    },
                  ]}
                >
                  {busy ? (
                    <ActivityIndicator color={accent.onPrimary} />
                  ) : (
                    <Text style={[styles.submitBtnText, { color: accent.onPrimary }]}>
                      Pair Device
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : null}

            {mode === 'new' ? (
              <View style={styles.modeBlock}>
                <Text style={styles.blockTitle}>Create New Vault</Text>
                <Text style={styles.blockSub}>
                  Generates a random 256-bit key strictly on this iPhone. Zero accounts, zero passwords—pair your desktop anytime from Settings.
                </Text>

                <Text style={styles.fieldLabel}>Server URL</Text>
                <TextInput
                  value={serverUrl}
                  onChangeText={setServerUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder={BRAND.defaultServerUrl}
                  placeholderTextColor={OLED.textTertiary}
                  style={styles.input}
                />

                <Text style={styles.fieldLabel}>Device Name</Text>
                <TextInput
                  value={deviceName}
                  onChangeText={setDeviceName}
                  placeholder="iPhone"
                  placeholderTextColor={OLED.textTertiary}
                  style={styles.input}
                />

                <Pressable
                  onPress={() => void handleCreateVault()}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.submitBtn,
                    {
                      backgroundColor: accent.primary,
                      opacity: pressed || busy ? 0.78 : 1,
                    },
                  ]}
                >
                  {busy ? (
                    <ActivityIndicator color={accent.onPrimary} />
                  ) : (
                    <Text style={[styles.submitBtnText, { color: accent.onPrimary }]}>
                      Create Encrypted Vault
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : null}

            {mode === 'recovery' ? (
              <View style={styles.modeBlock}>
                <Text style={styles.blockTitle}>Import Recovery Key</Text>
                <Text style={styles.blockSub}>
                  Restore an existing vault using your Crockford Base32 Recovery Key (hyphens and case optional).
                </Text>

                <Text style={styles.fieldLabel}>Server URL</Text>
                <TextInput
                  value={serverUrl}
                  onChangeText={setServerUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder={BRAND.defaultServerUrl}
                  placeholderTextColor={OLED.textTertiary}
                  style={styles.input}
                />

                <Text style={styles.fieldLabel}>Recovery Key</Text>
                <TextInput
                  value={recoveryKey}
                  onChangeText={(v) => {
                    setRecoveryKey(v.toUpperCase());
                    setError(null);
                  }}
                  multiline
                  autoCapitalize="characters"
                  autoCorrect={false}
                  placeholder="XXXX-XXXX-XXXX-XXXX-…"
                  placeholderTextColor={OLED.textTertiary}
                  style={[styles.input, styles.recoveryInput]}
                />

                <Text style={styles.fieldLabel}>Device Name</Text>
                <TextInput
                  value={deviceName}
                  onChangeText={setDeviceName}
                  placeholder="iPhone"
                  placeholderTextColor={OLED.textTertiary}
                  style={styles.input}
                />

                <Pressable
                  onPress={() => void handleRestoreRecoveryKey()}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.submitBtn,
                    {
                      backgroundColor: accent.primary,
                      opacity: pressed || busy ? 0.78 : 1,
                    },
                  ]}
                >
                  {busy ? (
                    <ActivityIndicator color={accent.onPrimary} />
                  ) : (
                    <Text style={[styles.submitBtnText, { color: accent.onPrimary }]}>
                      Restore Vault
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : null}

            {mode !== 'qr' ? (
              <View style={styles.accessSection}>
                <Pressable
                  onPress={() => setAccessExpanded((v) => !v)}
                  style={styles.accessToggle}
                >
                  <View style={styles.accessToggleLeft}>
                    <Ionicons
                      name="shield-outline"
                      size={15}
                      color={accent.text}
                    />
                    <Text style={styles.accessToggleText}>
                      Cloudflare Access &amp; Setup Secret
                    </Text>
                  </View>
                  <Ionicons
                    name={accessExpanded ? 'chevron-up' : 'chevron-down'}
                    size={16}
                    color={OLED.textTertiary}
                  />
                </Pressable>

                {accessExpanded ? (
                  <View style={styles.accessFields}>
                    <TextInput
                      value={cfClientId}
                      onChangeText={setCfClientId}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder="CF-Access-Client-Id (optional)"
                      placeholderTextColor={OLED.textTertiary}
                      style={[styles.input, styles.monoInput]}
                    />
                    <TextInput
                      value={cfClientSecret}
                      onChangeText={setCfClientSecret}
                      autoCapitalize="none"
                      autoCorrect={false}
                      secureTextEntry
                      placeholder="CF-Access-Client-Secret (optional)"
                      placeholderTextColor={OLED.textTertiary}
                      style={[styles.input, styles.monoInput]}
                    />
                    <TextInput
                      value={bootstrapSecret}
                      onChangeText={setBootstrapSecret}
                      autoCapitalize="none"
                      autoCorrect={false}
                      secureTextEntry
                      placeholder="Server Setup Secret (optional, first vault)"
                      placeholderTextColor={OLED.textTertiary}
                      style={[styles.input, styles.monoInput]}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </LiquidGlassSurface>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: OLED.obsidian,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    gap: SPACING.lg,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingRight: 10,
  },
  backText: {
    color: OLED.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  e2ePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  e2ePillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  hero: {
    gap: 6,
  },
  heroTitle: {
    color: OLED.textPrimary,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  heroSubtitle: {
    color: OLED.textSecondary,
    fontSize: 14.5,
    lineHeight: 21,
  },
  revokedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    backgroundColor: OLED.dangerSoft,
    borderWidth: 1,
    borderColor: OLED.dangerBorder,
  },
  revokedText: {
    flex: 1,
    color: OLED.danger,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  modeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  modeBtn: {
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 11,
    borderRadius: RADII.md,
    backgroundColor: OLED.cardBg,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  modeBtnText: {
    color: OLED.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  cardBody: {
    padding: SPACING.xl,
    gap: SPACING.md,
  },
  modeBlock: {
    gap: SPACING.sm,
  },
  blockTitle: {
    color: OLED.textPrimary,
    fontSize: 18,
    fontWeight: '700',
  },
  blockSub: {
    color: OLED.textSecondary,
    fontSize: 13.5,
    lineHeight: 19,
    marginBottom: 4,
  },
  scannerBox: {
    height: 268,
    borderRadius: RADII.lg,
    overflow: 'hidden',
    backgroundColor: '#040408',
    borderWidth: 1,
    borderColor: OLED.specularBorder,
  },
  reticleFrame: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reticleBox: {
    width: 188,
    height: 188,
    borderRadius: 22,
    borderWidth: 2,
    backgroundColor: 'transparent',
  },
  scannerFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
    gap: SPACING.xs,
  },
  fallbackTitle: {
    color: OLED.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 6,
  },
  fallbackSub: {
    color: OLED.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  fieldLabel: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 4,
  },
  input: {
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    color: OLED.textPrimary,
    fontSize: 14.5,
  },
  codeInput: {
    fontFamily: FONTS.mono,
    fontSize: 18,
    letterSpacing: 2,
    textAlign: 'center',
  },
  recoveryInput: {
    fontFamily: FONTS.mono,
    fontSize: 13,
    minHeight: 84,
    textAlignVertical: 'top',
  },
  submitBtn: {
    marginTop: SPACING.sm,
    paddingVertical: 14,
    borderRadius: RADII.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  errorText: {
    color: OLED.danger,
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
  },
  accessSection: {
    marginTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: OLED.subtleBorder,
    paddingTop: SPACING.sm,
    gap: SPACING.sm,
  },
  accessToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  accessToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  accessToggleText: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  accessFields: {
    gap: SPACING.xs,
  },
  monoInput: {
    fontFamily: FONTS.mono,
    fontSize: 12.5,
  },
});
