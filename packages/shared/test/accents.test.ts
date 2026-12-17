import { describe, expect, it } from 'vitest';

import {
  ACCENT_IDS,
  ACCENT_THEMES,
  DEFAULT_ACCENT_ID,
  contrastRatio,
  getAccentTheme,
} from '../src/index';

describe('OLED accent themes & WCAG AA contrast', () => {
  it('defines all 6 accents with >= 4.5:1 contrast on #000000 and readable onPrimary', () => {
    expect(ACCENT_IDS).toEqual([
      'cobalt',
      'violet',
      'emerald',
      'amber',
      'rose',
      'ice',
    ]);

    for (const id of ACCENT_IDS) {
      const theme = ACCENT_THEMES[id];
      expect(theme.id).toBe(id);
      expect(contrastRatio(theme.primary, '#000000')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.text, '#000000')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.onPrimary, theme.primary)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(theme.pasteBg, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
      expect(theme.aurora).toHaveLength(3);
      expect(theme.focusGradient).toHaveLength(3);
    }
  });

  it('computes accurate contrast ratios and falls back to cobalt for unknown IDs', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#000000', '#000000')).toBeCloseTo(1, 5);
    expect(getAccentTheme('nonexistent').id).toBe(DEFAULT_ACCENT_ID);
    expect(getAccentTheme('emerald').id).toBe('emerald');
  });
});
