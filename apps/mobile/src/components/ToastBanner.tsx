import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LiquidGlassSurface } from '@/components/LiquidGlassSurface';
import { OLED, RADII, SPACING } from '@/theme/tokens';

export interface ToastAction {
  label: string;
  onPress: () => void;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'default' | 'success' | 'warning' | 'danger';
  action?: ToastAction;
}

export interface ToastBannerProps {
  toast: ToastMessage | null;
  accentColor: string;
  bottomOffset?: number;
  onDismiss?: () => void;
}

export function ToastBanner({
  toast,
  accentColor,
  bottomOffset = 104,
  onDismiss,
}: ToastBannerProps) {
  if (!toast) return null;

  const iconName =
    toast.tone === 'danger'
      ? 'alert-circle'
      : toast.tone === 'warning'
        ? 'flame'
        : toast.tone === 'success'
          ? 'checkmark-circle'
          : 'sparkles';

  const iconColor =
    toast.tone === 'danger'
      ? OLED.danger
      : toast.tone === 'warning'
        ? OLED.warning
        : toast.tone === 'success'
          ? OLED.success
          : accentColor;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrapper, { bottom: bottomOffset }]}
    >
      <LiquidGlassSurface
        borderRadius={RADII.pill}
        borderColor={
          toast.tone === 'danger'
            ? OLED.dangerBorder
            : toast.tone === 'warning'
              ? OLED.warningBorder
              : OLED.specularBorder
        }
        style={styles.pill}
        contentStyle={styles.content}
      >
        <Ionicons name={iconName} size={17} color={iconColor} />
        <Text style={styles.text} numberOfLines={2}>
          {toast.text}
        </Text>
        {toast.action ? (
          <Pressable
            onPress={() => {
              toast.action?.onPress();
              onDismiss?.();
            }}
            style={({ pressed }) => [
              styles.actionButton,
              { backgroundColor: accentColor, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Text style={styles.actionText}>{toast.action.label}</Text>
          </Pressable>
        ) : null}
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
    zIndex: 900,
  },
  pill: {
    maxWidth: 420,
    width: '100%',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 11,
    paddingHorizontal: SPACING.lg,
  },
  text: {
    flex: 1,
    color: OLED.textPrimary,
    fontSize: 13.5,
    fontWeight: '500',
  },
  actionButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADII.pill,
  },
  actionText: {
    color: '#000000',
    fontSize: 12.5,
    fontWeight: '700',
  },
});
