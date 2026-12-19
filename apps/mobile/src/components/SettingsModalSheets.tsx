import React, { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import {
  ACCENT_IDS,
  ACCENT_THEMES,
  BRAND,
  encodeQrPairing,
  formatRecoveryKey,
  type AccentId,
  type AccentTheme,
  type DeviceRecord,
} from '@xclip/shared';
import { GlassModalSheet } from '@/components/GlassModalSheet';
import { QrCodeDisplay } from '@/components/QrCodeDisplay';
import {
  buildCaptureShortcutUrl,
  buildCopyLatestShortcutUrl,
} from '@/services/deepLink';
import { triggerHapticLight, triggerHapticSuccess } from '@/services/haptics';
import { clearImageCache, getImageCacheStats } from '@/services/imageCache';
import {
  RELOCK_TIMEOUT_OPTIONS,
  type RelockTimeoutOption,
} from '@/services/security/lockPolicy';
import { clearPin, hasPinConfigured } from '@/services/security/pin';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useToastStore } from '@/store/useToastStore';
import { useVaultStore } from '@/store/useVaultStore';
import {
  TTL_PRESETS,
  formatBytes,
  formatDevicePlatform,
  formatRelativeTime,
} from '@/utils/format';
import { FONTS, OLED, RADII, SPACING } from '@/theme/tokens';

export type SettingsSheetKind =
  | 'vault'
  | 'shortcuts'
  | 'privacy'
  | 'appearance'
  | 'about';

export interface ActiveSettingsSheet {
  kind: SettingsSheetKind;
  session: number;
}

export interface SettingsModalSheetsProps {
  activeSheet: ActiveSettingsSheet | null;
  accent: AccentTheme;
  versionLabel: string;
  onClose: () => void;
  onOpenPinSetup: () => void;
  onOpenPairFlow: () => void;
}

function platformIcon(platform: DeviceRecord['platform']): React.ComponentProps<typeof Ionicons>['name'] {
  switch (platform) {
    case 'ios':
      return 'phone-portrait-outline';
    case 'macos':
    case 'windows':
    case 'linux':
      return 'desktop-outline';
    default:
      return 'globe-outline';
  }
}

/* -------------------------------------------------------------------------- */
/* Vault & Devices Sheet                                                      */
/* -------------------------------------------------------------------------- */

function VaultDevicesSheetContent({
  accent,
  onOpenPairFlow,
}: {
  accent: AccentTheme;
  onOpenPairFlow: () => void;
}) {
  const serverUrl = useVaultStore((s) => s.serverUrl);
  const vaultKeyB64 = useVaultStore((s) => s.vaultKeyB64);
  const vaultId = useVaultStore((s) => s.vaultId);
  const deviceId = useVaultStore((s) => s.deviceId);
  const cfAccessClientId = useVaultStore((s) => s.cfAccessClientId);
  const cfAccessClientSecret = useVaultStore((s) => s.cfAccessClientSecret);
  const devices = useVaultStore((s) => s.devices);
  const refreshDevices = useVaultStore((s) => s.refreshDevices);
  const revokeDevice = useVaultStore((s) => s.revokeDevice);
  const generatePairingCode = useVaultStore((s) => s.generatePairingCode);
  const updateServerUrl = useVaultStore((s) => s.updateServerUrl);
  const updateCfAccess = useVaultStore((s) => s.updateCfAccess);
  const rotateVaultKey = useVaultStore((s) => s.rotateVaultKey);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const showToast = useToastStore((s) => s.show);

  const [serverInput, setServerInput] = useState(serverUrl);
  const [savingServer, setSavingServer] = useState(false);
  const [revealKey, setRevealKey] = useState(false);
  const [cfExpanded, setCfExpanded] = useState(false);
  const [cfIdInput, setCfIdInput] = useState(cfAccessClientId ?? '');
  const [cfSecretInput, setCfSecretInput] = useState(cfAccessClientSecret ?? '');
  const [savingCf, setSavingCf] = useState(false);
  const [pairCode, setPairCode] = useState<{ formatted: string; expiresAt: number } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [rotating, setRotating] = useState(false);

  const hasCfAccess = Boolean(cfAccessClientId && cfAccessClientSecret);

  useEffect(() => {
    void refreshDevices().catch(() => {});
  }, [refreshDevices]);

  useEffect(() => {
    if (!pairCode) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((pairCode.expiresAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) {
        setPairCode(null);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [pairCode]);

  const qrUri =
    vaultKeyB64 && serverUrl
      ? encodeQrPairing({
          serverUrl,
          vaultKeyB64,
          ...(cfAccessClientId && cfAccessClientSecret
            ? {
                cfAccessClientId,
                cfAccessClientSecret,
              }
            : {}),
        })
      : '';
  const recoveryKey = vaultKeyB64 ? formatRecoveryKey(vaultKeyB64) : '';

  const handleSaveCfAccess = async () => {
    const ci = cfIdInput.trim();
    const cs = cfSecretInput.trim();
    if (!ci || !cs) {
      showToast('Enter both Client ID and Client Secret', { tone: 'warning' });
      return;
    }
    setSavingCf(true);
    try {
      await updateCfAccess({ clientId: ci, clientSecret: cs });
      setCfExpanded(false);
      triggerHapticSuccess(hapticsEnabled);
      showToast('Cloudflare Access token saved', { tone: 'success' });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save token', {
        tone: 'danger',
      });
    } finally {
      setSavingCf(false);
    }
  };

  const handleClearCfAccess = async () => {
    setSavingCf(true);
    try {
      await updateCfAccess(null);
      setCfIdInput('');
      setCfSecretInput('');
      setCfExpanded(false);
      triggerHapticLight(hapticsEnabled);
      showToast('Cloudflare Access token cleared', { tone: 'default' });
    } finally {
      setSavingCf(false);
    }
  };

  const handleGenerateCode = async () => {
    setGeneratingCode(true);
    try {
      const res = await generatePairingCode();
      setPairCode(res);
      triggerHapticSuccess(hapticsEnabled);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to generate pairing code',
        { tone: 'danger' }
      );
    } finally {
      setGeneratingCode(false);
    }
  };

  const handleSaveServer = async () => {
    const trimmed = serverInput.trim();
    if (!trimmed) return;
    setSavingServer(true);
    try {
      await updateServerUrl(trimmed);
      triggerHapticSuccess(hapticsEnabled);
      showToast('Server URL updated & reconnected', { tone: 'success' });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update server URL', {
        tone: 'danger',
      });
    } finally {
      setSavingServer(false);
    }
  };

  const handleRotateKey = () => {
    Alert.alert(
      'Rotate Vault Key?',
      'Generates a brand new 256-bit vault key, migrates your pinned snippets, and signs out other devices until re-paired.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Rotate Key',
          style: 'destructive',
          onPress: () => {
            setRotating(true);
            void rotateVaultKey()
              .then(() => {
                triggerHapticSuccess(hapticsEnabled);
                showToast('Vault key rotated cleanly', { tone: 'success' });
              })
              .catch((err) => {
                showToast(
                  err instanceof Error ? err.message : 'Key rotation failed',
                  { tone: 'danger' }
                );
              })
              .finally(() => setRotating(false));
          },
        },
      ]
    );
  };

  return (
    <View style={styles.sectionStack}>
      {/* QR Pairing Display */}
      {qrUri ? (
        <View style={styles.qrBlock}>
          <QrCodeDisplay value={qrUri} size={184} />
          <Text style={styles.captionCenter}>
            Scan from another device to pair ({vaultId?.slice(0, 8)}…)
            {hasCfAccess ? ' · Includes CF Access' : ''}
          </Text>
          <View style={styles.inlineRow}>
            <Pressable
              onPress={() => void handleGenerateCode()}
              disabled={generatingCode}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: accent.primary,
                  opacity: pressed || generatingCode ? 0.78 : 1,
                },
              ]}
            >
              <Ionicons name="keypad-outline" size={16} color={accent.onPrimary} />
              <Text
                numberOfLines={1}
                style={[styles.primaryBtnText, { color: accent.onPrimary }]}
              >
                {generatingCode ? 'Creating…' : 'Pair Code'}
              </Text>
            </Pressable>

            <Pressable
              onPress={onOpenPairFlow}
              style={({ pressed }) => [
                styles.secondaryBtn,
                { opacity: pressed ? 0.72 : 1 },
              ]}
            >
              <Ionicons name="qr-code-outline" size={16} color={OLED.textPrimary} />
              <Text numberOfLines={1} style={styles.secondaryBtnText}>
                Re-Pair
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Active 10-Char Pairing Code */}
      {pairCode ? (
        <Pressable
          onPress={() => {
            void Clipboard.setStringAsync(pairCode.formatted);
            triggerHapticLight(hapticsEnabled);
            showToast('Pairing code copied', { tone: 'success' });
          }}
          style={[
            styles.codeBox,
            { backgroundColor: accent.surface, borderColor: accent.border },
          ]}
        >
          <Text style={[styles.pairCodeText, { color: accent.text }]}>
            {pairCode.formatted}
          </Text>
          <Text style={styles.captionCenter}>
            Expires in {secondsLeft}s · 3 attempts max · Tap to copy
          </Text>
        </Pressable>
      ) : null}

      {/* Server URL */}
      <View style={styles.groupBox}>
        <Text style={styles.groupLabel}>Server URL</Text>
        <View style={styles.inlineRow}>
          <TextInput
            value={serverInput}
            onChangeText={setServerInput}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder={BRAND.defaultServerUrl}
            placeholderTextColor={OLED.textTertiary}
            style={styles.textInputFlex}
          />
          <Pressable
            onPress={() => void handleSaveServer()}
            disabled={savingServer}
            style={({ pressed }) => [
              styles.compactBtn,
              {
                backgroundColor: accent.tint,
                borderColor: accent.border,
                opacity: pressed || savingServer ? 0.7 : 1,
              },
            ]}
          >
            <Text style={[styles.compactBtnText, { color: accent.text }]}>
              {savingServer ? '…' : 'Save'}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Cloudflare Zero Trust Access Service Token */}
      <View style={styles.groupBox}>
        <Pressable
          onPress={() => setCfExpanded((v) => !v)}
          style={styles.rowBetween}
        >
          <View style={styles.cfHeaderLeft}>
            <Ionicons
              name={hasCfAccess ? 'shield-checkmark' : 'shield-outline'}
              size={16}
              color={hasCfAccess ? OLED.success : OLED.textSecondary}
            />
            <Text style={styles.groupLabel}>Cloudflare Access</Text>
          </View>
          <View style={styles.cfHeaderRight}>
            <View
              style={[
                styles.statusChip,
                hasCfAccess
                  ? { backgroundColor: OLED.successSoft, borderColor: OLED.successBorder }
                  : { backgroundColor: 'rgba(255,255,255,0.06)', borderColor: OLED.subtleBorder },
              ]}
            >
              <Text
                style={[
                  styles.statusChipText,
                  { color: hasCfAccess ? OLED.success : OLED.textSecondary },
                ]}
              >
                {hasCfAccess ? 'Active' : 'Not set'}
              </Text>
            </View>
            <Ionicons
              name={cfExpanded ? 'chevron-up' : 'chevron-down'}
              size={15}
              color={OLED.textTertiary}
            />
          </View>
        </Pressable>

        {cfExpanded ? (
          <View style={styles.cfFields}>
            <Text style={styles.caption}>
              Stored in iOS Keychain and embedded in Pair QR &amp; codes automatically.
            </Text>
            <TextInput
              value={cfIdInput}
              onChangeText={setCfIdInput}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="CF-Access-Client-Id"
              placeholderTextColor={OLED.textTertiary}
              style={styles.textInputFull}
            />
            <TextInput
              value={cfSecretInput}
              onChangeText={setCfSecretInput}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              placeholder="CF-Access-Client-Secret"
              placeholderTextColor={OLED.textTertiary}
              style={styles.textInputFull}
            />
            <View style={styles.inlineRow}>
              <Pressable
                onPress={() => void handleSaveCfAccess()}
                disabled={savingCf}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  {
                    backgroundColor: accent.primary,
                    opacity: pressed || savingCf ? 0.78 : 1,
                  },
                ]}
              >
                <Text style={[styles.primaryBtnText, { color: accent.onPrimary }]}>
                  {savingCf ? 'Saving…' : 'Save Token'}
                </Text>
              </Pressable>
              {hasCfAccess ? (
                <Pressable
                  onPress={() => void handleClearCfAccess()}
                  disabled={savingCf}
                  style={styles.revokeBtn}
                >
                  <Text style={styles.revokeBtnText}>Clear</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>

      {/* Recovery Key + Sideload Keychain Note */}
      <View style={styles.groupBox}>
        <View style={styles.rowBetween}>
          <Text style={styles.groupLabel}>Recovery Key (256-bit)</Text>
          <Pressable
            onPress={() => setRevealKey((v) => !v)}
            hitSlop={8}
          >
            <Text style={[styles.linkText, { color: accent.text }]}>
              {revealKey ? 'Hide' : 'Reveal'}
            </Text>
          </Pressable>
        </View>

        <Text style={styles.monoBox} selectable={revealKey}>
          {revealKey
            ? recoveryKey || 'Unavailable'
            : '••••-••••-••••-••••-••••-••••-••••-••••'}
        </Text>

        <Pressable
          onPress={() => {
            if (!recoveryKey) return;
            void Clipboard.setStringAsync(recoveryKey);
            triggerHapticSuccess(hapticsEnabled);
            showToast('Recovery Key copied — store in a password manager', {
              tone: 'warning',
            });
          }}
          style={({ pressed }) => [
            styles.secondaryBtn,
            { opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Ionicons name="copy-outline" size={15} color={OLED.textPrimary} />
          <Text style={styles.secondaryBtnText}>Copy Recovery Key</Text>
        </Pressable>

        <View style={styles.noteBox}>
          <Ionicons name="information-circle-outline" size={16} color={OLED.warning} />
          <Text style={styles.noteText}>
            Sideloading & Keychain notice: re-signing with a new Apple certificate or reinstalling inside LiveContainer wipes iOS Keychain. Keep this Recovery Key backed up offline so you can always restore access.
          </Text>
        </View>
      </View>

      {/* Paired Devices */}
      <View style={styles.groupBox}>
        <Text style={styles.groupLabel}>Paired Devices ({devices.length})</Text>
        {devices.length === 0 ? (
          <Text style={styles.caption}>No device list loaded yet.</Text>
        ) : (
          devices.map((dev) => {
            const isCurrent = dev.id === deviceId;
            return (
              <View key={dev.id} style={styles.deviceRow}>
                <Ionicons
                  name={platformIcon(dev.platform)}
                  size={18}
                  color={isCurrent ? accent.primary : OLED.textSecondary}
                />
                <View style={styles.deviceMeta}>
                  <Text style={styles.deviceName} numberOfLines={1}>
                    {dev.name} {isCurrent ? '(This iPhone)' : ''}
                  </Text>
                  <Text style={styles.deviceSub}>
                    {formatDevicePlatform(dev.platform)} · seen {formatRelativeTime(dev.lastSeenAt)}
                  </Text>
                </View>
                {!isCurrent ? (
                  <Pressable
                    onPress={() => {
                      Alert.alert(
                        'Revoke device?',
                        `Disconnect "${dev.name}" immediately?`,
                        [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Revoke',
                            style: 'destructive',
                            onPress: () => {
                              void revokeDevice(dev.id).then(() => {
                                showToast(`Revoked ${dev.name}`, { tone: 'warning' });
                              });
                            },
                          },
                        ]
                      );
                    }}
                    style={styles.revokeBtn}
                  >
                    <Text style={styles.revokeBtnText}>Revoke</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })
        )}

        <Pressable
          onPress={handleRotateKey}
          disabled={rotating}
          style={({ pressed }) => [
            styles.dangerOutlineBtn,
            { opacity: pressed || rotating ? 0.7 : 1 },
          ]}
        >
          <Ionicons name="refresh-outline" size={16} color={OLED.danger} />
          <Text style={styles.dangerOutlineText}>
            {rotating ? 'Rotating Vault Key…' : 'Rotate Vault Key'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Capture & Shortcuts Sheet                                                  */
/* -------------------------------------------------------------------------- */

function ShortcutsSheetContent({ accent }: { accent: AccentTheme }) {
  const imageQuality = useSettingsStore((s) => s.imageQuality);
  const setImageQuality = useSettingsStore((s) => s.setImageQuality);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const showToast = useToastStore((s) => s.show);

  const captureUrl = buildCaptureShortcutUrl(BRAND.scheme, false);
  const copyLatestUrl = buildCopyLatestShortcutUrl(BRAND.scheme);

  const copyUrl = (url: string, label: string) => {
    void Clipboard.setStringAsync(url);
    triggerHapticLight(hapticsEnabled);
    showToast(`${label} copied`, { tone: 'success' });
  };

  return (
    <View style={styles.sectionStack}>
      <View style={styles.groupBox}>
        <Text style={styles.groupLabel}>
          Action Button / Back Tap · 3-Step Apple Shortcut
        </Text>
        <Text style={styles.stepText}>
          1. Add action: <Text style={styles.stepBold}>Get Clipboard</Text>
        </Text>
        <Text style={styles.stepText}>
          2. Add action: <Text style={styles.stepBold}>URL Encode</Text> (input: Clipboard)
        </Text>
        <Text style={styles.stepText}>
          3. Add action: <Text style={styles.stepBold}>Open URLs</Text> using:
        </Text>

        <Pressable
          onPress={() => copyUrl(captureUrl, 'Capture URL')}
          style={[
            styles.urlPillBox,
            { backgroundColor: accent.surface, borderColor: accent.border },
          ]}
        >
          <Text style={[styles.monoInline, { color: accent.text }]}>
            {captureUrl}
          </Text>
          <Ionicons name="copy-outline" size={15} color={accent.text} />
        </Pressable>

        <Text style={styles.caption}>
          Tip: set <Text style={styles.monoSmall}>burn=1</Text> for one-time burn-after-paste capture. Works even while your vault is locked without revealing existing clips!
        </Text>
      </View>

      <View style={styles.groupBox}>
        <Text style={styles.groupLabel}>Pull Latest Desktop Clip Shortcut</Text>
        <Pressable
          onPress={() => copyUrl(copyLatestUrl, 'Copy-Latest URL')}
          style={[
            styles.urlPillBox,
            { backgroundColor: accent.surface, borderColor: accent.border },
          ]}
        >
          <Text style={[styles.monoInline, { color: accent.text }]}>
            {copyLatestUrl}
          </Text>
          <Ionicons name="copy-outline" size={15} color={accent.text} />
        </Pressable>
        <Text style={styles.caption}>
          Copies your newest non-burn text clip to iPhone clipboard (gated by Face ID when Vault Lock is enabled).
        </Text>
      </View>

      <View style={styles.noteBox}>
        <Ionicons name="layers-outline" size={16} color={accent.text} />
        <Text style={styles.noteText}>
          LiveContainer note: if you run {BRAND.displayName} inside LiveContainer, launch via LiveContainer’s URL wrapper (<Text style={styles.monoSmall}>livecontainer://open-url?url=…</Text>) so iOS routes Shortcuts into the active container.
        </Text>
      </View>

      <View style={styles.groupBox}>
        <Text style={styles.groupLabel}>Image Upload Quality</Text>
        <View style={styles.chipGrid}>
          {(
            [
              { id: 'high', label: 'High (up to 10 MB · 2560px)' },
              { id: 'balanced', label: 'Balanced (up to 3 MB · 1600px)' },
            ] as const
          ).map((opt) => {
            const active = imageQuality === opt.id;
            return (
              <Pressable
                key={opt.id}
                onPress={() => {
                  triggerHapticLight(hapticsEnabled);
                  setImageQuality(opt.id);
                }}
                style={[
                  styles.optionRow,
                  active && {
                    backgroundColor: accent.tint,
                    borderColor: accent.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.optionRowText,
                    active && { color: accent.text, fontWeight: '700' },
                  ]}
                >
                  {opt.label}
                </Text>
                {active ? (
                  <Ionicons name="checkmark-circle" size={18} color={accent.primary} />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Retention & Privacy Sheet                                                  */
/* -------------------------------------------------------------------------- */

function PrivacySheetContent({
  accent,
  onOpenPinSetup,
}: {
  accent: AccentTheme;
  onOpenPinSetup: () => void;
}) {
  const defaultTtlMs = useSettingsStore((s) => s.defaultTtlMs);
  const lockEnabled = useSettingsStore((s) => s.lockEnabled);
  const biometricsEnabled = useSettingsStore((s) => s.biometricsEnabled);
  const relockTimeoutSec = useSettingsStore((s) => s.relockTimeoutSec);
  const privacyShieldEnabled = useSettingsStore((s) => s.privacyShieldEnabled);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);

  const setLockEnabled = useSettingsStore((s) => s.setLockEnabled);
  const setBiometricsEnabled = useSettingsStore((s) => s.setBiometricsEnabled);
  const setRelockTimeoutSec = useSettingsStore((s) => s.setRelockTimeoutSec);
  const setPrivacyShieldEnabled = useSettingsStore((s) => s.setPrivacyShieldEnabled);
  const updateRetentionTtl = useVaultStore((s) => s.updateRetentionTtl);
  const showToast = useToastStore((s) => s.show);

  const [pinConfigured, setPinConfigured] = useState(false);

  useEffect(() => {
    void hasPinConfigured().then(setPinConfigured);
  }, []);

  const handleSelectTtl = async (ms: number | null) => {
    triggerHapticLight(hapticsEnabled);
    try {
      await updateRetentionTtl(ms);
      showToast('Retention policy synced across devices', { tone: 'success' });
    } catch {
      showToast('Saved locally — will sync when online', { tone: 'warning' });
    }
  };

  return (
    <View style={styles.sectionStack}>
      <View style={styles.groupBox}>
        <Text style={styles.groupLabel}>Default Clip Retention (Unpinned)</Text>
        <View style={styles.pillWrap}>
          {TTL_PRESETS.map((preset) => {
            const active = defaultTtlMs === preset.ms;
            return (
              <Pressable
                key={preset.label}
                onPress={() => void handleSelectTtl(preset.ms)}
                style={[
                  styles.choicePill,
                  active && {
                    backgroundColor: accent.tint,
                    borderColor: accent.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.choicePillText,
                    active && { color: accent.text, fontWeight: '700' },
                  ]}
                >
                  {preset.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.groupBox}>
        <Text style={styles.groupLabel}>Vault Lock</Text>
        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={styles.switchTitle}>Require Face ID / PIN</Text>
            <Text style={styles.switchSub}>
              Locks clipboard stream on launch and after backgrounding
            </Text>
          </View>
          <Switch
            value={lockEnabled}
            onValueChange={(v) => {
              triggerHapticLight(hapticsEnabled);
              setLockEnabled(v);
            }}
            trackColor={{ false: 'rgba(255,255,255,0.14)', true: accent.primary }}
            thumbColor="#FFFFFF"
          />
        </View>

        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={styles.switchTitle}>Face ID Unlock</Text>
            <Text style={styles.switchSub}>Prompt Face ID automatically when locked</Text>
          </View>
          <Switch
            value={biometricsEnabled}
            onValueChange={(v) => {
              triggerHapticLight(hapticsEnabled);
              setBiometricsEnabled(v);
            }}
            trackColor={{ false: 'rgba(255,255,255,0.14)', true: accent.primary }}
            thumbColor="#FFFFFF"
          />
        </View>

        <View style={styles.inlineRow}>
          <Pressable
            onPress={onOpenPinSetup}
            style={({ pressed }) => [
              styles.secondaryBtn,
              { opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <Ionicons name="keypad-outline" size={15} color={OLED.textPrimary} />
            <Text style={styles.secondaryBtnText}>
              {pinConfigured ? 'Change Fallback PIN' : 'Set Fallback PIN'}
            </Text>
          </Pressable>

          {pinConfigured ? (
            <Pressable
              onPress={() => {
                void clearPin().then(() => {
                  setPinConfigured(false);
                  showToast('Fallback PIN removed', { tone: 'default' });
                });
              }}
              style={styles.revokeBtn}
            >
              <Text style={styles.revokeBtnText}>Remove</Text>
            </Pressable>
          ) : null}
        </View>

        {lockEnabled ? (
          <View style={styles.subGroup}>
            <Text style={styles.subLabel}>Re-lock after backgrounding</Text>
            <View style={styles.pillWrap}>
              {RELOCK_TIMEOUT_OPTIONS.map((opt) => {
                const active = relockTimeoutSec === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => {
                      triggerHapticLight(hapticsEnabled);
                      setRelockTimeoutSec(opt.value as RelockTimeoutOption);
                    }}
                    style={[
                      styles.choicePill,
                      active && {
                        backgroundColor: accent.tint,
                        borderColor: accent.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.choicePillText,
                        active && { color: accent.text, fontWeight: '700' },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>

      <View style={styles.groupBox}>
        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={styles.switchTitle}>App Switcher Blur Shield</Text>
            <Text style={styles.switchSub}>
              Covers screen with native dark frost whenever iOS snapshots the app
            </Text>
          </View>
          <Switch
            value={privacyShieldEnabled}
            onValueChange={(v) => {
              triggerHapticLight(hapticsEnabled);
              setPrivacyShieldEnabled(v);
            }}
            trackColor={{ false: 'rgba(255,255,255,0.14)', true: accent.primary }}
            thumbColor="#FFFFFF"
          />
        </View>
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Appearance Sheet                                                           */
/* -------------------------------------------------------------------------- */

function AppearanceSheetContent({ accent }: { accent: AccentTheme }) {
  const accentId = useSettingsStore((s) => s.accentId);
  const auroraEnabled = useSettingsStore((s) => s.auroraEnabled);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const setAccentId = useSettingsStore((s) => s.setAccentId);
  const setAuroraEnabled = useSettingsStore((s) => s.setAuroraEnabled);
  const setHapticsEnabled = useSettingsStore((s) => s.setHapticsEnabled);

  return (
    <View style={styles.sectionStack}>
      <View style={styles.groupBox}>
        <Text style={styles.groupLabel}>OLED Accent Theme</Text>
        <View style={styles.accentGrid}>
          {ACCENT_IDS.map((id: AccentId) => {
            const theme = ACCENT_THEMES[id];
            const selected = id === accentId;
            return (
              <Pressable
                key={id}
                onPress={() => {
                  triggerHapticLight(hapticsEnabled);
                  setAccentId(id);
                }}
                style={[
                  styles.accentTile,
                  selected && {
                    backgroundColor: theme.surface,
                    borderColor: theme.primary,
                  },
                ]}
              >
                <View
                  style={[styles.accentDot, { backgroundColor: theme.primary }]}
                />
                <Text
                  style={[
                    styles.accentName,
                    selected && { color: theme.text, fontWeight: '700' },
                  ]}
                >
                  {theme.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.groupBox}>
        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={styles.switchTitle}>Aurora Ambient Light</Text>
            <Text style={styles.switchSub}>
              Subtle drifting obsidian glow (disabled on fullscreen media & lock screen)
            </Text>
          </View>
          <Switch
            value={auroraEnabled}
            onValueChange={(v) => {
              triggerHapticLight(hapticsEnabled);
              setAuroraEnabled(v);
            }}
            trackColor={{ false: 'rgba(255,255,255,0.14)', true: accent.primary }}
            thumbColor="#FFFFFF"
          />
        </View>

        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={styles.switchTitle}>Tactile Haptics</Text>
            <Text style={styles.switchSub}>Subtle feedback on copy, pin, and tabs</Text>
          </View>
          <Switch
            value={hapticsEnabled}
            onValueChange={setHapticsEnabled}
            trackColor={{ false: 'rgba(255,255,255,0.14)', true: accent.primary }}
            thumbColor="#FFFFFF"
          />
        </View>
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* About & Storage Sheet                                                      */
/* -------------------------------------------------------------------------- */

function AboutSheetContent({
  accent,
  versionLabel,
  onClose,
}: {
  accent: AccentTheme;
  versionLabel: string;
  onClose: () => void;
}) {
  const serverUrl = useVaultStore((s) => s.serverUrl);
  const vaultId = useVaultStore((s) => s.vaultId);
  const clipCount = useVaultStore((s) => s.clips.length);
  const unpinnedCount = useVaultStore((s) => s.clips.filter((c) => !c.pinned).length);
  const storageStatus = useVaultStore((s) => s.storageStatus);
  const refreshStorageStatus = useVaultStore((s) => s.refreshStorageStatus);
  const clearUnpinnedClips = useVaultStore((s) => s.clearUnpinnedClips);
  const wipeDevice = useVaultStore((s) => s.wipeDevice);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const showToast = useToastStore((s) => s.show);

  const [cacheStats, setCacheStats] = useState(() => getImageCacheStats());

  useEffect(() => {
    void refreshStorageStatus();
  }, [refreshStorageStatus]);

  const handleClearUnpinned = () => {
    if (unpinnedCount === 0) return;
    Alert.alert(
      'Clear Unpinned Stream?',
      `Deletes ${unpinnedCount} temporary stream ${unpinnedCount === 1 ? 'clip' : 'clips'} across devices. Pinned Vault snippets stay untouched.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Unpinned',
          style: 'destructive',
          onPress: () => {
            void clearUnpinnedClips().then((count) => {
              triggerHapticSuccess(hapticsEnabled);
              showToast(`Cleared ${count} unpinned ${count === 1 ? 'clip' : 'clips'}`, {
                tone: 'success',
              });
            });
          },
        },
      ]
    );
  };

  const handleClearCache = () => {
    clearImageCache();
    setCacheStats(getImageCacheStats());
    triggerHapticSuccess(hapticsEnabled);
    showToast('Local image cache cleared', { tone: 'success' });
  };

  const handleWipeDevice = () => {
    Alert.alert(
      'Wipe this iPhone?',
      'Removes local encryption keys, cached clips, PIN, and signs out this device. Your encrypted vault remains intact on other paired devices.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Wipe Device',
          style: 'destructive',
          onPress: () => {
            void wipeDevice().then(() => {
              onClose();
              showToast('Device wiped cleanly', { tone: 'default' });
            });
          },
        },
      ]
    );
  };

  return (
    <View style={styles.sectionStack}>
      <View style={styles.groupBox}>
        <View style={styles.kvRow}>
          <Text style={styles.kvKey}>App</Text>
          <Text style={styles.kvVal}>{BRAND.displayName}</Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={styles.kvKey}>Version</Text>
          <Text style={styles.kvVal}>{versionLabel}</Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={styles.kvKey}>Server</Text>
          <Text style={styles.kvVal} numberOfLines={1}>
            {serverUrl}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={styles.kvKey}>Vault ID</Text>
          <Text style={styles.kvValMono}>
            {vaultId ? `${vaultId.slice(0, 12)}…` : 'Not paired'}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={styles.kvKey}>Cached Clips</Text>
          <Text style={styles.kvVal}>{clipCount}</Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={styles.kvKey}>Image Cache</Text>
          <Text style={styles.kvVal}>
            {cacheStats.fileCount} files · {formatBytes(cacheStats.totalBytes)}
          </Text>
        </View>
      </View>

      {storageStatus ? (() => {
        const maxBytes = Math.max(1, storageStatus.maxBytes);
        const pct = Math.min(100, Math.max(0, (storageStatus.usedBytes / maxBytes) * 100));
        const barColor =
          pct >= 92 ? OLED.danger : pct >= 80 ? OLED.warning : accent.primary;
        return (
          <View style={styles.groupBox}>
            <View style={styles.rowBetween}>
              <Text style={styles.groupLabel}>R2 Cloud Storage</Text>
              <Text style={styles.kvValMono}>
                {pct < 0.1 && pct > 0 ? '<0.1' : pct.toFixed(1)}%
              </Text>
            </View>
            <View style={styles.storageTrack}>
              <View
                style={[
                  styles.storageFill,
                  { width: `${Math.max(pct > 0 ? 2 : 0, pct)}%`, backgroundColor: barColor },
                ]}
              />
            </View>
            <Text style={styles.caption}>
              {formatBytes(storageStatus.usedBytes)} / {formatBytes(storageStatus.maxBytes)} used
            </Text>
          </View>
        );
      })() : null}

      <Pressable
        onPress={handleClearUnpinned}
        disabled={unpinnedCount === 0}
        style={({ pressed }) => [
          styles.secondaryBtn,
          { opacity: unpinnedCount === 0 ? 0.4 : pressed ? 0.72 : 1 },
        ]}
      >
        <Ionicons name="sparkles-outline" size={16} color={OLED.warning} />
        <Text style={[styles.secondaryBtnText, { color: OLED.warning }]}>
          Clear Unpinned Stream ({unpinnedCount})
        </Text>
      </Pressable>

      <Pressable
        onPress={handleClearCache}
        style={({ pressed }) => [
          styles.secondaryBtn,
          { opacity: pressed ? 0.72 : 1 },
        ]}
      >
        <Ionicons name="trash-bin-outline" size={16} color={OLED.textPrimary} />
        <Text style={styles.secondaryBtnText}>Clear Decrypted Image Cache</Text>
      </Pressable>

      <Pressable
        onPress={handleWipeDevice}
        style={({ pressed }) => [
          styles.dangerOutlineBtn,
          { opacity: pressed ? 0.72 : 1 },
        ]}
      >
        <Ionicons name="nuclear-outline" size={16} color={OLED.danger} />
        <Text style={styles.dangerOutlineText}>Wipe Device & Sign Out</Text>
      </Pressable>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Sheet Host                                                                 */
/* -------------------------------------------------------------------------- */

const SHEET_META: Record<SettingsSheetKind, { title: string; subtitle: string }> = {
  vault: {
    title: 'Vault & Devices',
    subtitle: 'Pair devices, verify server endpoint, or back up your key.',
  },
  shortcuts: {
    title: 'Capture & Shortcuts',
    subtitle: 'One-tap Apple Shortcuts and image quality settings.',
  },
  privacy: {
    title: 'Retention & Privacy',
    subtitle: 'Auto-expiry TTL, Face ID/PIN lock, and App Switcher shield.',
  },
  appearance: {
    title: 'Appearance',
    subtitle: 'WCAG-checked OLED accents, Aurora glow, and haptics.',
  },
  about: {
    title: 'About & Storage',
    subtitle: 'Build metadata, local cache stats, and device wipe.',
  },
};

export function SettingsModalSheets({
  activeSheet,
  accent,
  versionLabel,
  onClose,
  onOpenPinSetup,
  onOpenPairFlow,
}: SettingsModalSheetsProps) {
  if (!activeSheet) return null;
  const meta = SHEET_META[activeSheet.kind];

  return (
    <GlassModalSheet
      key={`${activeSheet.kind}_${activeSheet.session}`}
      visible={Boolean(activeSheet)}
      openedSession={activeSheet.session}
      title={meta.title}
      subtitle={meta.subtitle}
      accentBorder={accent.border}
      onClose={onClose}
    >
      {activeSheet.kind === 'vault' ? (
        <VaultDevicesSheetContent
          accent={accent}
          onOpenPairFlow={onOpenPairFlow}
        />
      ) : activeSheet.kind === 'shortcuts' ? (
        <ShortcutsSheetContent accent={accent} />
      ) : activeSheet.kind === 'privacy' ? (
        <PrivacySheetContent accent={accent} onOpenPinSetup={onOpenPinSetup} />
      ) : activeSheet.kind === 'appearance' ? (
        <AppearanceSheetContent accent={accent} />
      ) : (
        <AboutSheetContent accent={accent} versionLabel={versionLabel} onClose={onClose} />
      )}
    </GlassModalSheet>
  );
}

const styles = StyleSheet.create({
  sectionStack: {
    gap: SPACING.md,
  },
  qrBlock: {
    alignItems: 'center',
    gap: SPACING.md,
  },
  codeBox: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    alignItems: 'center',
    gap: 4,
  },
  pairCodeText: {
    fontFamily: FONTS.mono,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 2,
  },
  groupBox: {
    borderRadius: RADII.md,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  groupLabel: {
    color: OLED.textPrimary,
    fontSize: 13.5,
    fontWeight: '700',
  },
  subGroup: {
    gap: SPACING.xs,
    marginTop: SPACING.xs,
  },
  subLabel: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    width: '100%',
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: RADII.md,
  },
  primaryBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: RADII.md,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  secondaryBtnText: {
    color: OLED.textPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },
  compactBtn: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  compactBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  textInputFlex: {
    flex: 1,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    color: OLED.textPrimary,
    fontSize: 13.5,
  },
  textInputFull: {
    width: '100%',
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    color: OLED.textPrimary,
    fontSize: 13,
    fontFamily: FONTS.mono,
  },
  cfHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cfHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cfFields: {
    gap: SPACING.sm,
    paddingTop: 4,
  },
  statusChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  statusChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  monoBox: {
    fontFamily: FONTS.mono,
    color: OLED.textPrimary,
    fontSize: 12,
    lineHeight: 18,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    borderRadius: RADII.sm,
    padding: SPACING.sm,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  monoInline: {
    flex: 1,
    fontFamily: FONTS.mono,
    fontSize: 12,
  },
  monoSmall: {
    fontFamily: FONTS.mono,
    fontSize: 11.5,
    color: OLED.textPrimary,
  },
  urlPillBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    borderRadius: RADII.sm,
    borderWidth: 1,
    padding: SPACING.md,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '600',
  },
  caption: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  captionCenter: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.sm,
    borderRadius: RADII.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    padding: SPACING.md,
  },
  noteText: {
    flex: 1,
    color: OLED.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: OLED.subtleBorder,
  },
  deviceMeta: {
    flex: 1,
  },
  deviceName: {
    color: OLED.textPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },
  deviceSub: {
    color: OLED.textTertiary,
    fontSize: 11.5,
    marginTop: 1,
  },
  revokeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    backgroundColor: OLED.dangerSoft,
    borderWidth: 1,
    borderColor: OLED.dangerBorder,
  },
  revokeBtnText: {
    color: OLED.danger,
    fontSize: 12,
    fontWeight: '700',
  },
  dangerOutlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: RADII.md,
    backgroundColor: OLED.dangerSoft,
    borderWidth: 1,
    borderColor: OLED.dangerBorder,
  },
  dangerOutlineText: {
    color: OLED.danger,
    fontSize: 13.5,
    fontWeight: '700',
  },
  stepText: {
    color: OLED.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  stepBold: {
    color: OLED.textPrimary,
    fontWeight: '700',
  },
  chipGrid: {
    gap: SPACING.sm,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  optionRowText: {
    color: OLED.textPrimary,
    fontSize: 13.5,
  },
  pillWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  choicePill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  choicePillText: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingVertical: 4,
  },
  switchMeta: {
    flex: 1,
  },
  switchTitle: {
    color: OLED.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  switchSub: {
    color: OLED.textSecondary,
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  accentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  accentTile: {
    width: '31%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: RADII.md,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  accentDot: {
    width: 14,
    height: 14,
    borderRadius: RADII.pill,
  },
  accentName: {
    color: OLED.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingVertical: 4,
  },
  kvKey: {
    color: OLED.textSecondary,
    fontSize: 13,
  },
  kvVal: {
    color: OLED.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    maxWidth: '62%',
  },
  kvValMono: {
    color: OLED.textPrimary,
    fontFamily: FONTS.mono,
    fontSize: 12.5,
    fontWeight: '600',
  },
  storageTrack: {
    height: 7,
    width: '100%',
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    overflow: 'hidden',
  },
  storageFill: {
    height: '100%',
    borderRadius: RADII.pill,
  },
});
