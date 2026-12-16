import { afterEach, describe, expect, it, vi } from 'vitest';
import { base64urlEncode, sha256Hex } from '../src/auth.js';
import { createApp } from '../src/index.js';
import { createTestEnv } from './helpers/mock-cf.js';

const VAULT_ID = '11112222333344445555666677778888';
const AUTH_SECRET = 'pairing-vault-auth-secret-1234567890';

async function setupAuthedVault() {
  const harness = createTestEnv();
  const app = createApp();
  const res = await app.request(
    `/api/v1/vault/${VAULT_ID}/devices/register`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authSecret: AUTH_SECRET,
        name: 'Desktop',
        platform: 'web',
      }),
    },
    harness.env,
  );
  const { deviceToken } = (await res.json()) as { deviceToken: string };
  return { ...harness, app, deviceToken };
}

async function makeVerifier(seed: number) {
  const bytes = new Uint8Array(32).fill(seed);
  const claimVerifierB64 = base64urlEncode(bytes);
  const verifierHashHex = await sha256Hex(bytes);
  return { claimVerifierB64, verifierHashHex };
}

describe('PairingDurableObject — 10-Char Pairing, 3-Attempt Burn & 120s Expiry', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('requires vault authentication on create, normalizes Crockford slotId, and allows single-use claim', async () => {
    const { app, env, deviceToken } = await setupAuthedVault();
    const { claimVerifierB64, verifierHashHex } = await makeVerifier(0x42);
    const saltB64 = base64urlEncode(new Uint8Array(16).fill(0xaa));

    // Unauthenticated create rejected
    const unauth = await app.request(
      `/api/v1/vault/${VAULT_ID}/pair`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slotId: '7K9M',
          saltB64,
          verifierHashHex,
          wrappedPayload: 'v1.iv.wrapped-vault-key',
        }),
      },
      env,
    );
    expect(unauth.status).toBe(401);

    // Authenticated create with Crockford ambiguous chars ('o' -> '0', 'l' -> '1')
    const created = await app.request(
      `/api/v1/vault/${VAULT_ID}/pair`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          slotId: 'o1l9',
          saltB64,
          verifierHashHex,
          wrappedPayload: 'v1.iv.wrapped-vault-key',
        }),
      },
      env,
    );
    expect(created.status).toBe(201);
    const createdData = (await created.json()) as { slotId: string; expiresAt: number };
    expect(createdData.slotId).toBe('0119');

    // Salt endpoint is unauthenticated and NEVER leaks wrappedPayload or verifierHashHex
    const saltRes = await app.request('/api/v1/pair/O1I9/salt', { method: 'GET' }, env);
    expect(saltRes.status).toBe(200);
    const saltData = (await saltRes.json()) as Record<string, unknown>;
    expect(saltData).toEqual({
      slotId: '0119',
      saltB64,
      expiresAt: createdData.expiresAt,
    });
    expect(saltData.wrappedPayload).toBeUndefined();
    expect(saltData.verifierHashHex).toBeUndefined();

    // Correct claim succeeds once
    const claim1 = await app.request(
      '/api/v1/pair/0119/claim',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claimVerifierB64 }),
      },
      env,
    );
    expect(claim1.status).toBe(200);
    expect(await claim1.json()).toEqual({ wrappedPayload: 'v1.iv.wrapped-vault-key' });

    // Second claim immediately fails (slot deleted on claim!)
    const claim2 = await app.request(
      '/api/v1/pair/0119/claim',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claimVerifierB64 }),
      },
      env,
    );
    expect(claim2.status).toBe(404);
  });

  it('burns slot permanently after 3 failed claim attempts', async () => {
    const { app, env, deviceToken } = await setupAuthedVault();
    const good = await makeVerifier(0x11);
    const bad = await makeVerifier(0x99);
    const saltB64 = base64urlEncode(new Uint8Array(16).fill(0xbb));

    const created = await app.request(
      `/api/v1/vault/${VAULT_ID}/pair`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          slotId: 'ABCD',
          saltB64,
          verifierHashHex: good.verifierHashHex,
          wrappedPayload: 'v1.iv.secret',
        }),
      },
      env,
    );
    expect(created.status).toBe(201);

    // Attempt 1 -> 403, attemptsLeft: 2
    const a1 = await app.request(
      '/api/v1/pair/ABCD/claim',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claimVerifierB64: bad.claimVerifierB64 }),
      },
      env,
    );
    expect(a1.status).toBe(403);
    expect(await a1.json()).toMatchObject({ error: 'INVALID_CODE', attemptsLeft: 2 });

    // Attempt 2 -> 403, attemptsLeft: 1
    const a2 = await app.request(
      '/api/v1/pair/ABCD/claim',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claimVerifierB64: bad.claimVerifierB64 }),
      },
      env,
    );
    expect(a2.status).toBe(403);
    expect(await a2.json()).toMatchObject({ error: 'INVALID_CODE', attemptsLeft: 1 });

    // Attempt 3 -> 410 PAIRING_BURNED
    const a3 = await app.request(
      '/api/v1/pair/ABCD/claim',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claimVerifierB64: bad.claimVerifierB64 }),
      },
      env,
    );
    expect(a3.status).toBe(410);
    expect(await a3.json()).toMatchObject({ error: 'PAIRING_BURNED' });

    // Even the RIGHT verifier now gets 404 because row was deleted!
    const a4 = await app.request(
      '/api/v1/pair/ABCD/claim',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claimVerifierB64: good.claimVerifierB64 }),
      },
      env,
    );
    expect(a4.status).toBe(404);
  });

  it('schedules 120s alarm and wipes expired slot in alarm()', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T10:00:00.000Z'));

    const { app, env, pairingNs, deviceToken } = await setupAuthedVault();
    const good = await makeVerifier(0x55);
    const saltB64 = base64urlEncode(new Uint8Array(16).fill(0xcc));

    const created = await app.request(
      `/api/v1/vault/${VAULT_ID}/pair`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          slotId: 'WXYZ',
          saltB64,
          verifierHashHex: good.verifierHashHex,
          wrappedPayload: 'v1.iv.ephemeral',
        }),
      },
      env,
    );
    expect(created.status).toBe(201);

    const entry = pairingNs.getEntry('WXYZ');
    expect(entry.state.alarmAt).toBe(Date.now() + 120_000);

    // Advance 121 seconds and run alarm()
    vi.advanceTimersByTime(121_000);
    await entry.instance.alarm();

    const saltRes = await app.request('/api/v1/pair/WXYZ/salt', { method: 'GET' }, env);
    expect(saltRes.status).toBe(404);
  });
});
