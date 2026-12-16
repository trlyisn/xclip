import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import type { AccentTheme } from '@xclip/shared';
import {
  NativePasteButton,
  isNativePasteButtonAvailable,
  type NativePasteErrorEvent,
  type NativePasteEvent,
} from '@/services/nativeBridge';
import { getImageQualityLimits, type ImageQualityPreset } from '@/store/useSettingsStore';
import { OLED, RADII, SPACING } from '@/theme/tokens';

export interface CaptureBarProps {
  accent: AccentTheme;
  imageQuality: ImageQualityPreset;
  onPaste: (event: NativePasteEvent) => void;
  onPasteError: (event: NativePasteErrorEvent) => void;
  onPickPhoto: () => void;
  onComposeNote: () => void;
  onComposeBurn: () => void;
}

/**
 * Primary Quick Capture Bar:
 * Hosts the UNCLIPPED, FULL-OPACITY native iOS 16+ UIPasteControl (zero "Allow Paste" nag!)
 * alongside compact [Photo], [Note], and [Burn] pills.
 */
export function CaptureBar({
  accent,
  imageQuality,
  onPaste,
  onPasteError,
  onPickPhoto,
  onComposeNote,
  onComposeBurn,
}: CaptureBarProps) {
  const limits = getImageQualityLimits(imageQuality);
  const nativeAvailable = isNativePasteButtonAvailable();

  const handleFallbackPaste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text && text.trim().length > 0) {
        onPaste({ kind: 'text', text });
      } else {
        onPasteError({ message: 'Clipboard is empty.' });
      }
    } catch {
      onPasteError({ message: 'Unable to read clipboard.' });
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.pasteSlot}>
        {nativeAvailable ? (
          <NativePasteButton
            accentColor={accent.primary}
            foregroundColor={accent.onPrimary}
            displayMode="iconAndLabel"
            cornerStyle="capsule"
            maxBytes={limits.maxBytes}
            maxDimension={limits.maxDimension}
            thumbMaxDimension={limits.thumbMaxDimension}
            onPaste={onPaste}
            onPasteError={onPasteError}
            style={styles.nativePasteControl}
          />
        ) : (
          <Pressable
            onPress={() => void handleFallbackPaste()}
            style={({ pressed }) => [
              styles.fallbackPasteBtn,
              { backgroundColor: accent.primary, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Ionicons name="clipboard-outline" size={16} color={accent.onPrimary} />
            <Text style={[styles.fallbackPasteText, { color: accent.onPrimary }]}>
              Paste
            </Text>
          </Pressable>
        )}
      </View>

      <View style={styles.pillGroup}>
        <Pressable
          onPress={onPickPhoto}
          accessibilityLabel="Pick photo"
          style={({ pressed }) => [
            styles.actionPill,
            { opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Ionicons name="image-outline" size={15} color={OLED.textPrimary} />
          <Text style={styles.actionPillText}>Photo</Text>
        </Pressable>

        <Pressable
          onPress={onComposeNote}
          accessibilityLabel="New note"
          style={({ pressed }) => [
            styles.actionPill,
            { opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Ionicons name="create-outline" size={15} color={OLED.textPrimary} />
          <Text style={styles.actionPillText}>Note</Text>
        </Pressable>

        <Pressable
          onPress={onComposeBurn}
          accessibilityLabel="New burn after paste clip"
          style={({ pressed }) => [
            styles.actionPill,
            styles.burnPill,
            { opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Ionicons name="flame-outline" size={15} color={OLED.warning} />
          <Text style={styles.burnPillText}>Burn</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    overflow: 'visible',
  },
  // Strictly unclipped, opacity: 1.0 for UIPasteControl compliance
  pasteSlot: {
    minWidth: 108,
    height: 40,
    opacity: 1,
    overflow: 'visible',
  },
  nativePasteControl: {
    width: 112,
    height: 40,
  },
  fallbackPasteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
  },
  fallbackPasteText: {
    fontSize: 14,
    fontWeight: '700',
  },
  pillGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 38,
    paddingHorizontal: 11,
    borderRadius: RADII.pill,
    backgroundColor: OLED.cardBg,
    borderWidth: 1,
    borderColor: OLED.specularBorder,
  },
  actionPillText: {
    color: OLED.textPrimary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  burnPill: {
    backgroundColor: OLED.warningSoft,
    borderColor: OLED.warningBorder,
  },
  burnPillText: {
    color: OLED.warning,
    fontSize: 12.5,
    fontWeight: '700',
  },
});
