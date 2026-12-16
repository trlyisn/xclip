import * as ExpoCrypto from 'expo-crypto';
import { File } from 'expo-file-system';
import {
  PBKDF2_ITERATIONS,
  base64urlDecode,
  createNobleCryptoAdapter,
  type CryptoAdapter,
  type DerivedVaultKeys,
  type PairingDerivedKeys,
} from '@xclip/shared';
import { NativeCrypto, isNativeAvailable } from '../../modules/clip-native/src';

/**
 * Hermes-safe pure-JS fallback adapter using NativeCrypto CSPRNG when available
 * and expo-crypto's getRandomBytesAsync otherwise (avoids relying on
 * globalThis.crypto.getRandomValues which Hermes does not polyfill).
 */
const hermesSafeNobleAdapter = createNobleCryptoAdapter({
  randomBytes: async (length: number): Promise<Uint8Array> => {
    if (isNativeAvailable()) {
      const b64 = await NativeCrypto.randomBytesB64(length);
      return base64urlDecode(b64);
    }
    return ExpoCrypto.getRandomBytesAsync(length);
  },
});

/**
 * CryptoAdapter for iOS mobile:
 * Uses zero-pod Swift CryptoKit/CommonCrypto (NativeCrypto) on iOS devices,
 * falling back seamlessly to a Hermes-safe @xclip/shared noble adapter in Jest/non-native.
 */
export const mobileCryptoAdapter: CryptoAdapter = {
  get name() {
    return isNativeAvailable() ? 'ios-cryptokit' : hermesSafeNobleAdapter.name;
  },

  async randomBytes(length: number): Promise<Uint8Array> {
    if (isNativeAvailable()) {
      const b64 = await NativeCrypto.randomBytesB64(length);
      return base64urlDecode(b64);
    }
    return ExpoCrypto.getRandomBytesAsync(length);
  },

  async sha256(data: Uint8Array): Promise<Uint8Array> {
    return hermesSafeNobleAdapter.sha256(data);
  },

  async deriveVaultKeys(vaultKeyB64: string): Promise<DerivedVaultKeys> {
    if (isNativeAvailable()) {
      return NativeCrypto.deriveVaultKeys(vaultKeyB64);
    }
    return hermesSafeNobleAdapter.deriveVaultKeys(vaultKeyB64);
  },

  async encryptText(
    encKeyB64: string,
    plaintext: string,
    aad: string
  ): Promise<string> {
    if (isNativeAvailable()) {
      return NativeCrypto.encryptText(encKeyB64, plaintext, aad);
    }
    return hermesSafeNobleAdapter.encryptText(encKeyB64, plaintext, aad);
  },

  async decryptText(
    encKeyB64: string,
    envelope: string,
    aad: string
  ): Promise<string> {
    if (isNativeAvailable()) {
      return NativeCrypto.decryptText(encKeyB64, envelope, aad);
    }
    return hermesSafeNobleAdapter.decryptText(encKeyB64, envelope, aad);
  },

  async encryptBytes(
    encKeyB64: string,
    plaintext: Uint8Array,
    aad: string
  ): Promise<Uint8Array> {
    return hermesSafeNobleAdapter.encryptBytes(encKeyB64, plaintext, aad);
  },

  async decryptBytes(
    encKeyB64: string,
    envelope: Uint8Array,
    aad: string
  ): Promise<Uint8Array> {
    return hermesSafeNobleAdapter.decryptBytes(encKeyB64, envelope, aad);
  },

  async hmacDedup(dedupKeyB64: string, canonicalText: string): Promise<string> {
    if (isNativeAvailable()) {
      return NativeCrypto.hmacDedup(dedupKeyB64, canonicalText);
    }
    return hermesSafeNobleAdapter.hmacDedup(dedupKeyB64, canonicalText);
  },

  async pbkdf2PairingDerive(
    pin: string,
    saltB64: string,
    iterations: number = PBKDF2_ITERATIONS
  ): Promise<PairingDerivedKeys> {
    if (isNativeAvailable()) {
      return NativeCrypto.pbkdf2PairingDerive(pin, saltB64, iterations);
    }
    return hermesSafeNobleAdapter.pbkdf2PairingDerive(pin, saltB64, iterations);
  },
};

export async function encryptLocalFile(
  encKeyB64: string,
  inputUri: string,
  outputUri: string,
  aad: string
): Promise<{ byteSize: number }> {
  if (isNativeAvailable()) {
    return NativeCrypto.encryptFile(encKeyB64, inputUri, outputUri, aad);
  }
  const srcFile = new File(inputUri);
  const plainBytes = await srcFile.bytes();
  const encrypted = await hermesSafeNobleAdapter.encryptBytes(
    encKeyB64,
    plainBytes,
    aad
  );
  const dstFile = new File(outputUri);
  await dstFile.write(encrypted);
  return { byteSize: encrypted.byteLength };
}

export async function decryptLocalFile(
  encKeyB64: string,
  inputUri: string,
  outputUri: string,
  aad: string
): Promise<{ byteSize: number }> {
  if (isNativeAvailable()) {
    return NativeCrypto.decryptFile(encKeyB64, inputUri, outputUri, aad);
  }
  const srcFile = new File(inputUri);
  const encBytes = await srcFile.bytes();
  const decrypted = await hermesSafeNobleAdapter.decryptBytes(
    encKeyB64,
    encBytes,
    aad
  );
  const dstFile = new File(outputUri);
  await dstFile.write(decrypted);
  return { byteSize: decrypted.byteLength };
}
