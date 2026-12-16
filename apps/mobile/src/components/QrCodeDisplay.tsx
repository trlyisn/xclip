import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'qrcode';
import Svg, { Path, Rect } from 'react-native-svg';
import { OLED, RADII } from '@/theme/tokens';

export interface QrCodeDisplayProps {
  value: string;
  size?: number;
}

/**
 * Pure-SVG retina QR code rendered using `qrcode` matrix + `react-native-svg`.
 * High-contrast dark modules on crisp light backing so any iPhone / desktop camera scans instantly.
 */
export function QrCodeDisplay({ value, size = 208 }: QrCodeDisplayProps) {
  const matrix = useMemo(() => {
    if (!value) return null;
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const data = qr.modules.data;
      let path = '';
      for (let row = 0; row < count; row++) {
        for (let col = 0; col < count; col++) {
          if (data[row * count + col]) {
            path += `M${col},${row}h1v1h-1z`;
          }
        }
      }
      return { count, path };
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) {
    return (
      <View style={[styles.fallback, { width: size, height: size }]}>
        <Text style={styles.fallbackText}>QR unavailable</Text>
      </View>
    );
  }

  const quietZone = 2;
  const viewBoxSize = matrix.count + quietZone * 2;

  return (
    <View style={[styles.frame, { width: size + 24, height: size + 24 }]}>
      <Svg
        width={size}
        height={size}
        viewBox={`${-quietZone} ${-quietZone} ${viewBoxSize} ${viewBoxSize}`}
      >
        <Rect
          x={-quietZone}
          y={-quietZone}
          width={viewBoxSize}
          height={viewBoxSize}
          fill="#FFFFFF"
        />
        <Path d={matrix.path} fill="#05050A" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    borderRadius: RADII.lg,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    borderWidth: 1,
    borderColor: OLED.specularBorder,
  },
  fallback: {
    borderRadius: RADII.lg,
    backgroundColor: OLED.cardBg,
    borderWidth: 1,
    borderColor: OLED.specularBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackText: {
    color: OLED.textSecondary,
    fontSize: 13,
  },
});
