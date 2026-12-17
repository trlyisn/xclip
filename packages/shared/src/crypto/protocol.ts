import type {
  BlobVariant,
  CryptoAdapter,
  DecryptedClipPayload,
  PairingCodeParts,
  QrPairingPayload,
  WrappedPairingContent,
} from '../types';

/* -------------------------------------------------------------------------- */
/* IMMUTABLE Protocol Constants (never derived from brand.config.json)        */
/* -------------------------------------------------------------------------- */

export const DOMAIN_VAULT_ID = 'cv:id:v1:' as const;
export const DOMAIN_AUTH = 'cv:auth:v1' as const;
export const DOMAIN_ENC = 'cv:enc:v1' as const;
export const DOMAIN_DEDUP = 'cv:dedup:v1' as const;
export const DOMAIN_PAIR_AAD_PREFIX = 'cv:pair:v1:' as const;
export const QR_PAIR_PREFIX = 'cvpair://v1' as const;

export const TEXT_ENVELOPE_VERSION = 'v1' as const;
export const BLOB_ENVELOPE_VERSION = 0x01 as const;
export const AES_GCM_IV_BYTES = 12;
export const AES_GCM_TAG_BYTES = 16;
export const VAULT_KEY_BYTES = 32;
export const VAULT_ID_HEX_LENGTH = 32;
export const PBKDF2_ITERATIONS = 300_000;
export const PBKDF2_DERIVED_BYTES = 64;
export const PAIRING_SALT_BYTES = 16;
export const PAIRING_SLOT_LENGTH = 4;
export const PAIRING_PIN_LENGTH = 6;
export const PAIRING_CODE_LENGTH = PAIRING_SLOT_LENGTH + PAIRING_PIN_LENGTH;

export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const BASE64_DECODE_TABLE = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64URL_ALPHABET.length; i++) {
  BASE64_DECODE_TABLE[BASE64URL_ALPHABET.charCodeAt(i)] = i;
}
BASE64_DECODE_TABLE['+'.charCodeAt(0)] = 62;
BASE64_DECODE_TABLE['/'.charCodeAt(0)] = 63;

const CROCKFORD_DECODE_TABLE = new Int16Array(128).fill(-1);
for (let i = 0; i < CROCKFORD_ALPHABET.length; i++) {
  CROCKFORD_DECODE_TABLE[CROCKFORD_ALPHABET.charCodeAt(i)] = i;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

/* -------------------------------------------------------------------------- */
/* Byte & Encoding Primitives                                                 */
/* -------------------------------------------------------------------------- */

export function utf8Encode(value: string): Uint8Array {
  return textEncoder.encode(value);
}

export function utf8Decode(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

export function concatBytes(...arrays: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const arr of arrays) {
    total += arr.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.byteLength;
  }
  return out;
}

export function base64urlEncode(bytes: Uint8Array): string {
  const len = bytes.byteLength;
  if (len === 0) return '';

  const parts: string[] = [];
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1]!;
    const b2 = bytes[i + 2]!;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    parts.push(
      BASE64URL_ALPHABET[(triplet >>> 18) & 63]!,
      BASE64URL_ALPHABET[(triplet >>> 12) & 63]!,
      BASE64URL_ALPHABET[(triplet >>> 6) & 63]!,
      BASE64URL_ALPHABET[triplet & 63]!,
    );
  }

  const remaining = len - i;
  if (remaining === 1) {
    const b0 = bytes[i]!;
    parts.push(
      BASE64URL_ALPHABET[(b0 >>> 2) & 63]!,
      BASE64URL_ALPHABET[(b0 << 4) & 63]!,
    );
  } else if (remaining === 2) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1]!;
    const pair = (b0 << 8) | b1;
    parts.push(
      BASE64URL_ALPHABET[(pair >>> 10) & 63]!,
      BASE64URL_ALPHABET[(pair >>> 4) & 63]!,
      BASE64URL_ALPHABET[(pair << 2) & 63]!,
    );
  }

  return parts.join('');
}

export function base64urlDecode(input: string): Uint8Array {
  const trimmed = input.trim().replace(/=+$/, '');
  if (trimmed.length === 0) return new Uint8Array(0);
  if (trimmed.length % 4 === 1) {
    throw new Error('Invalid base64url string length');
  }

  const outLen = Math.floor((trimmed.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    const val = code < 128 ? BASE64_DECODE_TABLE[code]! : -1;
    if (val === -1) {
      throw new Error(`Invalid base64url character at index ${i}`);
    }
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[outIdx++] = (buffer >>> bits) & 0xff;
    }
  }

  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) {
    throw new Error('Invalid non-zero trailing bits in base64url input');
  }

  return out;
}

export function hexEncode(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexDecode(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) {
    throw new Error('Invalid hex string length');
  }
  if (!/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid hex characters');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Crockford Base32 & Recovery Key Formatting                                 */
/* -------------------------------------------------------------------------- */

function normalizeCrockfordChar(ch: string): string {
  if (ch === 'O') return '0';
  if (ch === 'I' || ch === 'L') return '1';
  return ch;
}

export function normalizeCrockfordString(input: string): string {
  const stripped = input.replace(/[\s-]+/g, '').toUpperCase();
  let normalized = '';
  for (let i = 0; i < stripped.length; i++) {
    normalized += normalizeCrockfordChar(stripped[i]!);
  }
  return normalized;
}

export function crockfordEncode(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  let out = '';
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < bytes.byteLength; i++) {
    buffer = (buffer << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD_ALPHABET[(buffer >>> bits) & 31]!;
    }
  }

  if (bits > 0) {
    out += CROCKFORD_ALPHABET[(buffer << (5 - bits)) & 31]!;
  }

  return out;
}

export function crockfordDecode(
  input: string,
  expectedBytes?: number,
): Uint8Array {
  const clean = normalizeCrockfordString(input);
  if (clean.length === 0) {
    if (expectedBytes !== undefined && expectedBytes !== 0) {
      throw new Error(`Expected ${expectedBytes} bytes, got empty input`);
    }
    return new Uint8Array(0);
  }

  const outLen = Math.floor((clean.length * 5) / 8);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const val = code < 128 ? CROCKFORD_DECODE_TABLE[code]! : -1;
    if (val === -1) {
      throw new Error(`Invalid Crockford Base32 character "${clean[i]}"`);
    }
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[outIdx++] = (buffer >>> bits) & 0xff;
    }
  }

  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) {
    throw new Error('Invalid Crockford Base32 padding bits');
  }

  if (expectedBytes !== undefined && out.byteLength !== expectedBytes) {
    throw new Error(
      `Expected ${expectedBytes} decoded bytes, got ${out.byteLength}`,
    );
  }

  return out;
}

export function assertVaultKeyBytes(vaultKeyB64: string): Uint8Array {
  const bytes = base64urlDecode(vaultKeyB64);
  if (bytes.byteLength !== VAULT_KEY_BYTES) {
    throw new Error(
      `Invalid vault key length: expected ${VAULT_KEY_BYTES} bytes, got ${bytes.byteLength}`,
    );
  }
  return bytes;
}

/**
 * Formats a 32-byte base64url vaultKey into grouped Crockford Base32 (`XXXX-XXXX-...`).
 */
export function formatRecoveryKey(vaultKeyB64: string): string {
  const bytes = assertVaultKeyBytes(vaultKeyB64);
  const encoded = crockfordEncode(bytes);
  const groups: string[] = [];
  for (let i = 0; i < encoded.length; i += 4) {
    groups.push(encoded.slice(i, i + 4));
  }
  return groups.join('-');
}

/**
 * Parses a grouped or raw Crockford Base32 recovery key back into a 32-byte base64url vaultKey.
 */
export function parseRecoveryKey(input: string): string {
  const bytes = crockfordDecode(input, VAULT_KEY_BYTES);
  return base64urlEncode(bytes);
}

/* -------------------------------------------------------------------------- */
/* QR Pairing URI (`cvpair://v1?u=...&k=...`)                                 */
/* -------------------------------------------------------------------------- */

function normalizeServerUrl(serverUrl: string): string {
  const trimmed = serverUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid server URL: "${serverUrl}"`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported server URL protocol: ${parsed.protocol}`);
  }
  const withoutTrailingSlash = parsed.toString().replace(/\/+$/, '');
  return withoutTrailingSlash;
}

export function encodeQrPairing(payload: QrPairingPayload): string {
  const normalizedUrl = normalizeServerUrl(payload.serverUrl);
  const keyBytes = assertVaultKeyBytes(payload.vaultKeyB64);
  const canonicalKey = base64urlEncode(keyBytes);
  let uri = `${QR_PAIR_PREFIX}?u=${encodeURIComponent(normalizedUrl)}&k=${encodeURIComponent(canonicalKey)}`;
  const ci = payload.cfAccessClientId?.trim();
  const cs = payload.cfAccessClientSecret?.trim();
  if (ci && cs) {
    uri += `&ci=${encodeURIComponent(ci)}&cs=${encodeURIComponent(cs)}`;
  }
  return uri;
}

export function decodeQrPairing(uri: string): QrPairingPayload {
  const trimmed = uri.trim();
  const expectedPrefix = `${QR_PAIR_PREFIX}?`;
  if (!trimmed.toLowerCase().startsWith(expectedPrefix)) {
    throw new Error(`Invalid QR pairing URI prefix (expected "${QR_PAIR_PREFIX}?")`);
  }
  const query = trimmed.slice(expectedPrefix.length);
  const params = new URLSearchParams(query);
  const rawUrl = params.get('u');
  const rawKey = params.get('k');

  if (!rawUrl || !rawKey) {
    throw new Error('QR pairing URI is missing required "u" or "k" parameters');
  }

  const serverUrl = normalizeServerUrl(rawUrl);
  const keyBytes = assertVaultKeyBytes(rawKey);
  const ci = params.get('ci')?.trim();
  const cs = params.get('cs')?.trim();
  return {
    serverUrl,
    vaultKeyB64: base64urlEncode(keyBytes),
    ...(ci && cs ? { cfAccessClientId: ci, cfAccessClientSecret: cs } : {}),
  };
}

/* -------------------------------------------------------------------------- */
/* 10-Char Pairing Code (`XXXX-XXX-XXX`)                                      */
/* -------------------------------------------------------------------------- */

export function generatePairingParts(randomBytes: Uint8Array): PairingCodeParts {
  if (randomBytes.byteLength < PAIRING_CODE_LENGTH) {
    throw new Error(
      `Expected at least ${PAIRING_CODE_LENGTH} random bytes, got ${randomBytes.byteLength}`,
    );
  }
  let chars = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
    chars += CROCKFORD_ALPHABET[randomBytes[i]! & 31]!;
  }
  const slotId = chars.slice(0, PAIRING_SLOT_LENGTH);
  const pin = chars.slice(PAIRING_SLOT_LENGTH, PAIRING_CODE_LENGTH);
  return {
    slotId,
    pin,
    formatted: `${slotId}-${pin.slice(0, 3)}-${pin.slice(3, 6)}`,
  };
}

export function parsePairingCode(input: string): PairingCodeParts {
  const clean = normalizeCrockfordString(input);
  if (clean.length !== PAIRING_CODE_LENGTH) {
    throw new Error(
      `Pairing code must be ${PAIRING_CODE_LENGTH} characters (got ${clean.length})`,
    );
  }
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code >= 128 || CROCKFORD_DECODE_TABLE[code] === -1) {
      throw new Error(`Invalid pairing code character "${clean[i]}"`);
    }
  }
  const slotId = clean.slice(0, PAIRING_SLOT_LENGTH);
  const pin = clean.slice(PAIRING_SLOT_LENGTH, PAIRING_CODE_LENGTH);
  return {
    slotId,
    pin,
    formatted: `${slotId}-${pin.slice(0, 3)}-${pin.slice(3, 6)}`,
  };
}

/* -------------------------------------------------------------------------- */
/* AAD & Envelope Codecs                                                      */
/* -------------------------------------------------------------------------- */

export function clipAad(vaultId: string, clipId: string): string {
  return `clip:${vaultId}:${clipId}`;
}

export function blobAad(
  vaultId: string,
  clipId: string,
  variant: BlobVariant,
): string {
  return `blob:${vaultId}:${clipId}:${variant}`;
}

export function pairAad(slotId: string): string {
  return `${DOMAIN_PAIR_AAD_PREFIX}${normalizeCrockfordString(slotId)}`;
}

export function vaultIdInput(vaultKeyBytes: Uint8Array): Uint8Array {
  return concatBytes(utf8Encode(DOMAIN_VAULT_ID), vaultKeyBytes);
}

export function formatVaultIdFromDigest(sha256Digest: Uint8Array): string {
  return hexEncode(sha256Digest).slice(0, VAULT_ID_HEX_LENGTH);
}

export function encodeTextEnvelope(
  iv: Uint8Array,
  ciphertextAndTag: Uint8Array,
): string {
  if (iv.byteLength !== AES_GCM_IV_BYTES) {
    throw new Error(`Expected ${AES_GCM_IV_BYTES}-byte IV, got ${iv.byteLength}`);
  }
  if (ciphertextAndTag.byteLength < AES_GCM_TAG_BYTES) {
    throw new Error('Ciphertext must include 16-byte authentication tag');
  }
  return `${TEXT_ENVELOPE_VERSION}.${base64urlEncode(iv)}.${base64urlEncode(ciphertextAndTag)}`;
}

export function decodeTextEnvelope(envelope: string): {
  version: typeof TEXT_ENVELOPE_VERSION;
  iv: Uint8Array;
  ciphertextAndTag: Uint8Array;
} {
  const parts = envelope.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid text envelope format');
  }
  const [version, ivPart, ctPart] = parts as [string, string, string];
  if (version !== TEXT_ENVELOPE_VERSION) {
    throw new Error(`Unsupported text envelope version: "${version}"`);
  }
  const iv = base64urlDecode(ivPart);
  if (iv.byteLength !== AES_GCM_IV_BYTES) {
    throw new Error(`Invalid envelope IV length: ${iv.byteLength}`);
  }
  const ciphertextAndTag = base64urlDecode(ctPart);
  if (ciphertextAndTag.byteLength < AES_GCM_TAG_BYTES) {
    throw new Error('Invalid envelope ciphertext length');
  }
  return { version: TEXT_ENVELOPE_VERSION, iv, ciphertextAndTag };
}

export function encodeBlobEnvelope(
  iv: Uint8Array,
  ciphertextAndTag: Uint8Array,
): Uint8Array {
  if (iv.byteLength !== AES_GCM_IV_BYTES) {
    throw new Error(`Expected ${AES_GCM_IV_BYTES}-byte IV, got ${iv.byteLength}`);
  }
  if (ciphertextAndTag.byteLength < AES_GCM_TAG_BYTES) {
    throw new Error('Ciphertext must include 16-byte authentication tag');
  }
  const out = new Uint8Array(1 + AES_GCM_IV_BYTES + ciphertextAndTag.byteLength);
  out[0] = BLOB_ENVELOPE_VERSION;
  out.set(iv, 1);
  out.set(ciphertextAndTag, 1 + AES_GCM_IV_BYTES);
  return out;
}

export function decodeBlobEnvelope(bytes: Uint8Array): {
  version: typeof BLOB_ENVELOPE_VERSION;
  iv: Uint8Array;
  ciphertextAndTag: Uint8Array;
} {
  const minLength = 1 + AES_GCM_IV_BYTES + AES_GCM_TAG_BYTES;
  if (bytes.byteLength < minLength) {
    throw new Error(
      `Invalid blob envelope: expected at least ${minLength} bytes, got ${bytes.byteLength}`,
    );
  }
  if (bytes[0] !== BLOB_ENVELOPE_VERSION) {
    throw new Error(`Unsupported blob envelope version: 0x${bytes[0]!.toString(16)}`);
  }
  return {
    version: BLOB_ENVELOPE_VERSION,
    iv: bytes.subarray(1, 1 + AES_GCM_IV_BYTES),
    ciphertextAndTag: bytes.subarray(1 + AES_GCM_IV_BYTES),
  };
}

/* -------------------------------------------------------------------------- */
/* High-Level Protocol Helpers                                                */
/* -------------------------------------------------------------------------- */

export async function generateVaultKey(
  crypto: Pick<CryptoAdapter, 'randomBytes'>,
): Promise<string> {
  const bytes = await crypto.randomBytes(VAULT_KEY_BYTES);
  return base64urlEncode(bytes);
}

export function formatUuidV4(random16: Uint8Array): string {
  if (random16.byteLength < 16) {
    throw new Error('Expected at least 16 random bytes for UUIDv4');
  }
  const bytes = new Uint8Array(16);
  bytes.set(random16.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const h = hexEncode(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export async function generateClipId(
  crypto: Pick<CryptoAdapter, 'randomBytes'>,
): Promise<string> {
  const bytes = await crypto.randomBytes(16);
  return formatUuidV4(bytes);
}

export async function encryptClipPayload(
  crypto: Pick<CryptoAdapter, 'encryptText'>,
  encKeyB64: string,
  vaultId: string,
  clipId: string,
  payload: DecryptedClipPayload,
): Promise<string> {
  return crypto.encryptText(
    encKeyB64,
    JSON.stringify(payload),
    clipAad(vaultId, clipId),
  );
}

export async function decryptClipPayload(
  crypto: Pick<CryptoAdapter, 'decryptText'>,
  encKeyB64: string,
  vaultId: string,
  clipId: string,
  envelope: string,
): Promise<DecryptedClipPayload> {
  const plaintext = await crypto.decryptText(
    encKeyB64,
    envelope,
    clipAad(vaultId, clipId),
  );
  const parsed = JSON.parse(plaintext) as Partial<DecryptedClipPayload>;
  if (parsed.v !== 1 || (parsed.kind !== 'text' && parsed.kind !== 'image')) {
    throw new Error('Invalid decrypted clip payload structure');
  }
  return parsed as DecryptedClipPayload;
}

export interface WrappedPairingBundle {
  parts: PairingCodeParts;
  saltB64: string;
  verifierHashHex: string;
  wrappedPayload: string;
}

export async function wrapPairingPayload(
  crypto: CryptoAdapter,
  options: {
    vaultKeyB64: string;
    serverUrl?: string;
    cfAccessClientId?: string;
    cfAccessClientSecret?: string;
    parts?: PairingCodeParts;
    iterations?: number;
  },
): Promise<WrappedPairingBundle> {
  assertVaultKeyBytes(options.vaultKeyB64);
  const parts =
    options.parts ??
    generatePairingParts(await crypto.randomBytes(PAIRING_CODE_LENGTH));
  const saltBytes = await crypto.randomBytes(PAIRING_SALT_BYTES);
  const saltB64 = base64urlEncode(saltBytes);
  const derived = await crypto.pbkdf2PairingDerive(
    parts.pin,
    saltB64,
    options.iterations ?? PBKDF2_ITERATIONS,
  );
  const ci = options.cfAccessClientId?.trim();
  const cs = options.cfAccessClientSecret?.trim();
  const content: WrappedPairingContent = {
    v: 1,
    vaultKeyB64: options.vaultKeyB64,
    ...(options.serverUrl ? { serverUrl: normalizeServerUrl(options.serverUrl) } : {}),
    ...(ci && cs ? { cfAccessClientId: ci, cfAccessClientSecret: cs } : {}),
  };
  const wrappedPayload = await crypto.encryptText(
    derived.wrapKeyB64,
    JSON.stringify(content),
    pairAad(parts.slotId),
  );

  return {
    parts,
    saltB64,
    verifierHashHex: derived.verifierHashHex,
    wrappedPayload,
  };
}

export async function unwrapPairingPayload(
  crypto: Pick<CryptoAdapter, 'decryptText'>,
  wrappedPayload: string,
  slotId: string,
  wrapKeyB64: string,
): Promise<WrappedPairingContent> {
  const json = await crypto.decryptText(
    wrapKeyB64,
    wrappedPayload,
    pairAad(slotId),
  );
  const parsed = JSON.parse(json) as Partial<WrappedPairingContent>;
  if (parsed.v !== 1 || typeof parsed.vaultKeyB64 !== 'string') {
    throw new Error('Invalid wrapped pairing payload');
  }
  assertVaultKeyBytes(parsed.vaultKeyB64);
  const ci =
    typeof parsed.cfAccessClientId === 'string'
      ? parsed.cfAccessClientId.trim()
      : undefined;
  const cs =
    typeof parsed.cfAccessClientSecret === 'string'
      ? parsed.cfAccessClientSecret.trim()
      : undefined;
  return {
    v: 1,
    vaultKeyB64: parsed.vaultKeyB64,
    ...(parsed.serverUrl ? { serverUrl: normalizeServerUrl(parsed.serverUrl) } : {}),
    ...(ci && cs ? { cfAccessClientId: ci, cfAccessClientSecret: cs } : {}),
  };
}
