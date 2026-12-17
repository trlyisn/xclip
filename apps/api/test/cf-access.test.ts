import { beforeEach, describe, expect, it, vi } from 'vitest';
import { base64urlEncode } from '../src/auth.js';
import {
  clearCfAccessJwksCache,
  verifyCfAccessJwt,
  type CfAccessJwk,
  type JwksFetcher,
} from '../src/cf-access.js';
import { createApp } from '../src/index.js';
import { createTestEnv } from './helpers/mock-cf.js';

const TEAM_DOMAIN = 'myteam.cloudflareaccess.com';
const ISSUER = `https://${TEAM_DOMAIN}`;
const AUD_TAG = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const VAULT_ID = 'abcdef0123456789abcdef0123456789';
const AUTH_SECRET = 'cf-access-vault-auth-secret-0123456789';

const textEncoder = new TextEncoder();

interface TestRsaKey {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: CfAccessJwk;
}

async function generateTestRsaKey(kid: string): Promise<TestRsaKey> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;

  const exported = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  return {
    kid,
    privateKey: pair.privateKey,
    publicJwk: {
      kid,
      kty: exported.kty,
      alg: 'RS256',
      use: 'sig',
      n: exported.n,
      e: exported.e,
    },
  };
}

async function signJwt(
  key: TestRsaKey,
  payload: Record<string, unknown>,
  headerOverride?: Record<string, unknown>,
): Promise<string> {
  const header = { alg: 'RS256', typ: 'JWT', kid: key.kid, ...(headerOverride ?? {}) };
  const headerB64 = base64urlEncode(textEncoder.encode(JSON.stringify(header)));
  const payloadB64 = base64urlEncode(textEncoder.encode(JSON.stringify(payload)));
  const signingInput = textEncoder.encode(`${headerB64}.${payloadB64}`);
  const sigBuf = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    key.privateKey,
    signingInput,
  );
  const sigB64 = base64urlEncode(new Uint8Array(sigBuf));
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

describe('Cloudflare Zero Trust Access — Native WebCrypto RS256 JWT Verification', () => {
  beforeEach(() => {
    clearCfAccessJwksCache();
  });

  it('verifies valid RS256 JWTs and rejects tampered, expired, not-yet-valid, wrong-aud, wrong-iss, and alg-confusion tokens', async () => {
    const key1 = await generateTestRsaKey('kid-primary');
    const rogueKey = await generateTestRsaKey('kid-primary');
    const fetchJwks = vi.fn<JwksFetcher>(async () => ({ keys: [key1.publicJwk] }));
    const config = { teamDomain: TEAM_DOMAIN, issuer: ISSUER, aud: AUD_TAG };
    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Valid JWT passes
    const validJwt = await signJwt(key1, {
      iss: ISSUER,
      aud: [AUD_TAG],
      sub: 'user-1',
      email: 'owner@xclip.lol',
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 3600,
    });
    const okRes = await verifyCfAccessJwt(validJwt, config, { fetchJwks });
    expect(okRes.ok).toBe(true);
    expect(fetchJwks).toHaveBeenCalledTimes(1);

    // 2. Subsequent check uses 10-min JWKS cache (no extra fetch!)
    const okCached = await verifyCfAccessJwt(validJwt, config, { fetchJwks });
    expect(okCached.ok).toBe(true);
    expect(fetchJwks).toHaveBeenCalledTimes(1);

    // 3. Tampered payload fails signature verification
    const parts = validJwt.split('.');
    const tamperedPayload = base64urlEncode(
      textEncoder.encode(
        JSON.stringify({
          iss: ISSUER,
          aud: [AUD_TAG],
          sub: 'attacker',
          exp: nowSec + 3600,
        }),
      ),
    );
    const tamperedJwt = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
    expect(await verifyCfAccessJwt(tamperedJwt, config, { fetchJwks })).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    });

    // 4. Signed by rogue RSA key with matching kid fails verification
    const rogueJwt = await signJwt(rogueKey, {
      iss: ISSUER,
      aud: [AUD_TAG],
      exp: nowSec + 3600,
    });
    expect(await verifyCfAccessJwt(rogueJwt, config, { fetchJwks })).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    });

    // 5. Expired token fails
    const expiredJwt = await signJwt(key1, {
      iss: ISSUER,
      aud: [AUD_TAG],
      exp: nowSec - 1,
    });
    expect(await verifyCfAccessJwt(expiredJwt, config, { fetchJwks })).toEqual({
      ok: false,
      reason: 'TOKEN_EXPIRED',
    });

    // 6. Future nbf token fails
    const futureNbfJwt = await signJwt(key1, {
      iss: ISSUER,
      aud: [AUD_TAG],
      nbf: nowSec + 120,
      exp: nowSec + 3600,
    });
    expect(await verifyCfAccessJwt(futureNbfJwt, config, { fetchJwks })).toEqual({
      ok: false,
      reason: 'TOKEN_NOT_YET_VALID',
    });

    // 7. Wrong audience fails
    const wrongAudJwt = await signJwt(key1, {
      iss: ISSUER,
      aud: ['wrong-audience-tag'],
      exp: nowSec + 3600,
    });
    expect(await verifyCfAccessJwt(wrongAudJwt, config, { fetchJwks })).toEqual({
      ok: false,
      reason: 'INVALID_AUDIENCE',
    });

    // 8. Wrong issuer fails
    const wrongIssJwt = await signJwt(key1, {
      iss: 'https://other-team.cloudflareaccess.com',
      aud: [AUD_TAG],
      exp: nowSec + 3600,
    });
    expect(await verifyCfAccessJwt(wrongIssJwt, config, { fetchJwks })).toEqual({
      ok: false,
      reason: 'INVALID_ISSUER',
    });

    // 9. alg:none confusion fails
    const algNoneJwt = await signJwt(
      key1,
      { iss: ISSUER, aud: [AUD_TAG], exp: nowSec + 3600 },
      { alg: 'none' },
    );
    expect(await verifyCfAccessJwt(algNoneJwt, config, { fetchJwks })).toEqual({
      ok: false,
      reason: 'INVALID_JWT_HEADER',
    });
  });

  it('auto-refetches JWKS once when encountering a rotated unknown kid', async () => {
    const key1 = await generateTestRsaKey('kid-1');
    const key2 = await generateTestRsaKey('kid-2');
    let activeKeys: CfAccessJwk[] = [key1.publicJwk];
    const fetchJwks = vi.fn<JwksFetcher>(async () => ({ keys: activeKeys }));
    const config = { teamDomain: TEAM_DOMAIN, issuer: ISSUER, aud: AUD_TAG };
    const nowSec = Math.floor(Date.now() / 1000);

    const jwt1 = await signJwt(key1, { iss: ISSUER, aud: [AUD_TAG], exp: nowSec + 3600 });
    expect((await verifyCfAccessJwt(jwt1, config, { fetchJwks })).ok).toBe(true);
    expect(fetchJwks).toHaveBeenCalledTimes(1);

    // Rotate JWKS on Cloudflare side to include kid-2
    activeKeys = [key1.publicJwk, key2.publicJwk];
    const jwt2 = await signJwt(key2, { iss: ISSUER, aud: [AUD_TAG], exp: nowSec + 3600 });
    expect((await verifyCfAccessJwt(jwt2, config, { fetchJwks })).ok).toBe(true);
    expect(fetchJwks).toHaveBeenCalledTimes(2);
  });

  it('enforces CF Access middleware across /api/*, /ws/*, and ASSETS while allowing minimal /api/v1/health', async () => {
    const key1 = await generateTestRsaKey('kid-mw');
    const fetchJwks = vi.fn<JwksFetcher>(async () => ({ keys: [key1.publicJwk] }));
    const nowSec = Math.floor(Date.now() / 1000);
    const validJwt = await signJwt(key1, {
      iss: ISSUER,
      aud: [AUD_TAG],
      sub: 'service-token-1',
      exp: nowSec + 3600,
    });

    const { env, assetRequests } = createTestEnv({
      CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
      CF_ACCESS_AUD: AUD_TAG,
    });
    const app = createApp({ cfAccessFetcher: fetchJwks });

    // 1. Minimal /api/v1/health succeeds WITHOUT CF Access JWT
    const health = await app.request('/api/v1/health', { method: 'GET' }, env);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, version: '1.0.0' });

    // 2. API endpoint WITHOUT JWT fails closed 401 CF_ACCESS_REQUIRED
    const blockedApi = await app.request(
      `/api/v1/vault/${VAULT_ID}/devices/register`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authSecret: AUTH_SECRET,
          name: 'Windows Chrome',
          platform: 'web',
        }),
      },
      env,
    );
    expect(blockedApi.status).toBe(401);
    expect(await blockedApi.json()).toMatchObject({ error: 'CF_ACCESS_REQUIRED' });

    // 3. WebSocket upgrade WITHOUT JWT fails closed 401 CF_ACCESS_REQUIRED
    const blockedWs = await app.request(
      `/ws/v1/vault/${VAULT_ID}?ticket=any`,
      {
        method: 'GET',
        headers: { Upgrade: 'websocket' },
      },
      env,
    );
    expect(blockedWs.status).toBe(401);
    expect(await blockedWs.json()).toMatchObject({ error: 'CF_ACCESS_REQUIRED' });

    // 4. Static SPA ASSETS fallback WITHOUT JWT fails closed 401 BEFORE calling ASSETS.fetch!
    const blockedSpa = await app.request('/', { method: 'GET' }, env);
    expect(blockedSpa.status).toBe(401);
    expect(assetRequests).toHaveLength(0);

    // 5. Static SPA WITH CF_Authorization cookie succeeds!
    const allowedSpa = await app.request(
      '/vault',
      {
        method: 'GET',
        headers: { Cookie: `theme=dark; CF_Authorization=${validJwt}` },
      },
      env,
    );
    expect(allowedSpa.status).toBe(200);
    expect(assetRequests).toEqual(['/vault']);

    // 6. API WITH Cf-Access-Jwt-Assertion header succeeds!
    const allowedRegister = await app.request(
      `/api/v1/vault/${VAULT_ID}/devices/register`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': validJwt,
        },
        body: JSON.stringify({
          authSecret: AUTH_SECRET,
          name: 'iPhone',
          platform: 'ios',
        }),
      },
      env,
    );
    expect(allowedRegister.status).toBe(201);
  });
});
