import { describe, expect, it } from 'vitest';
import {
  blobAad,
  canonicalizeForDedup,
  decryptClipPayload,
  encryptClipPayload,
  generateClipId,
  generateVaultKey,
  unwrapPairingPayload,
  webCryptoAdapter,
  wrapPairingPayload,
  XclipApiClient,
  type FetchLike,
} from '@xclip/shared';
import { createApp } from '../src/index.js';
import { createTestEnv } from './helpers/mock-cf.js';

function createInProcessFetch(
  app: ReturnType<typeof createApp>,
  env: ReturnType<typeof createTestEnv>['env'],
): FetchLike {
  return async (input, init) => {
    const url = new URL(input);
    const headers = new Headers(init?.headers ?? {});
    if (init?.body instanceof ArrayBuffer && !headers.has('Content-Length')) {
      headers.set('Content-Length', String(init.body.byteLength));
    }
    const res = await app.request(
      `${url.pathname}${url.search}`,
      {
        method: init?.method ?? 'GET',
        headers,
        body: init?.body,
      },
      env,
    );
    return {
      ok: res.ok,
      status: res.status,
      text: () => res.text(),
      arrayBuffer: () => res.arrayBuffer(),
    };
  };
}

describe('End-to-End @xclip/shared XclipApiClient + WebCrypto <-> @xclip/api', () => {
  it('completes full encrypted vault lifecycle: register, E2EE clips, AAD-safe dedup, burn-after-paste, 10-char pairing, and encrypted blob round-trip', async () => {
    const { env } = createTestEnv();
    const app = createApp();
    const fetchImpl = createInProcessFetch(app, env);

    // 1. Desktop creates new vault key & registers
    const vaultKeyB64 = await generateVaultKey(webCryptoAdapter);
    const keys = await webCryptoAdapter.deriveVaultKeys(vaultKeyB64);

    const desktopApi = new XclipApiClient({
      serverUrl: 'https://xclip.lol',
      fetchImpl,
    });
    const regDesktop = await desktopApi.registerDevice(keys.vaultId, {
      authSecret: keys.authSecret,
      name: 'Windows · Chrome',
      platform: 'web',
    });
    desktopApi.setCredentials({
      vaultId: keys.vaultId,
      deviceToken: regDesktop.deviceToken,
    });

    // 2. Desktop encrypts & uploads a text clip, then uploads a duplicate -> AAD-safe dedup preserves decryptability!
    const clipId1 = await generateClipId(webCryptoAdapter);
    const enc1 = await encryptClipPayload(
      webCryptoAdapter,
      keys.encKeyB64,
      keys.vaultId,
      clipId1,
      { v: 1, kind: 'text', text: 'Hello xclip.lol!' },
    );
    const dedupHmac = await webCryptoAdapter.hmacDedup(
      keys.dedupKeyB64,
      canonicalizeForDedup('  Hello xclip.lol!\r\n'),
    );

    const created1 = await desktopApi.createClip({
      id: clipId1,
      kind: 'text',
      encPayload: enc1,
      dedupHmac,
    });
    expect(created1.deduplicated).toBe(false);

    const clipId2 = await generateClipId(webCryptoAdapter);
    const enc2 = await encryptClipPayload(
      webCryptoAdapter,
      keys.encKeyB64,
      keys.vaultId,
      clipId2,
      { v: 1, kind: 'text', text: 'Hello xclip.lol!' },
    );
    const dupRes = await desktopApi.createClip({
      id: clipId2,
      kind: 'text',
      encPayload: enc2,
      dedupHmac,
    });
    expect(dupRes.deduplicated).toBe(true);
    expect(dupRes.clip.id).toBe(clipId1);

    // Decrypting the deduplicated clip MUST succeed with clipId1's AAD!
    const decryptedDedup = await decryptClipPayload(
      webCryptoAdapter,
      keys.encKeyB64,
      keys.vaultId,
      dupRes.clip.id,
      dupRes.clip.encPayload!,
    );
    expect(decryptedDedup.text).toBe('Hello xclip.lol!');

    // 3. Desktop creates a 10-char pairing code; iPhone claims, unwraps, and registers!
    const bundle = await wrapPairingPayload(webCryptoAdapter, {
      vaultKeyB64,
      serverUrl: 'https://xclip.lol',
      iterations: 1000, // fast iterations for unit test speed
    });
    await desktopApi.createPairing({
      slotId: bundle.parts.slotId,
      saltB64: bundle.saltB64,
      verifierHashHex: bundle.verifierHashHex,
      wrappedPayload: bundle.wrappedPayload,
    });

    const iphoneApi = new XclipApiClient({
      serverUrl: 'https://xclip.lol',
      fetchImpl,
    });
    const saltRes = await iphoneApi.getPairingSalt(bundle.parts.slotId);
    const derivedPair = await webCryptoAdapter.pbkdf2PairingDerive(
      bundle.parts.pin,
      saltRes.saltB64,
      1000,
    );
    const claimed = await iphoneApi.claimPairing(bundle.parts.slotId, {
      claimVerifierB64: derivedPair.claimVerifierB64,
    });
    const unwrapped = await unwrapPairingPayload(
      webCryptoAdapter,
      claimed.wrappedPayload,
      bundle.parts.slotId,
      derivedPair.wrapKeyB64,
    );
    expect(unwrapped.vaultKeyB64).toBe(vaultKeyB64);

    const iphoneKeys = await webCryptoAdapter.deriveVaultKeys(unwrapped.vaultKeyB64);
    const regIphone = await iphoneApi.registerDevice(iphoneKeys.vaultId, {
      authSecret: iphoneKeys.authSecret,
      name: 'iPhone',
      platform: 'ios',
    });
    iphoneApi.setCredentials({
      vaultId: iphoneKeys.vaultId,
      deviceToken: regIphone.deviceToken,
    });

    // 4. Desktop creates sealed burn-after-paste secret; iPhone sees sealed stub and consumes once!
    const burnId = await generateClipId(webCryptoAdapter);
    const encBurn = await encryptClipPayload(
      webCryptoAdapter,
      keys.encKeyB64,
      keys.vaultId,
      burnId,
      { v: 1, kind: 'text', text: 'otp-secret-482910' },
    );
    await desktopApi.createClip({
      id: burnId,
      kind: 'text',
      encPayload: encBurn,
      burnAfterCopy: true,
    });

    const listedByIphone = await iphoneApi.listClips();
    const sealedStub = listedByIphone.clips.find((c) => c.id === burnId);
    expect(sealedStub).toBeDefined();
    expect(sealedStub?.encPayload).toBeNull();
    expect(sealedStub?.sealed).toBe(true);

    const consumed = await iphoneApi.consumeClip(burnId);
    const decryptedBurn = await decryptClipPayload(
      webCryptoAdapter,
      iphoneKeys.encKeyB64,
      iphoneKeys.vaultId,
      burnId,
      consumed.encPayload,
    );
    expect(decryptedBurn.text).toBe('otp-secret-482910');
    await expect(iphoneApi.consumeClip(burnId)).rejects.toMatchObject({ status: 410 });

    // 5. Encrypted image blob upload & download + decrypt across devices
    const imgClipId = await generateClipId(webCryptoAdapter);
    const encImgMeta = await encryptClipPayload(
      webCryptoAdapter,
      keys.encKeyB64,
      keys.vaultId,
      imgClipId,
      {
        v: 1,
        kind: 'image',
        image: { mimeType: 'image/jpeg', width: 1200, height: 800, byteSize: 128 },
      },
    );
    await desktopApi.createClip({
      id: imgClipId,
      kind: 'image',
      encPayload: encImgMeta,
      hasBlob: true,
    });

    const rawImageBytes = new Uint8Array(128).map((_, idx) => (idx * 17) & 0xff);
    const encBlob = await webCryptoAdapter.encryptBytes(
      keys.encKeyB64,
      rawImageBytes,
      blobAad(keys.vaultId, imgClipId, 'full'),
    );
    const up = await desktopApi.uploadBlob(imgClipId, 'full', encBlob);
    expect(up.blobReady).toBe(true);
    expect(up.size).toBe(encBlob.byteLength);

    const down = await iphoneApi.downloadBlob(imgClipId, 'full');
    const decImageBytes = await webCryptoAdapter.decryptBytes(
      iphoneKeys.encKeyB64,
      down,
      blobAad(iphoneKeys.vaultId, imgClipId, 'full'),
    );
    expect(decImageBytes).toEqual(rawImageBytes);

    // 6. Verify minimal public /health + authenticated /storage via real XclipApiClient
    const health = await desktopApi.health();
    expect(health).toEqual({ ok: true, version: '1.0.0' });
    const storage = await desktopApi.getStorageStatus();
    expect(storage).toEqual({
      usedBytes: encBlob.byteLength,
      maxBytes: 5_368_709_120,
      singleTenant: true,
    });
  });
});
