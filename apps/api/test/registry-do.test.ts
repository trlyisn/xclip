import { describe, expect, it } from 'vitest';
import { createApp } from '../src/index.js';
import { createTestEnv } from './helpers/mock-cf.js';

const VAULT_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const VAULT_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const VAULT_C = 'cccccccccccccccccccccccccccccccc';
const AUTH_A = 'auth-secret-vault-a-0123456789abcdef';
const AUTH_B = 'auth-secret-vault-b-0123456789abcdef';
const AUTH_C = 'auth-secret-vault-c-0123456789abcdef';

async function registerDevice(
  app: ReturnType<typeof createApp>,
  env: ReturnType<typeof createTestEnv>['env'],
  vaultId: string,
  authSecret: string,
  extra?: { name?: string; bootstrapSecret?: string },
) {
  return app.request(
    `/api/v1/vault/${vaultId}/devices/register`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authSecret,
        name: extra?.name ?? 'Windows Chrome',
        platform: 'web',
        ...(extra?.bootstrapSecret ? { bootstrapSecret: extra.bootstrapSecret } : {}),
      }),
    },
    env,
  );
}

describe('RegistryDurableObject — Single-Tenant Guard & 5 GB R2 Budget', () => {
  it('locks ownership to the first registered vault when SINGLE_TENANT=true', async () => {
    const { env } = createTestEnv({ SINGLE_TENANT: 'true' });
    const app = createApp();

    const first = await registerDevice(app, env, VAULT_A, AUTH_A);
    expect(first.status).toBe(201);

    // Same owner vault can register additional devices
    const secondDeviceSameVault = await registerDevice(app, env, VAULT_A, AUTH_A, {
      name: 'iPhone 17 Pro',
    });
    expect(secondDeviceSameVault.status).toBe(201);

    // Foreign vault is strictly rejected with 403 SINGLE_TENANT_LOCKED
    const foreign = await registerDevice(app, env, VAULT_B, AUTH_B);
    expect(foreign.status).toBe(403);
    const body = (await foreign.json()) as { error: string };
    expect(body.error).toBe('SINGLE_TENANT_LOCKED');
  });

  it('enforces BOOTSTRAP_SECRET on initial claim (403 BOOTSTRAP_SECRET_REQUIRED) and owner rotation', async () => {
    const { env } = createTestEnv({
      SINGLE_TENANT: 'true',
      BOOTSTRAP_SECRET: 'super-secret-bootstrap-token-42',
    });
    const app = createApp();

    // Unauthenticated initial claim fails closed when BOOTSTRAP_SECRET is set
    const missingInitial = await registerDevice(app, env, VAULT_A, AUTH_A);
    expect(missingInitial.status).toBe(403);
    expect((await missingInitial.json()) as { error: string }).toMatchObject({
      error: 'BOOTSTRAP_SECRET_REQUIRED',
    });

    // Wrong bootstrap secret on initial claim also rejected
    const wrongInitial = await registerDevice(app, env, VAULT_A, AUTH_A, {
      bootstrapSecret: 'wrong-initial-secret',
    });
    expect(wrongInitial.status).toBe(403);
    expect((await wrongInitial.json()) as { error: string }).toMatchObject({
      error: 'BOOTSTRAP_SECRET_REQUIRED',
    });

    // Valid bootstrap secret succeeds on initial claim
    expect(
      (
        await registerDevice(app, env, VAULT_A, AUTH_A, {
          bootstrapSecret: 'super-secret-bootstrap-token-42',
        })
      ).status,
    ).toBe(201);

    // Existing owner vault can still pair additional devices without resending BOOTSTRAP_SECRET
    expect(
      (
        await registerDevice(app, env, VAULT_A, AUTH_A, {
          name: 'iPhone',
        })
      ).status,
    ).toBe(201);

    // Foreign vault with wrong bootstrap secret still rejected
    const wrong = await registerDevice(app, env, VAULT_B, AUTH_B, {
      bootstrapSecret: 'wrong-secret',
    });
    expect(wrong.status).toBe(403);
    expect((await wrong.json()) as { error: string }).toMatchObject({
      error: 'SINGLE_TENANT_LOCKED',
    });

    // Exact bootstrap secret rotates owner cleanly
    const rotated = await registerDevice(app, env, VAULT_B, AUTH_B, {
      bootstrapSecret: 'super-secret-bootstrap-token-42',
    });
    expect(rotated.status).toBe(201);

    // Previous vault is now locked out from registering new devices
    const oldVault = await registerDevice(app, env, VAULT_A, AUTH_A);
    expect(oldVault.status).toBe(403);
  });

  it('allows multiple vaults when SINGLE_TENANT=false', async () => {
    const { env } = createTestEnv({ SINGLE_TENANT: 'false' });
    const app = createApp();

    expect((await registerDevice(app, env, VAULT_A, AUTH_A)).status).toBe(201);
    expect((await registerDevice(app, env, VAULT_B, AUTH_B)).status).toBe(201);
  });

  it('transfers single-tenant lock via authenticated POST /rotate-owner', async () => {
    const { env } = createTestEnv({ SINGLE_TENANT: 'true' });
    const app = createApp();

    const regRes = await registerDevice(app, env, VAULT_A, AUTH_A);
    const { deviceToken } = (await regRes.json()) as { deviceToken: string };

    // Unauthenticated rotate-owner fails
    const unauth = await app.request(
      `/api/v1/vault/${VAULT_A}/rotate-owner`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newVaultId: VAULT_C }),
      },
      env,
    );
    expect(unauth.status).toBe(401);

    // Authenticated owner rotates lock to VAULT_C
    const rotate = await app.request(
      `/api/v1/vault/${VAULT_A}/rotate-owner`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({ newVaultId: VAULT_C }),
      },
      env,
    );
    expect(rotate.status).toBe(200);
    expect(await rotate.json()).toEqual({ ok: true, ownerVaultId: VAULT_C });

    // VAULT_C can now register, while VAULT_B remains locked out
    expect((await registerDevice(app, env, VAULT_C, AUTH_C)).status).toBe(201);
    expect((await registerDevice(app, env, VAULT_B, AUTH_B)).status).toBe(403);
  });

  it('enforces global R2 storage cap (507), keeps /health minimal, and reports usage via authenticated /storage', async () => {
    const { env } = createTestEnv({
      MAX_GLOBAL_R2_BYTES: '100',
      MAX_BLOB_BYTES: '100',
    });
    const app = createApp();

    const regRes = await registerDevice(app, env, VAULT_A, AUTH_A);
    const { deviceToken } = (await regRes.json()) as { deviceToken: string };

    const clipRes = await app.request(
      `/api/v1/vault/${VAULT_A}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'img_cap_1',
          kind: 'image',
          encPayload: 'v1.iv.meta',
          hasBlob: true,
        }),
      },
      env,
    );
    expect(clipRes.status).toBe(201);

    // 60-byte encrypted blob fits under 100-byte global cap
    const bytes60 = new Uint8Array(60).fill(7);
    const put1 = await app.request(
      `/api/v1/vault/${VAULT_A}/blobs/img_cap_1/thumb`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': '60',
        },
        body: bytes60,
      },
      env,
    );
    expect(put1.status).toBe(200);

    // Public /api/v1/health exposes ONLY { ok, version } — zero storage/tenant telemetry leak!
    const health1 = await app.request('/api/v1/health', { method: 'GET' }, env);
    expect(health1.status).toBe(200);
    const healthJson = (await health1.json()) as Record<string, unknown>;
    expect(healthJson).toEqual({ ok: true, version: '1.0.0' });
    expect(healthJson.storage).toBeUndefined();
    expect(healthJson.singleTenant).toBeUndefined();

    // Unauthenticated /storage is rejected with 401
    const unauthStorage = await app.request(
      `/api/v1/vault/${VAULT_A}/storage`,
      { method: 'GET' },
      env,
    );
    expect(unauthStorage.status).toBe(401);

    // Authenticated /storage reflects 60 / 100 bytes used
    const storage1 = await app.request(
      `/api/v1/vault/${VAULT_A}/storage`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${deviceToken}` },
      },
      env,
    );
    expect(storage1.status).toBe(200);
    expect(await storage1.json()).toEqual({
      usedBytes: 60,
      maxBytes: 100,
      singleTenant: true,
    });

    // Next 50-byte upload pushes total to 110 > 100 -> strictly rejected with 507!
    const bytes50 = new Uint8Array(50).fill(9);
    const put2 = await app.request(
      `/api/v1/vault/${VAULT_A}/blobs/img_cap_1/full`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': '50',
        },
        body: bytes50,
      },
      env,
    );
    expect(put2.status).toBe(507);
    const errBody = (await put2.json()) as { error: string };
    expect(errBody.error).toBe('STORAGE_QUOTA_EXCEEDED');

    // Deleting the clip frees the 60 bytes back to 0
    const del = await app.request(
      `/api/v1/vault/${VAULT_A}/clips/img_cap_1`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${deviceToken}` },
      },
      env,
    );
    expect(del.status).toBe(200);

    const storage2 = await app.request(
      `/api/v1/vault/${VAULT_A}/storage`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${deviceToken}` },
      },
      env,
    );
    expect(await storage2.json()).toEqual({
      usedBytes: 0,
      maxBytes: 100,
      singleTenant: true,
    });
  });
});
