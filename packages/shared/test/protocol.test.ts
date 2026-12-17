import { describe, expect, it } from 'vitest';

import {
  BRAND,
  DOMAIN_AUTH,
  DOMAIN_DEDUP,
  DOMAIN_ENC,
  DOMAIN_PAIR_AAD_PREFIX,
  DOMAIN_VAULT_ID,
  QR_PAIR_PREFIX,
  base64urlDecode,
  base64urlEncode,
  blobAad,
  clipAad,
  crockfordDecode,
  crockfordEncode,
  decodeBlobEnvelope,
  decodeQrPairing,
  decodeTextEnvelope,
  encodeBlobEnvelope,
  encodeQrPairing,
  encodeTextEnvelope,
  formatRecoveryKey,
  generatePairingParts,
  hexDecode,
  hexEncode,
  pairAad,
  parsePairingCode,
  parseRecoveryKey,
} from '../src/index';

describe('protocol constants & brand separation', () => {
  it('exposes immutable cv:* domain separators independent of brand.config.json', () => {
    expect(DOMAIN_VAULT_ID).toBe('cv:id:v1:');
    expect(DOMAIN_AUTH).toBe('cv:auth:v1');
    expect(DOMAIN_ENC).toBe('cv:enc:v1');
    expect(DOMAIN_DEDUP).toBe('cv:dedup:v1');
    expect(DOMAIN_PAIR_AAD_PREFIX).toBe('cv:pair:v1:');
    expect(QR_PAIR_PREFIX).toBe('cvpair://v1');
    expect(DOMAIN_VAULT_ID).not.toContain(BRAND.slug);
    expect(BRAND.displayName).toBe('xclip');
    expect(BRAND.domain).toBe('xclip.lol');
    expect(BRAND.bundleId).toBe('lol.xclip.app');
    expect(BRAND.workerName).toBe('xclip-lol');
    expect(BRAND.r2BucketName).toBe('xclip-blobs');
  });
});

describe('base64url & hex codecs', () => {
  it('round-trips arbitrary byte lengths via base64url', () => {
    for (const len of [0, 1, 2, 3, 4, 15, 16, 32, 64, 257]) {
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = (i * 37 + 11) & 0xff;
      }
      const encoded = base64urlEncode(bytes);
      expect(encoded).not.toMatch(/[+/=]/);
      expect(base64urlDecode(encoded)).toEqual(bytes);
    }
  });

  it('rejects malformed base64url inputs', () => {
    expect(() => base64urlDecode('a')).toThrow();
    expect(() => base64urlDecode('abc$')).toThrow();
  });

  it('round-trips hex bytes and rejects invalid hex', () => {
    const sample = new Uint8Array([0x00, 0x0f, 0xab, 0xff]);
    expect(hexEncode(sample)).toBe('000fabff');
    expect(hexDecode('000FABff')).toEqual(sample);
    expect(() => hexDecode('abc')).toThrow();
    expect(() => hexDecode('zzzz')).toThrow();
  });
});

describe('Crockford Base32 & recovery keys', () => {
  it('round-trips 32-byte vaultKey through grouped Crockford recovery key', () => {
    const key = new Uint8Array(32);
    for (let i = 0; i < 32; i++) key[i] = (i * 13 + 7) & 0xff;
    const keyB64 = base64urlEncode(key);

    const formatted = formatRecoveryKey(keyB64);
    expect(formatted).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){12}$/);
    expect(parseRecoveryKey(formatted)).toBe(keyB64);

    // Lowercase, missing hyphens, and visually ambiguous O/I/L normalization
    const mangled = formatted
      .toLowerCase()
      .replace(/-/g, ' ')
      .replace(/0/g, 'o')
      .replace(/1/g, 'l');
    expect(parseRecoveryKey(mangled)).toBe(keyB64);
  });

  it('normalizes O->0, I->1, L->1 and rejects U in Crockford Base32', () => {
    const bytes = new Uint8Array([0x01, 0x00, 0x11, 0x22, 0x33]);
    const enc = crockfordEncode(bytes);
    const ambiguous = enc.replace(/0/g, 'O').replace(/1/g, 'I');
    expect(crockfordDecode(ambiguous, 5)).toEqual(bytes);
    expect(() => crockfordDecode('UUUUUUUU')).toThrow();
  });
});

describe('QR pairing URI & 10-char pairing code', () => {
  const sampleKeyB64 = base64urlEncode(new Uint8Array(32).fill(0x42));

  it('encodes and decodes cvpair://v1 QR URI cleanly (with and without CF Access credentials)', () => {
    const uri = encodeQrPairing({
      serverUrl: 'https://xclip.lol/',
      vaultKeyB64: sampleKeyB64,
    });
    expect(uri.startsWith('cvpair://v1?u=')).toBe(true);
    expect(uri).not.toContain('&ci=');
    expect(decodeQrPairing(uri)).toEqual({
      serverUrl: 'https://xclip.lol',
      vaultKeyB64: sampleKeyB64,
    });

    const uriWithAccess = encodeQrPairing({
      serverUrl: 'https://xclip.lol/',
      vaultKeyB64: sampleKeyB64,
      cfAccessClientId: 'id-123.access',
      cfAccessClientSecret: 'sec-456+abc/def=',
    });
    expect(uriWithAccess).toContain('&ci=');
    expect(uriWithAccess).toContain('&cs=');
    expect(decodeQrPairing(uriWithAccess)).toEqual({
      serverUrl: 'https://xclip.lol',
      vaultKeyB64: sampleKeyB64,
      cfAccessClientId: 'id-123.access',
      cfAccessClientSecret: 'sec-456+abc/def=',
    });
  });

  it('rejects invalid QR pairing URIs', () => {
    expect(() => decodeQrPairing('https://xclip.lol')).toThrow();
    expect(() =>
      decodeQrPairing(`cvpair://v1?u=javascript:alert(1)&k=${sampleKeyB64}`),
    ).toThrow();
    expect(() =>
      decodeQrPairing('cvpair://v1?u=https://xclip.lol&k=short'),
    ).toThrow();
  });

  it('generates and parses 10-char XXXX-XXX-XXX pairing codes with normalization', () => {
    const rnd = new Uint8Array([0, 1, 2, 3, 10, 11, 12, 13, 30, 31]);
    const parts = generatePairingParts(rnd);
    expect(parts.slotId).toBe('0123');
    expect(parts.pin).toBe('ABCDYZ');
    expect(parts.formatted).toBe('0123-ABC-DYZ');

    expect(parsePairingCode('o123-abc-dyz')).toEqual(parts);
    expect(parsePairingCode('O L 2 3 A B C D Y Z')).toEqual({
      slotId: '0123',
      pin: 'ABCDYZ',
      formatted: '0123-ABC-DYZ',
    });
    expect(() => parsePairingCode('1234-567')).toThrow();
    expect(() => parsePairingCode('UUUU-123-456')).toThrow();
  });
});

describe('AAD helpers & envelopes', () => {
  it('constructs canonical AAD strings', () => {
    expect(clipAad('v123', 'c456')).toBe('clip:v123:c456');
    expect(blobAad('v123', 'c456', 'thumb')).toBe('blob:v123:c456:thumb');
    expect(pairAad('o1ab')).toBe('cv:pair:v1:01AB');
  });

  it('round-trips text and binary blob envelopes', () => {
    const iv = new Uint8Array(12).fill(0xaa);
    const ct = new Uint8Array(24).fill(0xbb);

    const textEnv = encodeTextEnvelope(iv, ct);
    expect(textEnv.startsWith('v1.')).toBe(true);
    expect(decodeTextEnvelope(textEnv)).toEqual({
      version: 'v1',
      iv,
      ciphertextAndTag: ct,
    });

    const blobEnv = encodeBlobEnvelope(iv, ct);
    expect(blobEnv[0]).toBe(0x01);
    expect(blobEnv.byteLength).toBe(1 + 12 + 24);
    expect(decodeBlobEnvelope(blobEnv)).toEqual({
      version: 1,
      iv,
      ciphertextAndTag: ct,
    });

    expect(() => decodeTextEnvelope('v2.abc.def')).toThrow();
    expect(() => decodeBlobEnvelope(new Uint8Array([0x02, ...iv, ...ct]))).toThrow();
  });
});
