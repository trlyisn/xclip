import type { CodeLanguage, SmartMeta, SmartType } from '../types';

export interface SmartDetectionResult {
  smartType: SmartType;
  smartMeta: SmartMeta;
}

const HEX_COLOR_RE =
  /^#(?:([0-9a-fA-F]{3})|([0-9a-fA-F]{4})|([0-9a-fA-F]{6})|([0-9a-fA-F]{8}))$/;

const RGB_COLOR_RE =
  /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/i;

const HSL_COLOR_RE =
  /^hsla?\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)%\s*,\s*(\d{1,3}(?:\.\d+)?)%(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/i;

const BARE_OTP_RE = /^(?:(\d{6})|(\d{3})[\s-](\d{3})|(\d{8})|(\d{4})[\s-](\d{4}))$/;

const GOOGLE_OTP_RE = /\bG-(\d{6})\b/;

const OTP_KEYWORD_RE =
  /\b(?:otp|2fa|verification|verify|passcode|one[- ]time|security\s+code|login\s+code|log[- ]in\s+code|sign[- ]?in\s+code|auth(?:entication)?\s+code|confirm(?:ation)?\s+code|access\s+code|reset\s+code|pin\s+code|your\s+code|code\s+is|code\s*:)\b/i;

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

function hslToHex(h: number, sPct: number, lPct: number): string | null {
  if (sPct < 0 || sPct > 100 || lPct < 0 || lPct > 100) return null;
  const hue = ((h % 360) + 360) % 360;
  const s = sPct / 100;
  const l = lPct / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) {
    r = c;
    g = x;
  } else if (hue < 120) {
    r = x;
    g = c;
  } else if (hue < 180) {
    g = c;
    b = x;
  } else if (hue < 240) {
    g = x;
    b = c;
  } else if (hue < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }

  return `#${toHexByte((r + m) * 255)}${toHexByte((g + m) * 255)}${toHexByte((b + m) * 255)}`;
}

function detectColor(trimmed: string): string | null {
  if (trimmed.length > 64 || trimmed.includes('\n')) return null;

  const hexMatch = HEX_COLOR_RE.exec(trimmed);
  if (hexMatch) {
    if (hexMatch[1]) {
      const [r, g, b] = hexMatch[1].toUpperCase().split('') as [
        string,
        string,
        string,
      ];
      return `#${r}${r}${g}${g}${b}${b}`;
    }
    if (hexMatch[2]) {
      const [r, g, b, a] = hexMatch[2].toUpperCase().split('') as [
        string,
        string,
        string,
        string,
      ];
      return `#${r}${r}${g}${g}${b}${b}${a}${a}`;
    }
    return trimmed.toUpperCase();
  }

  const rgbMatch = RGB_COLOR_RE.exec(trimmed);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (r <= 255 && g <= 255 && b <= 255) {
      return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
    }
    return null;
  }

  const hslMatch = HSL_COLOR_RE.exec(trimmed);
  if (hslMatch) {
    const h = Number(hslMatch[1]);
    const s = Number(hslMatch[2]);
    const l = Number(hslMatch[3]);
    return hslToHex(h, s, l);
  }

  return null;
}

function detectUrl(trimmed: string): { urlHost: string; urlHref: string } | null {
  if (trimmed.length > 2048 || /\s/.test(trimmed)) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    if (!host) return null;
    if (host !== 'localhost' && !host.includes('.') && !host.includes(':')) {
      return null;
    }
    return { urlHost: host, urlHref: url.href };
  } catch {
    return null;
  }
}

function detectOtp(trimmed: string): string | null {
  const bare = BARE_OTP_RE.exec(trimmed);
  if (bare) {
    if (bare[1]) return bare[1];
    if (bare[2] && bare[3]) return `${bare[2]}${bare[3]}`;
    if (bare[4]) return bare[4];
    if (bare[5] && bare[6]) return `${bare[5]}${bare[6]}`;
  }

  if (trimmed.length > 280) return null;

  const googleMatch = GOOGLE_OTP_RE.exec(trimmed);
  if (googleMatch?.[1]) {
    return googleMatch[1];
  }

  if (!OTP_KEYWORD_RE.test(trimmed)) {
    return null;
  }

  // Match 4-8 digit tokens (or 3+3 / 4+4 split tokens) that aren't part of longer numbers.
  const candidates: string[] = [];
  const tokenRe = /(?<![\dA-Za-z])(\d{3}[\s-]\d{3}|\d{4}[\s-]\d{4}|\d{4,8})(?![\dA-Za-z])/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(trimmed)) !== null) {
    const digits = match[1]!.replace(/[\s-]/g, '');
    if (digits.length >= 4 && digits.length <= 8) {
      candidates.push(digits);
    }
  }

  if (candidates.length === 0) return null;

  // Prefer 6-digit codes first, then non-year codes, then first match.
  const sixDigit = candidates.find((c) => c.length === 6);
  if (sixDigit) return sixDigit;

  const nonYear = candidates.find((c) => {
    if (c.length !== 4) return true;
    const num = Number(c);
    return num < 1900 || num > 2099;
  });
  return nonYear ?? candidates[0]!;
}

function detectCodeLanguage(trimmed: string): CodeLanguage | null {
  if (trimmed.length < 6) return null;

  // JSON object / array
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === 'object') {
        return 'json';
      }
    } catch {
      // Not valid JSON; continue checking other languages.
    }
  }

  // Shebang for bash/shell
  if (/^#!\s*\/(?:usr\/bin\/env\s+)?(?:ba|z|da)?sh\b/m.test(trimmed)) {
    return 'bash';
  }

  // HTML
  if (
    /^<!doctype\s+html\b/i.test(trimmed) ||
    /<html\b/i.test(trimmed) ||
    /<(div|span|section|main|header|footer|nav|button|form|input|script|style|head|body|table|ul|ol|li|h[1-6]|a|img)\b[^>]*>[\s\S]*<\/\1>/i.test(
      trimmed,
    )
  ) {
    return 'html';
  }

  // SQL
  if (
    /^\s*(?:SELECT\b[\s\S]+\bFROM\b|INSERT\s+INTO\b|UPDATE\s+[\w."`]+\s+SET\b|DELETE\s+FROM\b|CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|INDEX)\b|ALTER\s+TABLE\b|WITH\s+\w+\s+AS\s*\()/i.test(
      trimmed,
    )
  ) {
    return 'sql';
  }

  // Swift
  if (
    /\bimport\s+(?:SwiftUI|UIKit|Foundation|CryptoKit|AVFoundation|ExpoModulesCore)\b/.test(
      trimmed,
    ) ||
    /\b(?:func\s+\w+\s*\([^)]*\)\s*(?:async\s+)?(?:throws\s+)?(?:->|\{)|struct\s+\w+\s*:\s*\w+|guard\s+let\s+\w+\s*=|@State\b|@Published\b)/.test(
      trimmed,
    )
  ) {
    return 'swift';
  }

  // Python
  if (
    /^\s*(?:def\s+\w+\s*\([^)]*\)\s*(?:->\s*[^:]+)?\s*:|async\s+def\s+\w+\s*\(|class\s+\w+(?:\([^)]*\))?\s*:|from\s+[\w.]+\s+import\s+\w+|if\s+__name__\s*==\s*['"]__main__['"]\s*:)/m.test(
      trimmed,
    )
  ) {
    return 'py';
  }

  // TypeScript (checked before JS)
  if (
    /\b(?:interface\s+[A-Z]\w*\s*(?:extends\s+[\w<>,\s]+)?\{|type\s+[A-Z]\w*(?:<[^>]+>)?\s*=|readonly\s+\w+\s*:|as\s+const\b|:\s*(?:string|number|boolean|unknown|never|void|Record<|Promise<|Array<|Uint8Array)\b)/.test(
      trimmed,
    ) &&
    /[{};=()]/.test(trimmed)
  ) {
    return 'ts';
  }

  // JavaScript
  if (
    /\b(?:export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class)\b|import\s+(?:[\w*{},\s]+)\s+from\s+['"][^'"]+['"]|(?:const|let|var)\s+[\w{[\s,}]+=\s*(?:async\s+)?(?:\([^)]*\)\s*=>|function\b|\{|\[|await\b)|function\s+\w+\s*\([^)]*\)\s*\{)/.test(
      trimmed,
    )
  ) {
    return 'js';
  }

  // CSS
  if (
    /(?:^|\n)\s*(?:[.#@][\w-]+|[\w-]+(?:\s*[>+~]\s*[\w.-]+)?)\s*\{\s*[\w-]+\s*:\s*[^;{}]+;/m.test(
      trimmed,
    )
  ) {
    return 'css';
  }

  // Bash / CLI commands (multi-line or flag/pipe-heavy single line)
  if (
    /^\s*(?:curl|wget|git|npm|npx|bun|pnpm|yarn|docker|kubectl|wrangler|chmod|chown|sudo|ssh|scp|tar|rsync|export\s+[A-Z_][A-Z0-9_]*=)\b/.test(
      trimmed,
    ) &&
    (/(?:\s--?[a-zA-Z]|&&|\|\||\s\|\s|\\\n)/.test(trimmed) ||
      trimmed.includes('\n'))
  ) {
    return 'bash';
  }

  return null;
}

export function detectSmartContent(text: string): SmartDetectionResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { smartType: 'text', smartMeta: {} };
  }

  const colorHex = detectColor(trimmed);
  if (colorHex) {
    return { smartType: 'color', smartMeta: { colorHex } };
  }

  const url = detectUrl(trimmed);
  if (url) {
    return { smartType: 'url', smartMeta: url };
  }

  const otpCode = detectOtp(trimmed);
  if (otpCode) {
    return { smartType: 'otp', smartMeta: { otpCode } };
  }

  const codeLang = detectCodeLanguage(trimmed);
  if (codeLang) {
    return { smartType: 'code', smartMeta: { codeLang } };
  }

  return { smartType: 'text', smartMeta: {} };
}
