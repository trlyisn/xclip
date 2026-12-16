import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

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

export interface NobleAdapterOptions {
  randomBytes?: (length: number) => Promise<Uint8Array> | Uint8Array;
}

function defaultRandomBytes(length: number): Uint8Array {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error(
      'No CSPRNG available: globalThis.crypto.getRandomValues is missing and no custom randomBytes provider was supplied',
    );
  }
  const out = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 65_536) {
    const chunk = out.subarray(offset, Math.min(offset + 65_536, length));
    c.getRandomValues(chunk);
  }
  return out;
}

function assertAesKeyBytes(encKeyB64: string): Uint8Array {
  const keyBytes = base64urlDecode(encKeyB64);
  if (keyBytes.byteLength !== 32) {
    throw new Error(`Expected 32-byte AES-256 key, got ${keyBytes.byteLength}`);
  }
  return keyBytes;
}

export function createNobleCryptoAdapter(
  options: NobleAdapterOptions = {},
): CryptoAdapter {
  const getRandom = async (length: number): Promise<Uint8Array> => {
    if (options.randomBytes) {
      return await options.randomBytes(length);
    }
    return defaultRandomBytes(length);
  };

  return {
    name: 'noble-fallback',

    async randomBytes(length: number): Promise<Uint8Array> {
      return getRandom(length);
    },

    async sha256(data: Uint8Array): Promise<Uint8Array> {
      return sha256(data);
    },

    async deriveVaultKeys(vaultKeyB64: string): Promise<DerivedVaultKeys> {
      const vaultKeyBytes = assertVaultKeyBytes(vaultKeyB64);
      const idDigest = sha256(vaultIdInput(vaultKeyBytes));
      const vaultId = formatVaultIdFromDigest(idDigest);

      const emptySalt = new Uint8Array(0);
      const authBytes = hkdf(
        sha256,
        vaultKeyBytes,
        emptySalt,
        utf8Encode(DOMAIN_AUTH),
        32,
      );
      const encBytes = hkdf(
        sha256,
        vaultKeyBytes,
        emptySalt,
        utf8Encode(DOMAIN_ENC),
        32,
      );
      const dedupBytes = hkdf(
        sha256,
        vaultKeyBytes,
        emptySalt,
        utf8Encode(DOMAIN_DEDUP),
        32,
      );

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
      const key = assertAesKeyBytes(encKeyB64);
      const iv = await getRandom(AES_GCM_IV_BYTES);
      const cipher = gcm(key, iv, utf8Encode(aad));
      const ciphertextAndTag = cipher.encrypt(utf8Encode(plaintext));
      return encodeTextEnvelope(iv, ciphertextAndTag);
    },

    async decryptText(
      encKeyB64: string,
      envelope: string,
      aad: string,
    ): Promise<string> {
      const key = assertAesKeyBytes(encKeyB64);
      const { iv, ciphertextAndTag } = decodeTextEnvelope(envelope);
      const cipher = gcm(key, iv, utf8Encode(aad));
      const plaintext = cipher.decrypt(ciphertextAndTag);
      return utf8Decode(plaintext);
    },

    async encryptBytes(
      encKeyB64: string,
      plaintext: Uint8Array,
      aad: string,
    ): Promise<Uint8Array> {
      const key = assertAesKeyBytes(encKeyB64);
      const iv = await getRandom(AES_GCM_IV_BYTES);
      const cipher = gcm(key, iv, utf8Encode(aad));
      const ciphertextAndTag = cipher.encrypt(plaintext);
      return encodeBlobEnvelope(iv, ciphertextAndTag);
    },

    async decryptBytes(
      encKeyB64: string,
      envelope: Uint8Array,
      aad: string,
    ): Promise<Uint8Array> {
      const key = assertAesKeyBytes(encKeyB64);
      const { iv, ciphertextAndTag } = decodeBlobEnvelope(envelope);
      const cipher = gcm(key, iv, utf8Encode(aad));
      return cipher.decrypt(ciphertextAndTag);
    },

    async hmacDedup(
      dedupKeyB64: string,
      canonicalText: string,
    ): Promise<string> {
      const keyBytes = base64urlDecode(dedupKeyB64);
      const sig = hmac(sha256, keyBytes, utf8Encode(canonicalText));
      return base64urlEncode(sig);
    },

    async pbkdf2PairingDerive(
      pin: string,
      saltB64: string,
      iterations: number = PBKDF2_ITERATIONS,
    ): Promise<PairingDerivedKeys> {
      const salt = base64urlDecode(saltB64);
      if (salt.byteLength < 8) {
        throw new Error('Pairing salt must be at least 8 bytes');
      }
      if (!Number.isInteger(iterations) || iterations < 1) {
        throw new Error('PBKDF2 iterations must be a positive integer');
      }

      const derived = await pbkdf2Async(sha256, utf8Encode(pin), salt, {
        c: iterations,
        dkLen: PBKDF2_DERIVED_BYTES,
      });

      const claimVerifier = derived.subarray(0, 32);
      const wrapKey = derived.subarray(32, 64);
      const verifierHash = sha256(claimVerifier);

      return {
        claimVerifierB64: base64urlEncode(claimVerifier),
        verifierHashHex: hexEncode(verifierHash),
        wrapKeyB64: base64urlEncode(wrapKey),
      };
    },
  };
}

export const nobleCryptoAdapter: CryptoAdapter = createNobleCryptoAdapter();
