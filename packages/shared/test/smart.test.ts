import { describe, expect, it } from 'vitest';

import { canonicalizeForDedup, detectSmartContent } from '../src/index';

describe('detectSmartContent', () => {
  it('detects OTP / 2FA codes cleanly without false positives on years', () => {
    expect(detectSmartContent('482910')).toEqual({
      smartType: 'otp',
      smartMeta: { otpCode: '482910' },
    });
    expect(detectSmartContent('482 910')).toEqual({
      smartType: 'otp',
      smartMeta: { otpCode: '482910' },
    });
    expect(
      detectSmartContent('Your GitHub verification code is 849201. Expires in 10 minutes.'),
    ).toEqual({
      smartType: 'otp',
      smartMeta: { otpCode: '849201' },
    });
    expect(
      detectSmartContent('G-938271 is your Google verification code.'),
    ).toEqual({
      smartType: 'otp',
      smartMeta: { otpCode: '938271' },
    });
    expect(
      detectSmartContent('Use 7349 to verify your login code (valid in 2026).'),
    ).toEqual({
      smartType: 'otp',
      smartMeta: { otpCode: '7349' },
    });

    // Plain year should remain text
    expect(detectSmartContent('2026')).toEqual({
      smartType: 'text',
      smartMeta: {},
    });
  });

  it('detects URLs and extracts hostname', () => {
    expect(detectSmartContent('https://xclip.lol/stream?tab=vault')).toEqual({
      smartType: 'url',
      smartMeta: {
        urlHost: 'xclip.lol',
        urlHref: 'https://xclip.lol/stream?tab=vault',
      },
    });
    expect(detectSmartContent('http://localhost:5173/')).toEqual({
      smartType: 'url',
      smartMeta: {
        urlHost: 'localhost',
        urlHref: 'http://localhost:5173/',
      },
    });
    // Multi-word sentence containing a URL stays text
    expect(detectSmartContent('Check out https://xclip.lol right now').smartType).toBe(
      'text',
    );
  });

  it('detects hex, rgb/rgba, and hsl/hsla colors and normalizes hex', () => {
    expect(detectSmartContent('#4f9dff')).toEqual({
      smartType: 'color',
      smartMeta: { colorHex: '#4F9DFF' },
    });
    expect(detectSmartContent('#0af')).toEqual({
      smartType: 'color',
      smartMeta: { colorHex: '#00AAFF' },
    });
    expect(detectSmartContent('rgb(52, 211, 153)')).toEqual({
      smartType: 'color',
      smartMeta: { colorHex: '#34D399' },
    });
    expect(detectSmartContent('hsl(0, 100%, 50%)')).toEqual({
      smartType: 'color',
      smartMeta: { colorHex: '#FF0000' },
    });
    expect(detectSmartContent('rgb(300, 0, 0)').smartType).toBe('text');
  });

  it('detects code snippets across supported languages', () => {
    expect(detectSmartContent('{"ok": true, "count": 3}')).toEqual({
      smartType: 'code',
      smartMeta: { codeLang: 'json' },
    });
    expect(
      detectSmartContent('interface Vault { readonly id: string; count: number; }'),
    ).toEqual({
      smartType: 'code',
      smartMeta: { codeLang: 'ts' },
    });
    expect(
      detectSmartContent('export const sum = (a, b) => { return a + b; }'),
    ).toEqual({
      smartType: 'code',
      smartMeta: { codeLang: 'js' },
    });
    expect(
      detectSmartContent('def greet(name: str) -> str:\n    return f"hi {name}"'),
    ).toEqual({
      smartType: 'code',
      smartMeta: { codeLang: 'py' },
    });
    expect(
      detectSmartContent('import CryptoKit\nfunc seal(_ data: Data) throws -> Data { fatalError() }'),
    ).toEqual({
      smartType: 'code',
      smartMeta: { codeLang: 'swift' },
    });
    expect(
      detectSmartContent('SELECT id, updated_at FROM clips WHERE pinned = 1;'),
    ).toEqual({
      smartType: 'code',
      smartMeta: { codeLang: 'sql' },
    });
    expect(
      detectSmartContent('curl -sS https://xclip.lol/api/v1/health | jq .'),
    ).toEqual({
      smartType: 'code',
      smartMeta: { codeLang: 'bash' },
    });
    expect(
      detectSmartContent('<div class="glass"><span>xclip</span></div>'),
    ).toEqual({
      smartType: 'code',
      smartMeta: { codeLang: 'html' },
    });
    expect(
      detectSmartContent('.glass-card {\n  backdrop-filter: blur(24px);\n}'),
    ).toEqual({
      smartType: 'code',
      smartMeta: { codeLang: 'css' },
    });
  });

  it('falls back to text for regular prose', () => {
    expect(
      detectSmartContent('Pick up milk and coffee on the way home tonight.'),
    ).toEqual({
      smartType: 'text',
      smartMeta: {},
    });
  });
});

describe('canonicalizeForDedup', () => {
  it('normalizes CRLF/CR to LF and trims outer whitespace without mutating interior text', () => {
    expect(canonicalizeForDedup('  line1\r\nline2\rline3  \n')).toBe(
      'line1\nline2\nline3',
    );
    expect(canonicalizeForDedup('Keep   Inner  Case')).toBe('Keep   Inner  Case');
  });
});
