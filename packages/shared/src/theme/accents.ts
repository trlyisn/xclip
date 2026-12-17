export type AccentId =
  | 'cobalt'
  | 'violet'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'ice';

export interface AccentTheme {
  readonly id: AccentId;
  readonly name: string;
  /** Primary OLED accent color (WCAG AA >= 4.5:1 against #000000) */
  readonly primary: string;
  /** High-legibility label/badge text color on OLED dark glass */
  readonly text: string;
  /** Foreground text/icon color rendered on top of `primary` */
  readonly onPrimary: string;
  /** Rich mid-dark accent background with WCAG >= 4.5:1 contrast against #FFFFFF (for iOS UIPasteControl) */
  readonly pasteBg: string;
  /** Subtle tinted glass surface */
  readonly surface: string;
  /** Active pill/tab glass surface */
  readonly surfaceStrong: string;
  /** Soft badge/icon tint */
  readonly tint: string;
  /** Specular accent hairline border */
  readonly border: string;
  /** Soft focus ring / active ambient glow */
  readonly glow: string;
  /** Three subtle radial orb stops for Aurora ambient lighting */
  readonly aurora: readonly [string, string, string];
  /** Multi-stop focus border gradient */
  readonly focusGradient: readonly [string, string, string];
}

export const ACCENT_IDS: readonly AccentId[] = [
  'cobalt',
  'violet',
  'emerald',
  'amber',
  'rose',
  'ice',
] as const;

export const DEFAULT_ACCENT_ID: AccentId = 'cobalt';

export const ACCENT_THEMES: Readonly<Record<AccentId, AccentTheme>> = {
  cobalt: {
    id: 'cobalt',
    name: 'Cobalt',
    primary: '#4F9DFF',
    text: '#7AB8FF',
    onPrimary: '#05050A',
    pasteBg: '#1D5FD6',
    surface: 'rgba(79, 157, 255, 0.12)',
    surfaceStrong: 'rgba(79, 157, 255, 0.22)',
    tint: 'rgba(79, 157, 255, 0.16)',
    border: 'rgba(79, 157, 255, 0.36)',
    glow: 'rgba(79, 157, 255, 0.28)',
    aurora: ['#1E3A8A', '#0EA5E9', '#312E81'],
    focusGradient: ['#4F9DFF', '#38BDF8', '#818CF8'],
  },
  violet: {
    id: 'violet',
    name: 'Violet',
    primary: '#A78BFA',
    text: '#C4B5FD',
    onPrimary: '#05050A',
    pasteBg: '#6D42D8',
    surface: 'rgba(167, 139, 250, 0.12)',
    surfaceStrong: 'rgba(167, 139, 250, 0.22)',
    tint: 'rgba(167, 139, 250, 0.16)',
    border: 'rgba(167, 139, 250, 0.36)',
    glow: 'rgba(167, 139, 250, 0.28)',
    aurora: ['#4C1D95', '#7C3AED', '#1E1B4B'],
    focusGradient: ['#A78BFA', '#C084FC', '#60A5FA'],
  },
  emerald: {
    id: 'emerald',
    name: 'Emerald',
    primary: '#34D399',
    text: '#6EE7B7',
    onPrimary: '#05050A',
    pasteBg: '#0F7659',
    surface: 'rgba(52, 211, 153, 0.12)',
    surfaceStrong: 'rgba(52, 211, 153, 0.22)',
    tint: 'rgba(52, 211, 153, 0.16)',
    border: 'rgba(52, 211, 153, 0.36)',
    glow: 'rgba(52, 211, 153, 0.28)',
    aurora: ['#064E3B', '#0D9488', '#022C22'],
    focusGradient: ['#34D399', '#2DD4BF', '#38BDF8'],
  },
  amber: {
    id: 'amber',
    name: 'Amber',
    primary: '#FBBF24',
    text: '#FCD34D',
    onPrimary: '#05050A',
    pasteBg: '#9A5B04',
    surface: 'rgba(251, 191, 36, 0.12)',
    surfaceStrong: 'rgba(251, 191, 36, 0.22)',
    tint: 'rgba(251, 191, 36, 0.16)',
    border: 'rgba(251, 191, 36, 0.36)',
    glow: 'rgba(251, 191, 36, 0.28)',
    aurora: ['#78350F', '#D97706', '#451A03'],
    focusGradient: ['#FBBF24', '#FB923C', '#FDE047'],
  },
  rose: {
    id: 'rose',
    name: 'Rose',
    primary: '#FB7185',
    text: '#FDA4AF',
    onPrimary: '#05050A',
    pasteBg: '#C4244B',
    surface: 'rgba(251, 113, 133, 0.12)',
    surfaceStrong: 'rgba(251, 113, 133, 0.22)',
    tint: 'rgba(251, 113, 133, 0.16)',
    border: 'rgba(251, 113, 133, 0.36)',
    glow: 'rgba(251, 113, 133, 0.28)',
    aurora: ['#881337', '#E11D48', '#4C0519'],
    focusGradient: ['#FB7185', '#F472B6', '#C084FC'],
  },
  ice: {
    id: 'ice',
    name: 'Ice',
    primary: '#38BDF8',
    text: '#7DD3FC',
    onPrimary: '#05050A',
    pasteBg: '#0E6BA8',
    surface: 'rgba(56, 189, 248, 0.12)',
    surfaceStrong: 'rgba(56, 189, 248, 0.22)',
    tint: 'rgba(56, 189, 248, 0.16)',
    border: 'rgba(56, 189, 248, 0.36)',
    glow: 'rgba(56, 189, 248, 0.28)',
    aurora: ['#0C4A6E', '#0284C7', '#164E63'],
    focusGradient: ['#38BDF8', '#22D3EE', '#818CF8'],
  },
};

export function getAccentTheme(id?: string | null): AccentTheme {
  if (id && id in ACCENT_THEMES) {
    return ACCENT_THEMES[id as AccentId];
  }
  return ACCENT_THEMES[DEFAULT_ACCENT_ID];
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  let normalized = clean;
  if (clean.length === 3) {
    normalized = `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    throw new Error(`Invalid hex color: "${hex}"`);
  }
  const r = Number.parseInt(normalized.slice(0, 2), 16) / 255;
  const g = Number.parseInt(normalized.slice(2, 4), 16) / 255;
  const b = Number.parseInt(normalized.slice(4, 6), 16) / 255;
  return [r, g, b];
}

function linearizeChannel(channel: number): number {
  return channel <= 0.03928
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);
}

/**
 * Computes WCAG 2.1 relative luminance for a 3- or 6-digit hex color.
 */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

/**
 * Computes WCAG 2.1 contrast ratio between two hex colors (range 1..21).
 */
export function contrastRatio(hexA: string, hexB: string = '#000000'): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}
