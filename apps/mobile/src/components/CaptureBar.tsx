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
 * using WCAG >= 4.5:1 `accent.pasteBg` + `#FFFFFF` foreground so it stays legible even when dimmed,
 * alongside balanced [Photo], [Note], and [Burn] pills.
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
            accentColor={accent.pasteBg}
            foregroundColor="#FFFFFF"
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
              { backgroundColor: accent.pasteBg, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Ionicons name="clipboard-outline" size={15} color="#FFFFFF" />
            <Text style={styles.fallbackPasteText} numberOfLines={1}>
              Paste
            </Text>
          </Pressable>
        )}
      </View>

      <View style={styles.pillGroup}>
        <Pressable
          onPress={onPickPhoto}
          accessibilityLabel="Pick photos"
          style={({ pressed }) => [
            styles.actionPill,
            { opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Ionicons name="image-outline" size={14} color={OLED.textPrimary} />
          <Text style={styles.actionPillText} numberOfLines={1}>
            Photo
          </Text>
        </Pressable>

        <Pressable
          onPress={onComposeNote}
          accessibilityLabel="New note"
          style={({ pressed }) => [
            styles.actionPill,
            { opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Ionicons name="create-outline" size={14} color={OLED.textPrimary} />
          <Text style={styles.actionPillText} numberOfLines={1}>
            Note
          </Text>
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
          <Ionicons name="flame-outline" size={14} color={OLED.warning} />
          <Text style={styles.burnPillText} numberOfLines={1}>
            Burn
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    overflow: 'visible',
  },
  // Strictly unclipped, opacity: 1.0 for UIPasteControl compliance
  pasteSlot: {
    width: 102,
    height: 40,
    opacity: 1,
    overflow: 'visible',
  },
  nativePasteControl: {
    width: 102,
    height: 40,
  },
  fallbackPasteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    width: 102,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: RADII.pill,
  },
  fallbackPasteText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  pillGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 40,
    paddingHorizontal: 8,
    borderRadius: RADII.pill,
    backgroundColor: OLED.cardBg,
    borderWidth: 1,
    borderColor: OLED.specularBorder,
  },
  actionPillText: {
    color: OLED.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  burnPill: {
    backgroundColor: OLED.warningSoft,
    borderColor: OLED.warningBorder,
  },
  burnPillText: {
    color: OLED.warning,
    fontSize: 12,
    fontWeight: '700',
  },
});
