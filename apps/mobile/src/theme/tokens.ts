import { Platform } from 'react-native';

export const OLED = {
  black: '#000000',
  obsidian: '#05050A',
  elevated: '#0C0C14',
  cardBg: 'rgba(18, 18, 26, 0.82)',
  cardBgPressed: 'rgba(28, 28, 40, 0.92)',
  cardBgElevated: 'rgba(24, 24, 34, 0.90)',
  glassFallback: 'rgba(14, 14, 22, 0.92)',
  sheetBg: 'rgba(12, 12, 18, 0.94)',
  specularBorder: 'rgba(255, 255, 255, 0.12)',
  subtleBorder: 'rgba(255, 255, 255, 0.08)',
  textPrimary: '#F7F8FC',
  textSecondary: 'rgba(242, 244, 252, 0.68)',
  textTertiary: 'rgba(242, 244, 252, 0.44)',
  danger: '#FB7185',
  dangerSoft: 'rgba(251, 113, 133, 0.16)',
  dangerBorder: 'rgba(251, 113, 133, 0.34)',
  warning: '#FBBF24',
  warningSoft: 'rgba(251, 191, 36, 0.15)',
  warningBorder: 'rgba(251, 191, 36, 0.34)',
  success: '#34D399',
  successSoft: 'rgba(52, 211, 153, 0.16)',
  successBorder: 'rgba(52, 211, 153, 0.34)',
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
} as const;

export const RADII = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
} as const;

export const FONTS = {
  mono: Platform.select({
    ios: 'Menlo',
    default: 'monospace',
  }),
} as const;

export const TAB_BAR_BOTTOM_CLEARANCE = 104;
