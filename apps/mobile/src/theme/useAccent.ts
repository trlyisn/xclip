import { getAccentTheme, type AccentTheme } from '@xclip/shared';
import { useSettingsStore } from '@/store/useSettingsStore';

export function useAccent(): AccentTheme {
  const accentId = useSettingsStore((s) => s.accentId);
  return getAccentTheme(accentId);
}
