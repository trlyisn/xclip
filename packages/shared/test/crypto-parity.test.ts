import { describe, expect, it } from 'vitest';

import {
  base64urlEncode,
  blobAad,
  canonicalizeForDedup,
  clipAad,
  createNobleCryptoAdapter,
  decryptClipPayload,
  encryptClipPayload,
  hexEncode,
  nobleCryptoAdapter,
  unwrapPairingPayload,
  webCryptoAdapter,
  wrapPairingPayload,
  type DecryptedClipPayload,
} from '../src/index';

/**
 * Fixed cross-platform reference vector (`00 01 02 ... 1f`) so Swift
 * `NativeCrypto.swift`, WebCrypto, and `@noble/*` stay 100% byte-identical.
 */
const VECTOR_VAULT_KEY_BYTES = Uint8Array.from({ length: 32 }, (_, i) => i);
const VECTOR_VAULT_KEY_B64 = base64urlEncode(VECTOR_VAULT_KEY_BYTES);
const VECTOR_SALT_B64 = base64urlEncode(
  Uint8Array.from({ length: 16 }, (_, i) => 0x10 + i),
);
const VECTOR_PIN = '7K9P2M';

describe('WebCrypto <-> @noble/* byte-for-byte parity', () => {
  it('derives identical vaultId, authSecret, encKeyB64, and dedupKeyB64 from fixed vector', async () => {
    const webKeys = await webCryptoAdapter.deriveVaultKeys(VECTOR_VAULT_KEY_B64);
    const nobleKeys = await nobleCryptoAdapter.deriveVaultKeys(VECTOR_VAULT_KEY_B64);

    expect(webKeys).toEqual(nobleKeys);
    expect(webKeys.vaultId).toMatch(/^[0-9a-f]{32}$/);
    expect(webKeys.authSecret).not.toBe(webKeys.encKeyB64);
    expect(webKeys.encKeyB64).not.toBe(webKeys.dedupKeyB64);
    expect(webKeys.authSecret).not.toBe(webKeys.dedupKeyB64);
  });

  it('produces identical SHA-256 digests and HMAC dedup tags', async () => {
    const keys = await webCryptoAdapter.deriveVaultKeys(VECTOR_VAULT_KEY_B64);
    const sample = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(hexEncode(await webCryptoAdapter.sha256(sample))).toBe(
      hexEncode(await nobleCryptoAdapter.sha256(sample)),
    );

    const crlf = canonicalizeForDedup('  hello\r\nworld  ');
    const lf = canonicalizeForDedup('hello\nworld');
    expect(crlf).toBe(lf);

    const hWeb = await webCryptoAdapter.hmacDedup(keys.dedupKeyB64, crlf);
    const hNoble = await nobleCryptoAdapter.hmacDedup(keys.dedupKeyB64, lf);
    expect(hWeb).toBe(hNoble);
  });

  it('cross-encrypts and cross-decrypts text envelopes between WebCrypto and Noble', async () => {
    const keys = await webCryptoAdapter.deriveVaultKeys(VECTOR_VAULT_KEY_B64);
    const aad = clipAad(keys.vaultId, 'clip-001');
    const plaintext = 'Hello xclip.lol! 🔐 日本語\nLine 2';

    const envFromWeb = await webCryptoAdapter.encryptText(
      keys.encKeyB64,
      plaintext,
      aad,
    );
    expect(
      await nobleCryptoAdapter.decryptText(keys.encKeyB64, envFromWeb, aad),
    ).toBe(plaintext);

    const envFromNoble = await nobleCryptoAdapter.encryptText(
      keys.encKeyB64,
      plaintext,
      aad,
    );
    expect(
      await webCryptoAdapter.decryptText(keys.encKeyB64, envFromNoble, aad),
    ).toBe(plaintext);
  });

  it('cross-encrypts and cross-decrypts binary blob envelopes (including empty payloads)', async () => {
    const keys = await webCryptoAdapter.deriveVaultKeys(VECTOR_VAULT_KEY_B64);
    const aad = blobAad(keys.vaultId, 'clip-img-1', 'full');

    for (const size of [0, 1, 17, 4096]) {
      const raw = Uint8Array.from({ length: size }, (_, i) => (i * 73) & 0xff);

      const webBlob = await webCryptoAdapter.encryptBytes(keys.encKeyB64, raw, aad);
      expect(webBlob[0]).toBe(0x01);
      expect(webBlob.byteLength).toBe(1 + 12 + size + 16);
      expect(
        await nobleCryptoAdapter.decryptBytes(keys.encKeyB64, webBlob, aad),
      ).toEqual(raw);

      const nobleBlob = await nobleCryptoAdapter.encryptBytes(
        keys.encKeyB64,
        raw,
        aad,
      );
      expect(
        await webCryptoAdapter.decryptBytes(keys.encKeyB64, nobleBlob, aad),
      ).toEqual(raw);
    }
  });

  it('rejects tampered AAD or ciphertext on both adapters', async () => {
    const keys = await webCryptoAdapter.deriveVaultKeys(VECTOR_VAULT_KEY_B64);
    const aad = clipAad(keys.vaultId, 'clip-secure');
    const wrongAad = clipAad(keys.vaultId, 'clip-other');

    const textEnv = await webCryptoAdapter.encryptText(keys.encKeyB64, 'secret', aad);
    await expect(
      webCryptoAdapter.decryptText(keys.encKeyB64, textEnv, wrongAad),
    ).rejects.toThrow();
    await expect(
      nobleCryptoAdapter.decryptText(keys.encKeyB64, textEnv, wrongAad),
    ).rejects.toThrow();

    const blobEnv = await nobleCryptoAdapter.encryptBytes(
      keys.encKeyB64,
      new Uint8Array([9, 8, 7, 6]),
      blobAad(keys.vaultId, 'clip-secure', 'thumb'),
    );
    const tampered = new Uint8Array(blobEnv);
    const lastIdx = tampered.length - 1;
    tampered[lastIdx] = (tampered[lastIdx] ?? 0) ^ 0x01;

    await expect(
      webCryptoAdapter.decryptBytes(
        keys.encKeyB64,
        tampered,
        blobAad(keys.vaultId, 'clip-secure', 'thumb'),
      ),
    ).rejects.toThrow();
    await expect(
      nobleCryptoAdapter.decryptBytes(
        keys.encKeyB64,
        blobEnv,
        blobAad(keys.vaultId, 'clip-secure', 'full'),
      ),
    ).rejects.toThrow();
  });

  it('derives identical PBKDF2-SHA256 pairing keys (fast vector and 300k default)', async () => {
    const fastWeb = await webCryptoAdapter.pbkdf2PairingDerive(
      VECTOR_PIN,
      VECTOR_SALT_B64,
      10_000,
    );
    const fastNoble = await nobleCryptoAdapter.pbkdf2PairingDerive(
      VECTOR_PIN,
      VECTOR_SALT_B64,
      10_000,
    );
    expect(fastWeb).toEqual(fastNoble);
    expect(fastWeb.verifierHashHex).toMatch(/^[0-9a-f]{64}$/);
    expect(fastWeb.claimVerifierB64).not.toBe(fastWeb.wrapKeyB64);

    // Full production 300,000-iteration parity check
    const prodWeb = await webCryptoAdapter.pbkdf2PairingDerive(
      VECTOR_PIN,
      VECTOR_SALT_B64,
    );
    const prodNoble = await nobleCryptoAdapter.pbkdf2PairingDerive(
      VECTOR_PIN,
      VECTOR_SALT_B64,
    );
    expect(prodWeb).toEqual(prodNoble);
  }, 15_000);

  it('wraps pairing payload with WebCrypto and unwraps with Noble (and rejects wrong PIN/slot)', async () => {
    const bundle = await wrapPairingPayload(webCryptoAdapter, {
      vaultKeyB64: VECTOR_VAULT_KEY_B64,
      serverUrl: 'https://xclip.lol',
      cfAccessClientId: 'token-id.access',
      cfAccessClientSecret: 'token-secret-xyz',
      iterations: 10_000,
    });

    const derivedOnClaimer = await nobleCryptoAdapter.pbkdf2PairingDerive(
      bundle.parts.pin,
      bundle.saltB64,
      10_000,
    );
    expect(derivedOnClaimer.verifierHashHex).toBe(bundle.verifierHashHex);

    const unwrapped = await unwrapPairingPayload(
      nobleCryptoAdapter,
      bundle.wrappedPayload,
      bundle.parts.slotId,
      derivedOnClaimer.wrapKeyB64,
    );
    expect(unwrapped).toEqual({
      v: 1,
      vaultKeyB64: VECTOR_VAULT_KEY_B64,
      serverUrl: 'https://xclip.lol',
      cfAccessClientId: 'token-id.access',
      cfAccessClientSecret: 'token-secret-xyz',
    });

    // Wrong slotId breaks AAD authentication
    await expect(
      unwrapPairingPayload(
        nobleCryptoAdapter,
        bundle.wrappedPayload,
        'ZZZZ',
        derivedOnClaimer.wrapKeyB64,
      ),
    ).rejects.toThrow();

    // Wrong PIN derives different wrapKey and fails decryption
    const wrongPin = await nobleCryptoAdapter.pbkdf2PairingDerive(
      '999999',
      bundle.saltB64,
      10_000,
    );
    expect(wrongPin.verifierHashHex).not.toBe(bundle.verifierHashHex);
    await expect(
      unwrapPairingPayload(
        webCryptoAdapter,
        bundle.wrappedPayload,
        bundle.parts.slotId,
        wrongPin.wrapKeyB64,
      ),
    ).rejects.toThrow();
  });

  it('round-trips structured clip payloads across adapters', async () => {
    const keys = await webCryptoAdapter.deriveVaultKeys(VECTOR_VAULT_KEY_B64);
    const payload: DecryptedClipPayload = {
      v: 1,
      kind: 'text',
      text: 'Your code is 482910',
      title: 'GitHub 2FA',
      tags: ['auth'],
      smartType: 'otp',
      smartMeta: { otpCode: '482910' },
    };

    const deterministicNoble = createNobleCryptoAdapter({
      randomBytes: (n) => new Uint8Array(n).fill(0x55),
    });

    const envelope = await encryptClipPayload(
      deterministicNoble,
      keys.encKeyB64,
      keys.vaultId,
      'clip-99',
      payload,
    );
    const decrypted = await decryptClipPayload(
      webCryptoAdapter,
      keys.encKeyB64,
      keys.vaultId,
      'clip-99',
      envelope,
    );
    expect(decrypted).toEqual(payload);
  });
});
