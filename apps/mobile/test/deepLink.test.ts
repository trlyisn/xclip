import {
  buildCaptureShortcutUrl,
  buildCopyLatestShortcutUrl,
  parseIncomingDeepLink,
} from '@/services/deepLink';

describe('Apple Shortcuts & QR deep link parser', () => {
  it('parses xclip://capture with URL-encoded text, burn, pin, and title', () => {
    const parsed = parseIncomingDeepLink(
      'xclip://capture?text=Hello%20World%21&burn=1&pin=0&title=My%20Note'
    );
    expect(parsed).toEqual({
      type: 'capture',
      text: 'Hello World!',
      burnAfterCopy: true,
      pinned: false,
      title: 'My Note',
    });
  });

  it('defaults burnAfterCopy and pinned to false on minimal capture URL', () => {
    const parsed = parseIncomingDeepLink('xclip://capture?text=482910');
    expect(parsed).toEqual({
      type: 'capture',
      text: '482910',
      burnAfterCopy: false,
      pinned: false,
    });
  });

  it('parses xclip://copy-latest with optional leading slashes', () => {
    expect(parseIncomingDeepLink('xclip://copy-latest')).toEqual({
      type: 'copy-latest',
    });
    expect(parseIncomingDeepLink('xclip:///copy-latest')).toEqual({
      type: 'copy-latest',
    });
  });

  it('parses cvpair://v1 and xclip://pair QR pairing links', () => {
    const raw = 'cvpair://v1?u=https%3A%2F%2Fxclip.lol&k=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    expect(parseIncomingDeepLink(raw)).toEqual({
      type: 'pair-qr',
      rawUri: raw,
    });

    const alias = parseIncomingDeepLink(
      'xclip://pair?u=https%3A%2F%2Fxclip.lol&k=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    );
    expect(alias).toEqual({
      type: 'pair-qr',
      rawUri: raw,
    });
  });

  it('returns unknown for empty capture text or unrecognized routes', () => {
    expect(parseIncomingDeepLink('xclip://capture?text=')).toEqual({ type: 'unknown' });
    expect(parseIncomingDeepLink('xclip://other')).toEqual({ type: 'unknown' });
    expect(parseIncomingDeepLink('')).toEqual({ type: 'unknown' });
  });

  it('builds valid Shortcut template URLs', () => {
    expect(buildCaptureShortcutUrl('xclip', false)).toContain('xclip://capture?text=');
    expect(buildCaptureShortcutUrl('xclip', true)).toContain('burn=1');
    expect(buildCopyLatestShortcutUrl('xclip')).toBe('xclip://copy-latest');
  });
});
