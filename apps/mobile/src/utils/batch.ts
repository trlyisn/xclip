import type { LocalClip } from '@xclip/shared';

export function collectCopyableTextClips(
  clips: readonly LocalClip[],
  selectedIds?: ReadonlySet<string>
): string[] {
  const texts: string[] = [];
  for (const clip of clips) {
    if (selectedIds && !selectedIds.has(clip.id)) continue;
    if (clip.kind !== 'text' || clip.burnAfterCopy || clip.sealed) continue;
    const text = clip.payload?.text;
    if (typeof text === 'string' && text.length > 0) {
      texts.push(text);
    }
  }
  return texts;
}

export function buildBatchCopyText(
  clips: readonly LocalClip[],
  selectedIds?: ReadonlySet<string>
): { text: string; count: number } {
  const items = collectCopyableTextClips(clips, selectedIds);
  return {
    text: items.join('\n\n'),
    count: items.length,
  };
}

export function collectSavableImageClips(
  clips: readonly LocalClip[],
  selectedIds?: ReadonlySet<string>
): LocalClip[] {
  return clips.filter((clip) => {
    if (selectedIds && !selectedIds.has(clip.id)) return false;
    if (clip.kind !== 'image') return false;
    return Boolean(clip.localFullUri || clip.blobReady);
  });
}
