import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { AccentTheme } from '@xclip/shared';
import { LiquidGlassSurface } from '@/components/LiquidGlassSurface';
import { OLED, RADII, SPACING } from '@/theme/tokens';

export interface BatchActionBarProps {
  visible: boolean;
  selectedCount: number;
  totalCount: number;
  copyableTextCount: number;
  savableImageCount: number;
  savingPhotos?: boolean;
  accent: AccentTheme;
  onToggleSelectAll: () => void;
  onCopyAll: () => void;
  onSaveAllPhotos: () => void;
  onDeleteSelected: () => void;
}

/**
 * Floating Liquid Glass Batch Action Bar rendered above the tab bar
 * when Select mode is active in Stream or Vault.
 */
export function BatchActionBar({
  visible,
  selectedCount,
  totalCount,
  copyableTextCount,
  savableImageCount,
  savingPhotos = false,
  accent,
  onToggleSelectAll,
  onCopyAll,
  onSaveAllPhotos,
  onDeleteSelected,
}: BatchActionBarProps) {
  const insets = useSafeAreaInsets();

  if (!visible) return null;

  const allSelected = totalCount > 0 && selectedCount >= totalCount;
  const hasSelection = selectedCount > 0;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        { bottom: Math.max(insets.bottom, SPACING.md) + 66 },
      ]}
    >
      <LiquidGlassSurface
        borderRadius={RADII.xl}
        borderColor={accent.border}
        tintColor="rgba(12, 12, 20, 0.72)"
        intensity={68}
        style={styles.bar}
        contentStyle={styles.content}
      >
        <View style={styles.topRow}>
          <Pressable
            onPress={onToggleSelectAll}
            style={({ pressed }) => [
              styles.selectAllBtn,
              { opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons
              name={allSelected ? 'checkbox' : 'square-outline'}
              size={16}
              color={accent.text}
            />
            <Text style={[styles.selectAllText, { color: accent.text }]}>
              {allSelected ? 'Clear' : 'Select All'}
            </Text>
          </Pressable>

          <Text style={styles.countText}>
            {selectedCount} selected
          </Text>
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            onPress={onCopyAll}
            disabled={copyableTextCount === 0}
            style={({ pressed }) => [
              styles.actionPill,
              {
                backgroundColor:
                  copyableTextCount > 0 ? accent.tint : 'rgba(255,255,255,0.04)',
                borderColor:
                  copyableTextCount > 0 ? accent.border : OLED.subtleBorder,
                opacity: copyableTextCount === 0 ? 0.45 : pressed ? 0.75 : 1,
              },
            ]}
          >
            <Ionicons
              name="copy-outline"
              size={14}
              color={copyableTextCount > 0 ? accent.text : OLED.textTertiary}
            />
            <Text
              style={[
                styles.actionText,
                { color: copyableTextCount > 0 ? accent.text : OLED.textTertiary },
              ]}
              numberOfLines={1}
            >
              Copy{copyableTextCount > 0 ? ` (${copyableTextCount})` : ''}
            </Text>
          </Pressable>

          {savableImageCount > 0 ? (
            <Pressable
              onPress={onSaveAllPhotos}
              disabled={savingPhotos}
              style={({ pressed }) => [
                styles.actionPill,
                {
                  backgroundColor: accent.primary,
                  borderColor: accent.primary,
                  opacity: savingPhotos ? 0.7 : pressed ? 0.8 : 1,
                },
              ]}
            >
              {savingPhotos ? (
                <ActivityIndicator size="small" color={accent.onPrimary} />
              ) : (
                <Ionicons
                  name="download-outline"
                  size={14}
                  color={accent.onPrimary}
                />
              )}
              <Text
                style={[styles.actionText, { color: accent.onPrimary }]}
                numberOfLines={1}
              >
                {savingPhotos ? 'Saving…' : `Save (${savableImageCount})`}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={onDeleteSelected}
            disabled={!hasSelection}
            style={({ pressed }) => [
              styles.deletePill,
              { opacity: !hasSelection ? 0.4 : pressed ? 0.72 : 1 },
            ]}
            accessibilityLabel="Delete selected clips"
          >
            <Ionicons name="trash-outline" size={16} color={OLED.danger} />
          </Pressable>
        </View>
      </LiquidGlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
    alignItems: 'center',
    zIndex: 600,
  },
  bar: {
    width: '100%',
    maxWidth: 420,
    shadowColor: '#000000',
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  content: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    gap: SPACING.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  selectAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
  },
  selectAllText: {
    fontSize: 13,
    fontWeight: '700',
  },
  countText: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  actionPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 38,
    paddingHorizontal: 12,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  actionText: {
    fontSize: 13,
    fontWeight: '700',
  },
  deletePill: {
    width: 38,
    height: 38,
    borderRadius: RADII.pill,
    backgroundColor: OLED.dangerSoft,
    borderWidth: 1,
    borderColor: OLED.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
