import React from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useReduceTransparency } from '@/hooks/useReduceTransparency';
import { OLED, RADII } from '@/theme/tokens';

export interface LiquidGlassSurfaceProps {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  /** Set to `null` when supplying per-corner border*Radius values via `style`. */
  borderRadius?: number | null;
  borderColor?: string;
  tintColor?: string;
  intensity?: number;
  interactive?: boolean;
  glassStyle?: 'regular' | 'clear';
}

/**
 * Apple HIG Liquid Glass / Ultra-thin Material container.
 * Uses native Liquid Glass on iOS 26+/27+ when available, falls back to
 * expo-blur systemUltraThinMaterialDark, and respects Reduce Transparency.
 *
 * 60fps Rule: Use ONLY for static chrome (headers, floating tab bar, modals,
 * floating action pills) — NEVER inside scrollable FlatList clip rows.
 */
export function LiquidGlassSurface({
  children,
  style,
  contentStyle,
  borderRadius = RADII.lg,
  borderColor = OLED.specularBorder,
  tintColor,
  intensity = 52,
  interactive = false,
  glassStyle = 'regular',
}: LiquidGlassSurfaceProps) {
  const reduceTransparency = useReduceTransparency();
  const canUseLiquidGlass =
    Platform.OS === 'ios' && !reduceTransparency && isLiquidGlassAvailable();

  const radiusStyle: ViewStyle | undefined =
    borderRadius === null ? undefined : { borderRadius };

  if (reduceTransparency) {
    return (
      <View
        style={[
          styles.container,
          radiusStyle,
          { backgroundColor: OLED.glassFallback, borderColor },
          style,
        ]}
      >
        <View style={contentStyle}>{children}</View>
      </View>
    );
  }

  if (canUseLiquidGlass) {
    return (
      <GlassView
        glassEffectStyle={glassStyle}
        colorScheme="dark"
        isInteractive={interactive}
        tintColor={tintColor ?? 'rgba(14, 14, 22, 0.28)'}
        style={[styles.nativeGlassContainer, radiusStyle, { borderColor }, style]}
      >
        <View style={contentStyle}>{children}</View>
      </GlassView>
    );
  }

  return (
    <View style={[styles.container, radiusStyle, { borderColor }, style]}>
      <BlurView
        intensity={intensity}
        tint="systemUltraThinMaterialDark"
        style={StyleSheet.absoluteFill}
      />
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: tintColor ?? 'rgba(10, 10, 18, 0.45)' },
        ]}
      />
      <View style={contentStyle}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    borderWidth: 1,
  },
  nativeGlassContainer: {
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
