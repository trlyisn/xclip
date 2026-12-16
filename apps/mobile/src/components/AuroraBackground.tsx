import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useReduceMotion } from '@/hooks/useReduceMotion';

export interface AuroraBackgroundProps {
  enabled: boolean;
  primaryColor: string;
  secondaryColor: string;
  tertiaryColor?: string;
}

/**
 * Subtle OLED Aurora ambient glow using SVG RadialGradients + Reanimated 4.
 * Respects iOS Reduce Motion and user Aurora toggle.
 * Never mounted on fullscreen media viewers or the Lock Overlay.
 */
export function AuroraBackground({
  enabled,
  primaryColor,
  secondaryColor,
  tertiaryColor,
}: AuroraBackgroundProps) {
  const reduceMotion = useReduceMotion();
  const driftA = useSharedValue(0);
  const driftB = useSharedValue(0);

  useEffect(() => {
    if (!enabled || reduceMotion) {
      cancelAnimation(driftA);
      cancelAnimation(driftB);
      driftA.set(0);
      driftB.set(0);
      return;
    }

    driftA.set(
      withRepeat(
        withTiming(1, {
          duration: 15000,
          easing: Easing.inOut(Easing.sin),
        }),
        -1,
        true
      )
    );
    driftB.set(
      withRepeat(
        withTiming(1, {
          duration: 20000,
          easing: Easing.inOut(Easing.sin),
        }),
        -1,
        true
      )
    );

    return () => {
      cancelAnimation(driftA);
      cancelAnimation(driftB);
    };
  }, [driftA, driftB, enabled, reduceMotion]);

  const orbAStyle = useAnimatedStyle(() => {
    const p = driftA.get();
    return {
      transform: [
        { translateX: interpolate(p, [0, 1], [-18, 22]) },
        { translateY: interpolate(p, [0, 1], [-12, 18]) },
        { scale: interpolate(p, [0, 1], [1, 1.07]) },
      ],
    };
  });

  const orbBStyle = useAnimatedStyle(() => {
    const p = driftB.get();
    return {
      transform: [
        { translateX: interpolate(p, [0, 1], [16, -24]) },
        { translateY: interpolate(p, [0, 1], [14, -18]) },
        { scale: interpolate(p, [0, 1], [1.05, 0.96]) },
      ],
    };
  });

  if (!enabled) return null;

  const third = tertiaryColor ?? secondaryColor;

  return (
    <View pointerEvents="none" style={styles.root}>
      <Animated.View style={[styles.orbTop, orbAStyle]}>
        <Svg width="100%" height="100%" viewBox="0 0 400 400">
          <Defs>
            <RadialGradient id="auroraTop" cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={primaryColor} stopOpacity="0.22" />
              <Stop offset="55%" stopColor={primaryColor} stopOpacity="0.07" />
              <Stop offset="100%" stopColor={primaryColor} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="400" height="400" fill="url(#auroraTop)" />
        </Svg>
      </Animated.View>

      <Animated.View style={[styles.orbBottom, orbBStyle]}>
        <Svg width="100%" height="100%" viewBox="0 0 420 420">
          <Defs>
            <RadialGradient id="auroraBottom" cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={secondaryColor} stopOpacity="0.18" />
              <Stop offset="52%" stopColor={third} stopOpacity="0.06" />
              <Stop offset="100%" stopColor={secondaryColor} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="420" height="420" fill="url(#auroraBottom)" />
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  orbTop: {
    position: 'absolute',
    top: -150,
    left: -120,
    width: 440,
    height: 440,
  },
  orbBottom: {
    position: 'absolute',
    bottom: -170,
    right: -130,
    width: 460,
    height: 460,
  },
});
