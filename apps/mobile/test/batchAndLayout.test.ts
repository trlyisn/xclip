import type { LocalClip } from '@xclip/shared';
import {
  buildBatchCopyText,
  collectCopyableTextClips,
  collectSavableImageClips,
} from '@/utils/batch';
import { formatDevicePlatform } from '@/utils/format';
import { computeModalSheetGeometry } from '@/utils/sheetLayout';

function makeClip(overrides: Partial<LocalClip>): LocalClip {
  return {
    id: 'clip-1',
    kind: 'text',
    payload: { v: 1, kind: 'text', text: 'hello' },
    encPayload: 'v1.a.b',
    sealed: false,
    dedupHmac: null,
    pinned: false,
    burnAfterCopy: false,
    hasBlob: false,
    blobReady: false,
    blobSize: null,
    thumbSize: null,
    deviceId: 'dev-1',
    createdAt: 1000,
    updatedAt: 1000,
    expiresAt: null,
    ...overrides,
  };
}

describe('batch helpers, sheet geometry, and platform formatting', () => {
  it('collects only non-burn, non-sealed text clips for Copy All', () => {
    const clips: LocalClip[] = [
      makeClip({ id: 't1', payload: { v: 1, kind: 'text', text: 'first' } }),
      makeClip({ id: 'b1', burnAfterCopy: true, sealed: true, payload: null }),
      makeClip({ id: 'i1', kind: 'image', blobReady: true, payload: { v: 1, kind: 'image' } }),
      makeClip({ id: 't2', payload: { v: 1, kind: 'text', text: 'second' } }),
    ];

    expect(collectCopyableTextClips(clips)).toEqual(['first', 'second']);
    expect(buildBatchCopyText(clips, new Set(['t1', 't2', 'b1']))).toEqual({
      text: 'first\n\nsecond',
      count: 2,
    });
    expect(buildBatchCopyText(clips, new Set(['b1']))).toEqual({
      text: '',
      count: 0,
    });
  });

  it('collects only ready or locally cached image clips for Save All', () => {
    const clips: LocalClip[] = [
      makeClip({ id: 't1' }),
      makeClip({ id: 'i1', kind: 'image', blobReady: true, payload: { v: 1, kind: 'image' } }),
      makeClip({ id: 'i2', kind: 'image', blobReady: false, localFullUri: 'file:///a.png', payload: { v: 1, kind: 'image' } }),
      makeClip({ id: 'i3', kind: 'image', blobReady: false, payload: { v: 1, kind: 'image' } }),
    ];

    expect(collectSavableImageClips(clips).map((c) => c.id)).toEqual(['i1', 'i2']);
    expect(collectSavableImageClips(clips, new Set(['i1', 'i3'])).map((c) => c.id)).toEqual([
      'i1',
    ]);
  });

  it('computes flush-bottom portrait sheet geometry and centered landscape card', () => {
    const portrait = computeModalSheetGeometry({ width: 393, height: 852, insetBottom: 34 });
    expect(portrait.isLandscape).toBe(false);
    expect(portrait.borderBottomLeftRadius).toBe(0);
    expect(portrait.borderBottomRightRadius).toBe(0);
    expect(portrait.borderTopLeftRadius).toBe(28);
    expect(portrait.scrollPaddingBottom).toBe(70);

    const landscape = computeModalSheetGeometry({ width: 852, height: 393, insetBottom: 21 });
    expect(landscape.isLandscape).toBe(true);
    expect(landscape.maxWidth).toBe(580);
    expect(landscape.borderBottomLeftRadius).toBe(24);
  });

  it('formats device platforms cleanly', () => {
    expect(formatDevicePlatform('ios')).toBe('iOS');
    expect(formatDevicePlatform('macos')).toBe('macOS');
    expect(formatDevicePlatform('windows')).toBe('Windows');
    expect(formatDevicePlatform('linux')).toBe('Linux');
    expect(formatDevicePlatform('web')).toBe('Web');
    expect(formatDevicePlatform('unknown')).toBe('Other');
  });
});
