import { ACCENT_IDS, ACCENT_THEMES, contrastRatio } from '@xclip/shared';
import { OLED } from '@/theme/tokens';

describe('OLED Theme WCAG Contrast', () => {
  it('meets WCAG AA >= 4.5:1 for every shared accent primary and text token on #000000', () => {
    for (const id of ACCENT_IDS) {
      const theme = ACCENT_THEMES[id];
      expect(contrastRatio(theme.primary, '#000000')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.text, '#000000')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.onPrimary, theme.primary)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('ensures primary text and semantic status colors meet >= 4.5:1 on OLED #000000', () => {
    expect(contrastRatio(OLED.textPrimary, OLED.black)).toBeGreaterThanOrEqual(15);
    expect(contrastRatio(OLED.danger, OLED.black)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(OLED.warning, OLED.black)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(OLED.success, OLED.black)).toBeGreaterThanOrEqual(4.5);
  });
});
