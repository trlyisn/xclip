import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  isValidClipId,
  isValidDeviceId,
  isValidVariant,
  isValidVaultId,
  normalizeSlotId,
} from './auth.js';
import {
  API_VERSION,
  errorResponse,
  getCfAccessConfig,
  getMaxBlobBytes,
  jsonResponse,
  type Env,
} from './env.js';
import { verifyCfAccessRequest, type JwksFetcher } from './cf-access.js';
import {
  blobObjectKey,
  parseBlobContentLength,
  registryCheckOrClaimOwner,
  registryGetStatus,
  registryReleaseBytes,
  registryReserveBytes,
  registryRotateOwner,
  streamEncryptedBlobToR2,
} from './r2.js';

export { VaultDurableObject } from './vault-do.js';
export { PairingDurableObject } from './pairing-do.js';
export { RegistryDurableObject } from './registry-do.js';

function getVaultStub(env: Env, vaultId: string): DurableObjectStub {
  return env.VAULT_DO.get(env.VAULT_DO.idFromName(vaultId));
}

function getPairingStub(env: Env, normalizedSlotId: string): DurableObjectStub {
  return env.PAIRING_DO.get(env.PAIRING_DO.idFromName(normalizedSlotId));
}

function cloneMutableResponse(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

async function forwardVaultJson(
  env: Env,
  vaultId: string,
  internalPath: string,
  request: Request,
  overrideBody?: string,
): Promise<Response> {
  const stub = getVaultStub(env, vaultId);
  const srcUrl = new URL(request.url);
  const targetUrl = `https://vault.internal${internalPath}${srcUrl.search}`;

  const headers = new Headers();
  const auth = request.headers.get('Authorization');
  if (auth) headers.set('Authorization', auth);
  const vaultAuth = request.headers.get('X-Vault-Auth');
  if (vaultAuth) headers.set('X-Vault-Auth', vaultAuth);
  const deviceId = request.headers.get('X-Device-Id');
  if (deviceId) headers.set('X-Device-Id', deviceId);
  const contentType = request.headers.get('Content-Type');
  if (contentType) headers.set('Content-Type', contentType);
  headers.set('X-Vault-Id', vaultId);

  const method = request.method;
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const init: RequestInit = {
    method,
    headers,
    ...(hasBody
      ? {
          body: overrideBody !== undefined ? overrideBody : await request.text(),
        }
      : {}),
  };

  const res = await stub.fetch(targetUrl, init);
  return cloneMutableResponse(res);
}

async function verifyVaultDevice(
  env: Env,
  vaultId: string,
  request: Request,
  payload?: { clipId?: string; requireBlobClip?: boolean },
): Promise<{ ok: true; deviceId: string } | { ok: false; response: Response }> {
  const stub = getVaultStub(env, vaultId);
  const headers = new Headers({
    'Content-Type': 'application/json',
    'X-Vault-Id': vaultId,
  });
  const auth = request.headers.get('Authorization');
  if (auth) headers.set('Authorization', auth);
  const deviceId = request.headers.get('X-Device-Id');
  if (deviceId) headers.set('X-Device-Id', deviceId);

  const res = await stub.fetch('https://vault.internal/internal/verify-device', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload ?? {}),
  });

  if (!res.ok) {
    return { ok: false, response: cloneMutableResponse(res) };
  }

  const data = (await res.json()) as { deviceId: string };
  return { ok: true, deviceId: data.deviceId };
}

const DEFAULT_ALLOWED_CORS_ORIGINS = [
  'https://xclip.lol',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const;

function resolveCorsOrigin(origin: string, env: Env): string {
  if (!origin) {
    return '';
  }
  const configured = env.CORS_ORIGINS?.trim();
  if (configured) {
    const allowed = configured
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (
      allowed.includes(origin) ||
      origin === 'http://localhost:5173' ||
      origin === 'http://127.0.0.1:5173'
    ) {
      return origin;
    }
    return '';
  }
  return (DEFAULT_ALLOWED_CORS_ORIGINS as readonly string[]).includes(origin) ? origin : '';
}

export interface CreateAppOptions {
  cfAccessFetcher?: JwksFetcher;
}

export function createApp(options?: CreateAppOptions): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();

  // Apply strict CORS exclusively to /api/* (never mutate 101 WebSocket upgrade responses)
  app.use(
    '/api/*',
    cors({
      origin: (origin, c) => resolveCorsOrigin(origin, c.env),
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: [
        'Content-Type',
        'Authorization',
        'X-Vault-Auth',
        'X-Bootstrap-Secret',
        'X-Device-Id',
        'CF-Access-Client-Id',
        'CF-Access-Client-Secret',
        'Cf-Access-Jwt-Assertion',
      ],
      exposeHeaders: ['Content-Length', 'ETag'],
      maxAge: 86_400,
    }),
  );

  // Defense-in-depth Cloudflare Zero Trust Access RS256 JWT enforcement
  // Active whenever both CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD are set.
  // Protects /api/* (except minimal GET /api/v1/health), /ws/*, and static ASSETS fallback.
  app.use('*', async (c, next) => {
    const cfAccessConfig = getCfAccessConfig(c.env);
    if (!cfAccessConfig) {
      await next();
      return;
    }

    const pathname = new URL(c.req.url).pathname;
    if (c.req.method === 'GET' && pathname === '/api/v1/health') {
      await next();
      return;
    }

    const verified = await verifyCfAccessRequest(c.req.raw, cfAccessConfig, {
      fetchJwks: options?.cfAccessFetcher,
    });
    if (!verified.ok) {
      return errorResponse(
        401,
        'CF_ACCESS_REQUIRED',
        'Valid Cloudflare Access authentication is required.',
      );
    }

    await next();
  });

  // Minimal public liveness endpoint (zero storage/tenant telemetry leaked)
  app.get('/api/v1/health', () => {
    return jsonResponse({
      ok: true,
      version: API_VERSION,
    });
  });

  // Authenticated storage & tenant telemetry (requires valid device token)
  app.get('/api/v1/vault/:vaultId/storage', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }

    const authCheck = await verifyVaultDevice(c.env, vaultId, c.req.raw);
    if (!authCheck.ok) {
      return authCheck.response;
    }

    const status = await registryGetStatus(c.env);
    return jsonResponse({
      usedBytes: status.totalR2Bytes,
      maxBytes: status.maxGlobalR2Bytes,
      singleTenant: status.singleTenant,
    });
  });

  // Register device (enforces Single-Tenant First-Vault Lock via RegistryDO)
  app.post('/api/v1/vault/:vaultId/devices/register', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }

    let rawText: string;
    let parsed: { bootstrapSecret?: string; [key: string]: unknown };
    try {
      rawText = await c.req.text();
      parsed = JSON.parse(rawText) as typeof parsed;
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    const bootstrapSecret =
      (typeof parsed.bootstrapSecret === 'string' ? parsed.bootstrapSecret : undefined) ??
      c.req.header('X-Bootstrap-Secret') ??
      undefined;

    const ownerCheck = await registryCheckOrClaimOwner(c.env, vaultId, bootstrapSecret);
    if (!ownerCheck.ok) {
      return errorResponse(ownerCheck.status, ownerCheck.error, ownerCheck.message);
    }

    return forwardVaultJson(c.env, vaultId, '/devices/register', c.req.raw, rawText);
  });

  // Transfer single-tenant owner lock cleanly during vault key rotation
  app.post('/api/v1/vault/:vaultId/rotate-owner', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }

    const authCheck = await verifyVaultDevice(c.env, vaultId, c.req.raw);
    if (!authCheck.ok) {
      return authCheck.response;
    }

    let body: { newVaultId?: string };
    try {
      body = (await c.req.json()) as { newVaultId?: string };
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    const newVaultId = body.newVaultId?.trim() ?? '';
    if (!isValidVaultId(newVaultId)) {
      return errorResponse(400, 'INVALID_NEW_VAULT_ID', 'Invalid newVaultId format.');
    }

    const rotated = await registryRotateOwner(c.env, vaultId, newVaultId);
    if (!rotated.ok) {
      return errorResponse(rotated.status, rotated.error, rotated.message);
    }

    return jsonResponse({ ok: true, ownerVaultId: rotated.ownerVaultId });
  });

  // Device management
  app.get('/api/v1/vault/:vaultId/devices', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    return forwardVaultJson(c.env, vaultId, '/devices', c.req.raw);
  });

  app.delete('/api/v1/vault/:vaultId/devices/:deviceId', async (c) => {
    const vaultId = c.req.param('vaultId');
    const deviceId = c.req.param('deviceId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    if (!isValidDeviceId(deviceId)) {
      return errorResponse(400, 'INVALID_DEVICE_ID', 'Invalid deviceId format.');
    }
    return forwardVaultJson(
      c.env,
      vaultId,
      `/devices/${encodeURIComponent(deviceId)}`,
      c.req.raw,
    );
  });

  // Vault settings
  app.get('/api/v1/vault/:vaultId/settings', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    return forwardVaultJson(c.env, vaultId, '/settings', c.req.raw);
  });

  app.patch('/api/v1/vault/:vaultId/settings', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    return forwardVaultJson(c.env, vaultId, '/settings', c.req.raw);
  });

  // Single-use WebSocket ticket
  app.post('/api/v1/vault/:vaultId/ws-ticket', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    return forwardVaultJson(c.env, vaultId, '/ws-ticket', c.req.raw);
  });

  // Clips CRUD + atomic burn-after-paste consume
  app.get('/api/v1/vault/:vaultId/clips', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    return forwardVaultJson(c.env, vaultId, '/clips', c.req.raw);
  });

  app.post('/api/v1/vault/:vaultId/clips', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    return forwardVaultJson(c.env, vaultId, '/clips', c.req.raw);
  });

  app.patch('/api/v1/vault/:vaultId/clips/:clipId', async (c) => {
    const vaultId = c.req.param('vaultId');
    const clipId = c.req.param('clipId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    if (!isValidClipId(clipId)) {
      return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clipId format.');
    }
    return forwardVaultJson(
      c.env,
      vaultId,
      `/clips/${encodeURIComponent(clipId)}`,
      c.req.raw,
    );
  });

  app.delete('/api/v1/vault/:vaultId/clips/:clipId', async (c) => {
    const vaultId = c.req.param('vaultId');
    const clipId = c.req.param('clipId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    if (!isValidClipId(clipId)) {
      return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clipId format.');
    }
    return forwardVaultJson(
      c.env,
      vaultId,
      `/clips/${encodeURIComponent(clipId)}`,
      c.req.raw,
    );
  });

  app.post('/api/v1/vault/:vaultId/clips/:clipId/consume', async (c) => {
    const vaultId = c.req.param('vaultId');
    const clipId = c.req.param('clipId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    if (!isValidClipId(clipId)) {
      return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clipId format.');
    }
    return forwardVaultJson(
      c.env,
      vaultId,
      `/clips/${encodeURIComponent(clipId)}/consume`,
      c.req.raw,
    );
  });

  // Zero-buffer 10 MB encrypted blob upload directly to R2 via FixedLengthStream
  app.put('/api/v1/vault/:vaultId/blobs/:clipId/:variant', async (c) => {
    const vaultId = c.req.param('vaultId');
    const clipId = c.req.param('clipId');
    const variant = c.req.param('variant');

    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    if (!isValidClipId(clipId)) {
      return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clipId format.');
    }
    if (!isValidVariant(variant)) {
      return errorResponse(400, 'INVALID_VARIANT', 'variant must be "full" or "thumb".');
    }

    const lengthCheck = parseBlobContentLength(c.req.raw, getMaxBlobBytes(c.env));
    if (!lengthCheck.ok) {
      return errorResponse(lengthCheck.status, lengthCheck.error, lengthCheck.message);
    }

    if (!c.req.raw.body) {
      return errorResponse(400, 'EMPTY_BODY', 'Request body stream is required.');
    }

    // 1. 0-byte auth & clip ownership check on VaultDO
    const authCheck = await verifyVaultDevice(c.env, vaultId, c.req.raw, {
      clipId,
      requireBlobClip: true,
    });
    if (!authCheck.ok) {
      return authCheck.response;
    }

    // 2. Atomic global 5 GB R2 storage reservation on RegistryDO
    const reserved = await registryReserveBytes(c.env, lengthCheck.size);
    if (!reserved.ok) {
      return errorResponse(reserved.status, reserved.error, reserved.message, {
        totalR2Bytes: reserved.totalR2Bytes,
        maxGlobalR2Bytes: reserved.maxGlobalR2Bytes,
      });
    }

    // 3. Zero-buffer FixedLengthStream directly into R2
    const key = blobObjectKey(vaultId, clipId, variant);
    try {
      await streamEncryptedBlobToR2({
        bucket: c.env.BLOBS,
        key,
        body: c.req.raw.body,
        contentLength: lengthCheck.size,
        vaultId,
        clipId,
        variant,
      });
    } catch (err) {
      await registryReleaseBytes(c.env, lengthCheck.size);
      const message =
        err instanceof Error ? err.message : 'Failed to stream encrypted blob to R2.';
      return errorResponse(400, 'BLOB_STREAM_ERROR', message);
    }

    // 4. Notify VaultDO to mark blob_ready = 1, store byte size, clear pending_blobs, and broadcast
    const stub = getVaultStub(c.env, vaultId);
    const completeRes = await stub.fetch('https://vault.internal/internal/blob-uploaded', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Vault-Id': vaultId,
      },
      body: JSON.stringify({
        clipId,
        variant,
        size: lengthCheck.size,
      }),
    });

    if (!completeRes.ok) {
      // Clip was deleted concurrently while blob streamed: clean up object and release quota!
      await c.env.BLOBS.delete(key);
      await registryReleaseBytes(c.env, lengthCheck.size);
      return cloneMutableResponse(completeRes);
    }

    const completeData = (await completeRes.json()) as { previousSize?: number };
    if (typeof completeData.previousSize === 'number' && completeData.previousSize > 0) {
      // Re-upload/overwrite of same variant: release previously accounted bytes
      await registryReleaseBytes(c.env, completeData.previousSize);
    }

    return jsonResponse({
      ok: true,
      clipId,
      variant,
      size: lengthCheck.size,
      blobReady: true,
    });
  });

  // Zero-buffer encrypted blob download streamed directly from R2
  app.get('/api/v1/vault/:vaultId/blobs/:clipId/:variant', async (c) => {
    const vaultId = c.req.param('vaultId');
    const clipId = c.req.param('clipId');
    const variant = c.req.param('variant');

    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }
    if (!isValidClipId(clipId)) {
      return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clipId format.');
    }
    if (!isValidVariant(variant)) {
      return errorResponse(400, 'INVALID_VARIANT', 'variant must be "full" or "thumb".');
    }

    const authCheck = await verifyVaultDevice(c.env, vaultId, c.req.raw, {
      clipId,
      requireBlobClip: true,
    });
    if (!authCheck.ok) {
      return authCheck.response;
    }

    const key = blobObjectKey(vaultId, clipId, variant);
    const obj = await c.env.BLOBS.get(key);
    if (!obj) {
      return errorResponse(404, 'BLOB_NOT_FOUND', 'Encrypted blob not found.');
    }

    const headers = new Headers({
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(obj.size),
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    if (obj.httpEtag) {
      headers.set('ETag', obj.httpEtag);
    }

    return new Response(obj.body, { status: 200, headers });
  });

  // Ephemeral 10-char pairing: create slot (requires authenticated vault device!)
  app.post('/api/v1/vault/:vaultId/pair', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }

    const authCheck = await verifyVaultDevice(c.env, vaultId, c.req.raw);
    if (!authCheck.ok) {
      return authCheck.response;
    }

    let body: {
      slotId?: string;
      saltB64?: string;
      verifierHashHex?: string;
      wrappedPayload?: string;
    };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    const slotId = normalizeSlotId(body.slotId ?? '');
    if (!slotId) {
      return errorResponse(400, 'INVALID_SLOT_ID', 'slotId must be 4 Crockford Base32 characters.');
    }

    const pairingStub = getPairingStub(c.env, slotId);
    const res = await pairingStub.fetch('https://pairing.internal/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slotId,
        saltB64: body.saltB64,
        verifierHashHex: body.verifierHashHex,
        wrappedPayload: body.wrappedPayload,
      }),
    });
    return cloneMutableResponse(res);
  });

  // Ephemeral pairing: fetch salt (unauthenticated; never returns ciphertext)
  app.get('/api/v1/pair/:slotId/salt', async (c) => {
    const slotId = normalizeSlotId(c.req.param('slotId'));
    if (!slotId) {
      return errorResponse(400, 'INVALID_SLOT_ID', 'slotId must be 4 Crockford Base32 characters.');
    }

    const pairingStub = getPairingStub(c.env, slotId);
    const res = await pairingStub.fetch('https://pairing.internal/salt', { method: 'GET' });
    return cloneMutableResponse(res);
  });

  // Ephemeral pairing: claim wrapped payload (3-attempt hard burn, single-use)
  app.post('/api/v1/pair/:slotId/claim', async (c) => {
    const slotId = normalizeSlotId(c.req.param('slotId'));
    if (!slotId) {
      return errorResponse(400, 'INVALID_SLOT_ID', 'slotId must be 4 Crockford Base32 characters.');
    }

    const pairingStub = getPairingStub(c.env, slotId);
    const res = await pairingStub.fetch('https://pairing.internal/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: await c.req.text(),
    });
    return cloneMutableResponse(res);
  });

  // Hibernatable WebSocket upgrade (single-use ws-ticket in query string)
  app.get('/ws/v1/vault/:vaultId', async (c) => {
    const vaultId = c.req.param('vaultId');
    if (!isValidVaultId(vaultId)) {
      return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
    }

    const stub = getVaultStub(c.env, vaultId);
    const srcUrl = new URL(c.req.url);
    const wsUrl = `https://vault.internal/ws${srcUrl.search}`;

    const headers = new Headers(c.req.raw.headers);
    headers.set('X-Vault-Id', vaultId);

    // Return raw 101 WebSocket response untouched
    return stub.fetch(new Request(wsUrl, { method: 'GET', headers }));
  });

  // Fallback: JSON 404 for unknown /api/* or /ws/*, else serve SPA static assets
  app.all('*', async (c) => {
    const pathname = new URL(c.req.url).pathname;
    if (pathname.startsWith('/api/') || pathname.startsWith('/ws/')) {
      return errorResponse(404, 'NOT_FOUND', 'API endpoint not found.');
    }
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return errorResponse(404, 'NOT_FOUND', 'Asset binding unavailable.');
  });

  return app;
}

const app = createApp();
export default app;
