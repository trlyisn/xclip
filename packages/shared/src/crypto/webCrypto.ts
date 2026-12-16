import type {
  CryptoAdapter,
  DerivedVaultKeys,
  PairingDerivedKeys,
} from '../types';
import {
  AES_GCM_IV_BYTES,
  DOMAIN_AUTH,
  DOMAIN_DEDUP,
  DOMAIN_ENC,
  PBKDF2_DERIVED_BYTES,
  PBKDF2_ITERATIONS,
  assertVaultKeyBytes,
  base64urlDecode,
  base64urlEncode,
  decodeBlobEnvelope,
  decodeTextEnvelope,
  encodeBlobEnvelope,
  encodeTextEnvelope,
  formatVaultIdFromDigest,
  hexEncode,
  utf8Decode,
  utf8Encode,
  vaultIdInput,
} from './protocol';

/**
 * Minimal structural WebCrypto types so `@xclip/shared` type-checks cleanly
 * across DOM (Vite), Cloudflare Workers, Node 24, and React Native (no DOM lib).
 */
type SubtleKeyUsage = 'encrypt' | 'decrypt' | 'sign' | 'deriveBits';

interface SubtleCryptoKeyLike {
  readonly type: string;
}

interface SubtleCryptoLike {
  digest(algorithm: string, data: ArrayBuffer): Promise<ArrayBuffer>;
  importKey(
    format: 'raw',
    keyData: ArrayBuffer,
    algorithm: string | { name: string; length?: number; hash?: string },
    extractable: boolean,
    keyUsages: SubtleKeyUsage[],
  ): Promise<SubtleCryptoKeyLike>;
  deriveBits(
    algorithm:
      | { name: 'HKDF'; hash: string; salt: ArrayBuffer; info: ArrayBuffer }
      | { name: 'PBKDF2'; hash: string; salt: ArrayBuffer; iterations: number },
    baseKey: SubtleCryptoKeyLike,
    length: number,
  ): Promise<ArrayBuffer>;
  encrypt(
    algorithm: {
      name: 'AES-GCM';
      iv: ArrayBuffer;
      additionalData: ArrayBuffer;
      tagLength: number;
    },
    key: SubtleCryptoKeyLike,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer>;
  decrypt(
    algorithm: {
      name: 'AES-GCM';
      iv: ArrayBuffer;
      additionalData: ArrayBuffer;
      tagLength: number;
    },
    key: SubtleCryptoKeyLike,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer>;
  sign(
    algorithm: string,
    key: SubtleCryptoKeyLike,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer>;
}

interface WebCryptoLike {
  readonly subtle?: SubtleCryptoLike;
  getRandomValues<T extends ArrayBufferView>(array: T): T;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getGlobalCrypto(): WebCryptoLike | undefined {
  return (globalThis as { crypto?: WebCryptoLike }).crypto;
}

function getWebCrypto(): WebCryptoLike & { readonly subtle: SubtleCryptoLike } {
  const c = getGlobalCrypto();
  if (!c || !c.subtle || typeof c.getRandomValues !== 'function') {
    throw new Error('WebCrypto API (globalThis.crypto.subtle) is not available');
  }
  return c as WebCryptoLike & { readonly subtle: SubtleCryptoLike };
}

export function isWebCryptoAvailable(): boolean {
  const c = getGlobalCrypto();
  return Boolean(c && c.subtle && typeof c.getRandomValues === 'function');
}

async function hkdfExpand32(
  subtle: SubtleCryptoLike,
  ikmKey: SubtleCryptoKeyLike,
  info: string,
): Promise<Uint8Array> {
  const bits = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new ArrayBuffer(0),
      info: toArrayBuffer(utf8Encode(info)),
    },
    ikmKey,
    256,
  );
  return new Uint8Array(bits);
}

async function importAesKey(
  subtle: SubtleCryptoLike,
  encKeyB64: string,
  usage: 'encrypt' | 'decrypt',
): Promise<SubtleCryptoKeyLike> {
  const keyBytes = base64urlDecode(encKeyB64);
  if (keyBytes.byteLength !== 32) {
    throw new Error(`Expected 32-byte AES-256 key, got ${keyBytes.byteLength}`);
  }
  return subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

export function createWebCryptoAdapter(): CryptoAdapter {
  return {
    name: 'webcrypto',

    async randomBytes(length: number): Promise<Uint8Array> {
      const cryptoApi = getWebCrypto();
      const out = new Uint8Array(length);
      for (let offset = 0; offset < length; offset += 65_536) {
        const chunk = out.subarray(offset, Math.min(offset + 65_536, length));
        cryptoApi.getRandomValues(chunk);
      }
      return out;
    },

    async sha256(data: Uint8Array): Promise<Uint8Array> {
      const { subtle } = getWebCrypto();
      const digest = await subtle.digest('SHA-256', toArrayBuffer(data));
      return new Uint8Array(digest);
    },

    async deriveVaultKeys(vaultKeyB64: string): Promise<DerivedVaultKeys> {
      const { subtle } = getWebCrypto();
      const vaultKeyBytes = assertVaultKeyBytes(vaultKeyB64);

      const idDigest = await subtle.digest(
        'SHA-256',
        toArrayBuffer(vaultIdInput(vaultKeyBytes)),
      );
      const vaultId = formatVaultIdFromDigest(new Uint8Array(idDigest));

      const ikmKey = await subtle.importKey(
        'raw',
        toArrayBuffer(vaultKeyBytes),
        'HKDF',
        false,
        ['deriveBits'],
      );

      const [authBytes, encBytes, dedupBytes] = await Promise.all([
        hkdfExpand32(subtle, ikmKey, DOMAIN_AUTH),
        hkdfExpand32(subtle, ikmKey, DOMAIN_ENC),
        hkdfExpand32(subtle, ikmKey, DOMAIN_DEDUP),
      ]);

      return {
        vaultId,
        authSecret: base64urlEncode(authBytes),
        encKeyB64: base64urlEncode(encBytes),
        dedupKeyB64: base64urlEncode(dedupBytes),
      };
    },

    async encryptText(
      encKeyB64: string,
      plaintext: string,
      aad: string,
    ): Promise<string> {
      const cryptoApi = getWebCrypto();
      const key = await importAesKey(cryptoApi.subtle, encKeyB64, 'encrypt');
      const iv = new Uint8Array(AES_GCM_IV_BYTES);
      cryptoApi.getRandomValues(iv);

      const ciphertext = await cryptoApi.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(utf8Encode(aad)),
          tagLength: 128,
        },
        key,
        toArrayBuffer(utf8Encode(plaintext)),
      );

      return encodeTextEnvelope(iv, new Uint8Array(ciphertext));
    },

    async decryptText(
      encKeyB64: string,
      envelope: string,
      aad: string,
    ): Promise<string> {
      const { subtle } = getWebCrypto();
      const key = await importAesKey(subtle, encKeyB64, 'decrypt');
      const { iv, ciphertextAndTag } = decodeTextEnvelope(envelope);

      const plaintext = await subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(utf8Encode(aad)),
          tagLength: 128,
        },
        key,
        toArrayBuffer(ciphertextAndTag),
      );

      return utf8Decode(new Uint8Array(plaintext));
    },

    async encryptBytes(
      encKeyB64: string,
      plaintext: Uint8Array,
      aad: string,
    ): Promise<Uint8Array> {
      const cryptoApi = getWebCrypto();
      const key = await importAesKey(cryptoApi.subtle, encKeyB64, 'encrypt');
      const iv = new Uint8Array(AES_GCM_IV_BYTES);
      cryptoApi.getRandomValues(iv);

      const ciphertext = await cryptoApi.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(utf8Encode(aad)),
          tagLength: 128,
        },
        key,
        toArrayBuffer(plaintext),
      );

      return encodeBlobEnvelope(iv, new Uint8Array(ciphertext));
    },

    async decryptBytes(
      encKeyB64: string,
      envelope: Uint8Array,
      aad: string,
    ): Promise<Uint8Array> {
      const { subtle } = getWebCrypto();
      const key = await importAesKey(subtle, encKeyB64, 'decrypt');
      const { iv, ciphertextAndTag } = decodeBlobEnvelope(envelope);

      const plaintext = await subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(utf8Encode(aad)),
          tagLength: 128,
        },
        key,
        toArrayBuffer(ciphertextAndTag),
      );

      return new Uint8Array(plaintext);
    },

    async hmacDedup(
      dedupKeyB64: string,
      canonicalText: string,
    ): Promise<string> {
      const { subtle } = getWebCrypto();
      const keyBytes = base64urlDecode(dedupKeyB64);
      const hmacKey = await subtle.importKey(
        'raw',
        toArrayBuffer(keyBytes),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const sig = await subtle.sign(
        'HMAC',
        hmacKey,
        toArrayBuffer(utf8Encode(canonicalText)),
      );
      return base64urlEncode(new Uint8Array(sig));
    },

    async pbkdf2PairingDerive(
      pin: string,
      saltB64: string,
      iterations: number = PBKDF2_ITERATIONS,
    ): Promise<PairingDerivedKeys> {
      const { subtle } = getWebCrypto();
      const salt = base64urlDecode(saltB64);
      if (salt.byteLength < 8) {
        throw new Error('Pairing salt must be at least 8 bytes');
      }
      if (!Number.isInteger(iterations) || iterations < 1) {
        throw new Error('PBKDF2 iterations must be a positive integer');
      }

      const baseKey = await subtle.importKey(
        'raw',
        toArrayBuffer(utf8Encode(pin)),
        'PBKDF2',
        false,
        ['deriveBits'],
      );

      const derivedBits = await subtle.deriveBits(
        {
          name: 'PBKDF2',
          hash: 'SHA-256',
          salt: toArrayBuffer(salt),
          iterations,
        },
        baseKey,
        PBKDF2_DERIVED_BYTES * 8,
      );

      const derived = new Uint8Array(derivedBits);
      const claimVerifier = derived.subarray(0, 32);
      const wrapKey = derived.subarray(32, 64);
      const verifierHash = new Uint8Array(
        await subtle.digest('SHA-256', toArrayBuffer(claimVerifier)),
      );

      return {
        claimVerifierB64: base64urlEncode(claimVerifier),
        verifierHashHex: hexEncode(verifierHash),
        wrapKeyB64: base64urlEncode(wrapKey),
      };
    },
  };
}

export const webCryptoAdapter: CryptoAdapter = createWebCryptoAdapter();
