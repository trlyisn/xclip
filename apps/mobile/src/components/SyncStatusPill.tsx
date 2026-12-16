import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { RealtimeStatus } from '@xclip/shared';
import { OLED, RADII } from '@/theme/tokens';

export interface SyncStatusPillProps {
  status: RealtimeStatus;
  pendingCount: number;
  syncing: boolean;
  onPress?: () => void;
}

export function SyncStatusPill({
  status,
  pendingCount,
  syncing,
  onPress,
}: SyncStatusPillProps) {
  let dotColor: string = OLED.textTertiary;
  let label = 'Offline';

  if (status === 'revoked') {
    dotColor = OLED.danger;
    label = 'Revoked';
  } else if (pendingCount > 0) {
    dotColor = OLED.warning;
    label = `Offline · ${pendingCount} queued`;
  } else if (syncing) {
    dotColor = OLED.warning;
    label = 'Syncing…';
  } else if (status === 'connected') {
    dotColor = OLED.success;
    label = 'Synced';
  } else if (status === 'connecting' || status === 'reconnecting') {
    dotColor = OLED.warning;
    label = 'Reconnecting…';
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        { opacity: pressed ? 0.72 : 1 },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: dotColor }]} />
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: RADII.pill,
  },
  label: {
    color: OLED.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
});
