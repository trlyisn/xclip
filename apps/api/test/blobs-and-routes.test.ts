import { describe, expect, it } from 'vitest';
import { batchDeleteR2Objects } from '../src/r2.js';
import { createApp } from '../src/index.js';
import { createTestEnv, MockR2Bucket } from './helpers/mock-cf.js';

const VAULT_ID = 'fedcbafedcbafedcbafedcbafedcba99';
const AUTH_SECRET = 'blobs-routes-auth-secret-0123456789ab';

async function setupVault(overrides?: Parameters<typeof createTestEnv>[0]) {
  const harness = createTestEnv(overrides);
  const app = createApp();
  const reg = await app.request(
    `/api/v1/vault/${VAULT_ID}/devices/register`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authSecret: AUTH_SECRET,
        name: 'Edge Windows',
        platform: 'web',
      }),
    },
    harness.env,
  );
  const { deviceToken } = (await reg.json()) as { deviceToken: string };
  return { ...harness, app, deviceToken };
}

describe('Zero-Buffer Blob Streaming, CORS & SPA Routing', () => {
  it('validates Content-Length (>29 and <=MAX_BLOB_BYTES) and streams full/thumb blobs cleanly', async () => {
    const { app, env, blobs, deviceToken } = await setupVault({ MAX_BLOB_BYTES: '1024' });

    const createClip = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'img_1',
          kind: 'image',
          encPayload: 'v1.iv.encmeta',
          hasBlob: true,
        }),
      },
      env,
    );
    expect(createClip.status).toBe(201);

    // 1. Missing Content-Length -> 411
    const missingLen = await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/img_1/full`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${deviceToken}` },
        body: new Uint8Array(40),
      },
      env,
    );
    expect(missingLen.status).toBe(411);

    // 2. Content-Length <= 29 (<= 1B ver + 12B IV + 16B tag) -> 400
    const tooSmall = await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/img_1/full`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': '29',
        },
        body: new Uint8Array(29),
      },
      env,
    );
    expect(tooSmall.status).toBe(400);

    // 3. Content-Length > MAX_BLOB_BYTES -> 413
    const tooBig = await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/img_1/full`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': '1025',
        },
        body: new Uint8Array(1025),
      },
      env,
    );
    expect(tooBig.status).toBe(413);

    // 4. Stream underflow (body 40B vs declared Content-Length 80B) -> 400 + quota released cleanly!
    const mismatch = await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/img_1/full`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': '80',
        },
        body: new Uint8Array(40),
      },
      env,
    );
    expect(mismatch.status).toBe(400);
    const storageAfterErr = (await (
      await app.request(
        `/api/v1/vault/${VAULT_ID}/storage`,
        { method: 'GET', headers: { Authorization: `Bearer ${deviceToken}` } },
        env,
      )
    ).json()) as { usedBytes: number };
    expect(storageAfterErr.usedBytes).toBe(0);

    // 5. Valid encrypted full + thumb upload & download round-trip
    const fullBytes = new Uint8Array(256);
    fullBytes[0] = 0x01;
    for (let i = 1; i < fullBytes.length; i++) fullBytes[i] = i & 0xff;

    const thumbBytes = new Uint8Array(64);
    thumbBytes[0] = 0x01;
    thumbBytes.fill(0x5a, 1);

    const putFull = await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/img_1/full`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': String(fullBytes.byteLength),
        },
        body: fullBytes,
      },
      env,
    );
    expect(putFull.status).toBe(200);
    expect(await putFull.json()).toEqual({
      ok: true,
      clipId: 'img_1',
      variant: 'full',
      size: 256,
      blobReady: true,
    });

    const putThumb = await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/img_1/thumb`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': String(thumbBytes.byteLength),
        },
        body: thumbBytes,
      },
      env,
    );
    expect(putThumb.status).toBe(200);

    // Verify GET streams exact bytes + immutable private cache header
    const getFull = await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/img_1/full`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${deviceToken}` },
      },
      env,
    );
    expect(getFull.status).toBe(200);
    expect(getFull.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(getFull.headers.get('Content-Type')).toBe('application/octet-stream');
    const received = new Uint8Array(await getFull.arrayBuffer());
    expect(received).toEqual(fullBytes);

    // Overwriting thumb releases previous 64B and accounts new 80B (total = 256 + 80 = 336B)
    const putThumb2 = await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/img_1/thumb`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': '80',
        },
        body: new Uint8Array(80).fill(0x22),
      },
      env,
    );
    expect(putThumb2.status).toBe(200);
    expect(blobs.objects.size).toBe(2);

    const storageAfterOverwrite = (await (
      await app.request(
        `/api/v1/vault/${VAULT_ID}/storage`,
        { method: 'GET', headers: { Authorization: `Bearer ${deviceToken}` } },
        env,
      )
    ).json()) as { usedBytes: number };
    expect(storageAfterOverwrite.usedBytes).toBe(336);
  });

  it('batches R2 deletions in chunks of 500 keys (1 subrequest per 500 keys)', async () => {
    const bucket = new MockR2Bucket();
    const keys: string[] = [];
    for (let i = 0; i < 520; i++) {
      const k = `v1/vault/clip_${i}/full`;
      keys.push(k);
      await bucket.put(k, new Uint8Array(32));
    }

    await batchDeleteR2Objects(bucket as unknown as R2Bucket, keys);

    expect(bucket.objects.size).toBe(0);
    expect(bucket.deleteCalls).toHaveLength(2);
    expect((bucket.deleteCalls[0] as string[]).length).toBe(500);
    expect((bucket.deleteCalls[1] as string[]).length).toBe(20);
  });

  it('enforces strict default CORS (allows xclip.lol/localhost, rejects arbitrary origins) and delegates non-API paths to ASSETS SPA', async () => {
    const { app, env, assetRequests } = await setupVault();

    // CORS preflight for local Vite dev server includes CF Access headers
    const preflight = await app.request(
      '/api/v1/health',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5173',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers':
            'Authorization, Content-Type, CF-Access-Client-Id, CF-Access-Client-Secret',
        },
      },
      env,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    const allowHeaders = preflight.headers.get('Access-Control-Allow-Headers') ?? '';
    expect(allowHeaders).toContain('CF-Access-Client-Id');
    expect(allowHeaders).toContain('CF-Access-Client-Secret');
    expect(allowHeaders).toContain('Cf-Access-Jwt-Assertion');

    // Production origin https://xclip.lol is explicitly allowed
    const prodCors = await app.request(
      '/api/v1/health',
      {
        method: 'GET',
        headers: { Origin: 'https://xclip.lol' },
      },
      env,
    );
    expect(prodCors.status).toBe(200);
    expect(prodCors.headers.get('Access-Control-Allow-Origin')).toBe('https://xclip.lol');

    // Arbitrary third-party origin is NOT reflected
    const evilCors = await app.request(
      '/api/v1/health',
      {
        method: 'GET',
        headers: { Origin: 'https://evil-attacker.example' },
      },
      env,
    );
    expect(evilCors.status).toBe(200);
    expect(evilCors.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // Native / non-CORS request (no Origin header) does NOT receive wildcard *
    const noOrigin = await app.request('/api/v1/health', { method: 'GET' }, env);
    expect(noOrigin.status).toBe(200);
    expect(noOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // Unknown /api/* returns JSON 404 (never HTML SPA fallback)
    const missingApi = await app.request('/api/v1/does-not-exist', { method: 'GET' }, env);
    expect(missingApi.status).toBe(404);
    expect(missingApi.headers.get('Content-Type')).toContain('application/json');

    // Non-API path delegates to Workers Static Assets (SPA)
    const spa = await app.request('/vault/settings', { method: 'GET' }, env);
    expect(spa.status).toBe(200);
    expect(await spa.text()).toContain('xclip SPA');
    expect(assetRequests).toEqual(['/vault/settings']);
  });
});
