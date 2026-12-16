import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { BRAND } from '@xclip/shared';
import { LiquidGlassSurface } from '@/components/LiquidGlassSurface';
import { PinSetupModal } from '@/components/PinSetupModal';
import {
  SettingsModalSheets,
  type ActiveSettingsSheet,
  type SettingsSheetKind,
} from '@/components/SettingsModalSheets';
import { triggerHapticLight, triggerHapticSuccess } from '@/services/haptics';
import { SHEET_TRANSITION_DELAY_MS } from '@/services/security/modalGuard';
import { useSecurityUiStore } from '@/store/useSecurityUiStore';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useToastStore } from '@/store/useToastStore';
import { useVaultStore } from '@/store/useVaultStore';
import { useAccent } from '@/theme/useAccent';
import { formatTtlLabel } from '@/utils/format';
import { formatDisplayVersion } from '@/utils/version';
import { OLED, RADII, SPACING, TAB_BAR_BOTTOM_CLEARANCE } from '@/theme/tokens';

interface SummaryRowProps {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  summary: string;
  accentColor: string;
  accentTint: string;
  accentBorder: string;
  onPress: () => void;
}

function SummaryRow({
  icon,
  title,
  summary,
  accentColor,
  accentTint,
  accentBorder,
  onPress,
}: SummaryRowProps) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.rowCard,
        {
          backgroundColor: pressed ? OLED.cardBgPressed : OLED.cardBg,
        },
      ]}
    >
      <View
        style={[
          styles.rowIconBox,
          { backgroundColor: accentTint, borderColor: accentBorder },
        ]}
      >
        <Ionicons name={icon} size={20} color={accentColor} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSummary} numberOfLines={1}>
          {summary}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={OLED.textTertiary} />
    </Pressable>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const accent = useAccent();

  const serverUrl = useVaultStore((s) => s.serverUrl);
  const devicesCount = useVaultStore((s) => s.devices.length);
  const clipsCount = useVaultStore((s) => s.clips.length);

  const defaultTtlMs = useSettingsStore((s) => s.defaultTtlMs);
  const lockEnabled = useSettingsStore((s) => s.lockEnabled);
  const privacyShieldEnabled = useSettingsStore((s) => s.privacyShieldEnabled);
  const auroraEnabled = useSettingsStore((s) => s.auroraEnabled);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const imageQuality = useSettingsStore((s) => s.imageQuality);

  const lockSessionId = useSecurityUiStore((s) => s.lockSessionId);
  const lockNow = useSecurityUiStore((s) => s.lockNow);
  const showToast = useToastStore((s) => s.show);

  const [activeSheet, setActiveSheet] = useState<ActiveSettingsSheet | null>(null);
  const [pinModalSession, setPinModalSession] = useState<number | null>(null);

  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) {
        clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }
    };
  }, []);

  const extra = Constants.expoConfig?.extra as
    | { appVersion?: string; buildNumber?: string }
    | undefined;
  const appVersion = extra?.appVersion ?? Constants.expoConfig?.version ?? '1.0.0';
  const buildNumber = extra?.buildNumber ?? '1';
  const versionLabel = formatDisplayVersion(appVersion, buildNumber);

  const openSheet = useCallback(
    (kind: SettingsSheetKind) => {
      triggerHapticLight(hapticsEnabled);
      setActiveSheet({ kind, session: lockSessionId });
    },
    [hapticsEnabled, lockSessionId]
  );

  // Non-stacked iOS modal chain: close Privacy sheet first, wait 240ms, then open PIN modal
  const handleChainToPinSetup = useCallback(() => {
    setActiveSheet(null);
    if (transitionTimerRef.current) {
      clearTimeout(transitionTimerRef.current);
    }
    transitionTimerRef.current = setTimeout(() => {
      transitionTimerRef.current = null;
      setPinModalSession(useSecurityUiStore.getState().lockSessionId);
    }, SHEET_TRANSITION_DELAY_MS);
  }, []);

  // Defer route navigation until active iOS Modal sheet finishes dismissing
  const handleChainToPairFlow = useCallback(() => {
    setActiveSheet(null);
    if (transitionTimerRef.current) {
      clearTimeout(transitionTimerRef.current);
    }
    transitionTimerRef.current = setTimeout(() => {
      transitionTimerRef.current = null;
      router.push('/pair');
    }, SHEET_TRANSITION_DELAY_MS);
  }, [router]);

  const serverHost = serverUrl.replace(/^https?:\/\//i, '');

  return (
    <View style={[styles.screen, { paddingTop: insets.top + SPACING.sm }]}>
      <View style={styles.headerWrap}>
        <LiquidGlassSurface
          borderRadius={RADII.xl}
          borderColor={OLED.specularBorder}
          intensity={56}
          contentStyle={styles.headerInner}
        >
          <View style={styles.headerRow}>
            <View>
              <Text style={styles.title}>Settings</Text>
              <Text style={styles.subtitle}>{BRAND.tagline}</Text>
            </View>
            {lockEnabled ? (
              <Pressable
                onPress={() => {
                  triggerHapticLight(hapticsEnabled);
                  lockNow();
                }}
                accessibilityLabel="Lock vault now"
                style={({ pressed }) => [
                  styles.lockNowBtn,
                  {
                    backgroundColor: accent.tint,
                    borderColor: accent.border,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Ionicons name="lock-closed" size={15} color={accent.text} />
              </Pressable>
            ) : null}
          </View>
        </LiquidGlassSurface>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: TAB_BAR_BOTTOM_CLEARANCE + insets.bottom },
        ]}
      >
        <SummaryRow
          icon="shield-checkmark-outline"
          title="Vault & Devices"
          summary={`${serverHost} · ${devicesCount || 1} paired`}
          accentColor={accent.primary}
          accentTint={accent.tint}
          accentBorder={accent.border}
          onPress={() => openSheet('vault')}
        />

        <SummaryRow
          icon="flash-outline"
          title="Capture & Shortcuts"
          summary={`Action Button recipe · ${imageQuality === 'high' ? 'High' : 'Balanced'} photos`}
          accentColor={accent.primary}
          accentTint={accent.tint}
          accentBorder={accent.border}
          onPress={() => openSheet('shortcuts')}
        />

        <SummaryRow
          icon="lock-closed-outline"
          title="Retention & Privacy"
          summary={`${formatTtlLabel(defaultTtlMs)} · ${lockEnabled ? 'Lock On' : 'Lock Off'} · ${privacyShieldEnabled ? 'Shield On' : 'Shield Off'}`}
          accentColor={accent.primary}
          accentTint={accent.tint}
          accentBorder={accent.border}
          onPress={() => openSheet('privacy')}
        />

        <SummaryRow
          icon="color-palette-outline"
          title="Appearance"
          summary={`${accent.name} · Aurora ${auroraEnabled ? 'On' : 'Off'} · Haptics ${hapticsEnabled ? 'On' : 'Off'}`}
          accentColor={accent.primary}
          accentTint={accent.tint}
          accentBorder={accent.border}
          onPress={() => openSheet('appearance')}
        />

        <SummaryRow
          icon="information-circle-outline"
          title="About & Storage"
          summary={`${versionLabel} · ${clipsCount} cached clips`}
          accentColor={accent.primary}
          accentTint={accent.tint}
          accentBorder={accent.border}
          onPress={() => openSheet('about')}
        />
      </ScrollView>

      <SettingsModalSheets
        activeSheet={activeSheet}
        accent={accent}
        versionLabel={versionLabel}
        onClose={() => setActiveSheet(null)}
        onOpenPinSetup={handleChainToPinSetup}
        onOpenPairFlow={handleChainToPairFlow}
      />

      <PinSetupModal
        visible={pinModalSession !== null}
        openedSession={pinModalSession ?? lockSessionId}
        accentColor={accent.primary}
        accentBorder={accent.border}
        onClose={() => setPinModalSession(null)}
        onSaved={() => {
          setPinModalSession(null);
          triggerHapticSuccess(hapticsEnabled);
          showToast('Fallback PIN saved in Keychain', { tone: 'success' });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  headerWrap: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
  },
  headerInner: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  title: {
    color: OLED.textPrimary,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  subtitle: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    marginTop: 2,
  },
  lockNowBtn: {
    width: 36,
    height: 36,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    gap: SPACING.md,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    padding: SPACING.lg,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: OLED.specularBorder,
  },
  rowIconBox: {
    width: 42,
    height: 42,
    borderRadius: RADII.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    gap: 3,
  },
  rowTitle: {
    color: OLED.textPrimary,
    fontSize: 15.5,
    fontWeight: '700',
  },
  rowSummary: {
    color: OLED.textSecondary,
    fontSize: 13,
  },
});
