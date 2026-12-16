import type { BlobVariant } from '@xclip/shared';

const textEncoder = new TextEncoder();

export async function sha256Bytes(input: string | Uint8Array): Promise<Uint8Array> {
  const raw = typeof input === 'string' ? textEncoder.encode(input) : input;
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return new Uint8Array(digest);
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = await sha256Bytes(input);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function base64urlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64urlDecode(input: string): Uint8Array | null {
  if (typeof input !== 'string' || input.length === 0 || !/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padLen = (4 - (input.length % 4)) % 4;
  if (padLen === 3) {
    return null;
  }
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  try {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function randomTokenB64u(byteLength = 32): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return base64urlEncode(buf);
}

export function randomId(prefix = ''): string {
  const raw = crypto.randomUUID().replace(/-/g, '');
  return prefix ? `${prefix}_${raw}` : raw;
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: ArrayBufferView | ArrayBuffer, b: ArrayBufferView | ArrayBuffer) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const normA = a.toLowerCase();
  const normB = b.toLowerCase();
  return constantTimeEqualBytes(textEncoder.encode(normA), textEncoder.encode(normB));
}

/**
 * Constant-time comparison for arbitrary-length secrets (e.g. BOOTSTRAP_SECRET):
 * hashes both inputs with SHA-256 first so input length is never leaked.
 */
export async function constantTimeEqualSecret(a: string, b: string): Promise<boolean> {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || b.length === 0) {
    return false;
  }
  const [hashA, hashB] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  return constantTimeEqualBytes(hashA, hashB);
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

export function isValidVaultId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{16,64}$/.test(id);
}

export function isValidClipId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

export function isValidDeviceId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

export function isValidSha256Hex(hex: string): boolean {
  return typeof hex === 'string' && /^[a-f0-9]{64}$/i.test(hex);
}

export function isValidVariant(value: string): value is BlobVariant {
  return value === 'full' || value === 'thumb';
}

/**
 * Normalizes a 4-character Crockford Base32 pairing slot ID (O->0, I/L->1, uppercase).
 * Returns null if invalid.
 */
export function normalizeSlotId(raw: string): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw
    .trim()
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{4}$/.test(normalized)) {
    return null;
  }
  return normalized;
}
