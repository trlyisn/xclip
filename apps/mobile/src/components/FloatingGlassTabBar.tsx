import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { LiquidGlassSurface } from '@/components/LiquidGlassSurface';
import { OLED, RADII, SPACING } from '@/theme/tokens';

type ExpoRouterTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0];

export type FloatingGlassTabBarProps = ExpoRouterTabBarProps & {
  accentColor: string;
  accentTint: string;
  accentBorder: string;
  hapticsEnabled: boolean;
};

type TabIconName = React.ComponentProps<typeof Ionicons>['name'];

function getTabMeta(routeName: string): {
  label: string;
  icon: TabIconName;
  activeIcon: TabIconName;
} {
  switch (routeName) {
    case 'index':
      return {
        label: 'Stream',
        icon: 'flash-outline',
        activeIcon: 'flash',
      };
    case 'vault':
      return {
        label: 'Vault',
        icon: 'bookmark-outline',
        activeIcon: 'bookmark',
      };
    case 'settings':
      return {
        label: 'Settings',
        icon: 'options-outline',
        activeIcon: 'options',
      };
    default:
      return {
        label: routeName,
        icon: 'ellipse-outline',
        activeIcon: 'ellipse',
      };
  }
}

export function FloatingGlassTabBar({
  state,
  emitter,
  navigateToTab,
  accentColor,
  accentTint,
  accentBorder,
  hapticsEnabled,
}: FloatingGlassTabBarProps) {
  const insets = useSafeAreaInsets();

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        { paddingBottom: Math.max(insets.bottom, SPACING.md) },
      ]}
    >
      <LiquidGlassSurface
        borderRadius={RADII.pill}
        borderColor={OLED.specularBorder}
        tintColor="rgba(14, 14, 22, 0.28)"
        intensity={64}
        interactive
        style={styles.capsule}
        contentStyle={styles.row}
      >
        {state.routes.map((route, index) => {
          const isFocused = state.index === index;
          const meta = getTabMeta(route.name);

          const onPress = () => {
            if (hapticsEnabled) {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            }
            const event = emitter.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!isFocused && !event.defaultPrevented) {
              navigateToTab(route.key);
            }
          };

          const onLongPress = () => {
            emitter.emit({
              type: 'tabLongPress',
              target: route.key,
            });
          };

          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={isFocused ? { selected: true } : {}}
              accessibilityLabel={meta.label}
              onPress={onPress}
              onLongPress={onLongPress}
              style={({ pressed }) => [
                styles.tabItem,
                isFocused && {
                  backgroundColor: accentTint,
                  borderColor: accentBorder,
                  borderWidth: 1,
                },
                pressed && !isFocused ? { opacity: 0.7 } : undefined,
              ]}
            >
              <Ionicons
                name={isFocused ? meta.activeIcon : meta.icon}
                size={19}
                color={isFocused ? accentColor : OLED.textSecondary}
              />
              <Text
                style={[
                  styles.label,
                  { color: isFocused ? accentColor : OLED.textSecondary },
                ]}
              >
                {meta.label}
              </Text>
            </Pressable>
          );
        })}
      </LiquidGlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: SPACING.xl,
    right: SPACING.xl,
    bottom: 0,
    alignItems: 'center',
    zIndex: 500,
  },
  capsule: {
    width: '100%',
    maxWidth: 344,
    shadowColor: '#000000',
    shadowOpacity: 0.55,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 5,
    gap: 4,
  },
  tabItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
});
