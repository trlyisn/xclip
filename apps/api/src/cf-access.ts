import { base64urlDecode } from './auth.js';
import type { CfAccessConfig } from './env.js';

export interface CfAccessJwk {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

export interface CfAccessJwksResponse {
  keys?: CfAccessJwk[];
}

export type JwksFetcher = (certsUrl: string) => Promise<CfAccessJwksResponse>;

export interface CfAccessJwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

export interface CfAccessJwtPayload {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  email?: string;
  exp?: number;
  nbf?: number;
  iat?: number;
  common_name?: string;
  [key: string]: unknown;
}

export type CfAccessVerifyResult =
  | { ok: true; payload: CfAccessJwtPayload }
  | { ok: false; reason: string };

export const JWKS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface CachedKeyEntry {
  jwk: CfAccessJwk;
  cryptoKey?: CryptoKey;
}

interface CachedJwks {
  fetchedAt: number;
  keysByKid: Map<string, CachedKeyEntry>;
}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();
const jwksCache = new Map<string, CachedJwks>();

export function clearCfAccessJwksCache(): void {
  jwksCache.clear();
}

export async function defaultFetchJwks(certsUrl: string): Promise<CfAccessJwksResponse> {
  const res = await fetch(certsUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Cloudflare Access JWKS: HTTP ${res.status}`);
  }
  return (await res.json()) as CfAccessJwksResponse;
}

/**
 * Extracts Cloudflare Access JWT from `Cf-Access-Jwt-Assertion` header
 * or `CF_Authorization` cookie.
 */
export function extractCfAccessJwt(request: Request): string | null {
  const headerToken = request.headers.get('Cf-Access-Jwt-Assertion')?.trim();
  if (headerToken && headerToken.length > 0) {
    return headerToken;
  }

  const cookieHeader = request.headers.get('Cookie');
  if (!cookieHeader) {
    return null;
  }

  const pairs = cookieHeader.split(';');
  for (const part of pairs) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const name = trimmed.slice(0, eqIdx).trim();
    if (name === 'CF_Authorization') {
      const val = trimmed.slice(eqIdx + 1).trim();
      if (val.length > 0) {
        return val;
      }
    }
  }

  return null;
}

function toArrayBufferCopy(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function decodeJwtJson<T>(segmentB64: string): T | null {
  const bytes = base64urlDecode(segmentB64);
  if (!bytes) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(textDecoder.decode(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

async function fetchAndCacheJwks(
  teamDomain: string,
  nowMs: number,
  fetchJwks: JwksFetcher,
): Promise<CachedJwks> {
  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
  const data = await fetchJwks(certsUrl);
  const keysByKid = new Map<string, CachedKeyEntry>();
  if (Array.isArray(data.keys)) {
    for (const jwk of data.keys) {
      if (
        jwk &&
        typeof jwk.kid === 'string' &&
        jwk.kid.length > 0 &&
        jwk.kty === 'RSA' &&
        typeof jwk.n === 'string' &&
        typeof jwk.e === 'string' &&
        (!jwk.alg || jwk.alg === 'RS256') &&
        (!jwk.use || jwk.use === 'sig')
      ) {
        keysByKid.set(jwk.kid, { jwk });
      }
    }
  }
  const entry: CachedJwks = { fetchedAt: nowMs, keysByKid };
  jwksCache.set(teamDomain, entry);
  return entry;
}

async function importRs256Key(entry: CachedKeyEntry): Promise<CryptoKey> {
  if (entry.cryptoKey) {
    return entry.cryptoKey;
  }
  const imported = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'RSA',
      n: entry.jwk.n,
      e: entry.jwk.e,
      alg: 'RS256',
      ext: true,
    },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  entry.cryptoKey = imported;
  return imported;
}

async function resolveRs256Key(
  teamDomain: string,
  kid: string,
  nowMs: number,
  fetchJwks: JwksFetcher,
): Promise<CryptoKey | null> {
  const cached = jwksCache.get(teamDomain);
  const isFresh = cached !== undefined && nowMs - cached.fetchedAt < JWKS_CACHE_TTL_MS;

  if (isFresh && cached) {
    const hit = cached.keysByKid.get(kid);
    if (hit) {
      return importRs256Key(hit);
    }
    // Unknown kid in a cached JWKS: refetch ONCE to pick up Cloudflare Access key rotation.
    const refreshed = await fetchAndCacheJwks(teamDomain, nowMs, fetchJwks);
    const retryHit = refreshed.keysByKid.get(kid);
    return retryHit ? importRs256Key(retryHit) : null;
  }

  const fresh = await fetchAndCacheJwks(teamDomain, nowMs, fetchJwks);
  const hit = fresh.keysByKid.get(kid);
  return hit ? importRs256Key(hit) : null;
}

export async function verifyCfAccessJwt(
  token: string,
  config: CfAccessConfig,
  options?: {
    fetchJwks?: JwksFetcher;
    nowMs?: number;
  },
): Promise<CfAccessVerifyResult> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'MALFORMED_JWT' };
  }

  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  if (!headerB64 || !payloadB64 || !sigB64) {
    return { ok: false, reason: 'MALFORMED_JWT' };
  }

  const header = decodeJwtJson<CfAccessJwtHeader>(headerB64);
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { ok: false, reason: 'INVALID_JWT_HEADER' };
  }

  const payload = decodeJwtJson<CfAccessJwtPayload>(payloadB64);
  if (!payload) {
    return { ok: false, reason: 'INVALID_JWT_PAYLOAD' };
  }

  const signature = base64urlDecode(sigB64);
  if (!signature || signature.byteLength === 0) {
    return { ok: false, reason: 'INVALID_JWT_SIGNATURE' };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  // Validate issuer
  if (payload.iss !== config.issuer) {
    return { ok: false, reason: 'INVALID_ISSUER' };
  }

  // Validate audience
  const audValid = Array.isArray(payload.aud)
    ? payload.aud.includes(config.aud)
    : payload.aud === config.aud;
  if (!audValid) {
    return { ok: false, reason: 'INVALID_AUDIENCE' };
  }

  // Validate temporal claims: exp > now and nbf <= now
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    return { ok: false, reason: 'TOKEN_EXPIRED' };
  }
  if (
    payload.nbf !== undefined &&
    (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || payload.nbf > nowSec)
  ) {
    return { ok: false, reason: 'TOKEN_NOT_YET_VALID' };
  }

  const fetchJwks = options?.fetchJwks ?? defaultFetchJwks;
  let verifyKey: CryptoKey | null;
  try {
    verifyKey = await resolveRs256Key(config.teamDomain, header.kid, nowMs, fetchJwks);
  } catch {
    return { ok: false, reason: 'JWKS_FETCH_FAILED' };
  }

  if (!verifyKey) {
    return { ok: false, reason: 'UNKNOWN_KID' };
  }

  const signingInput = textEncoder.encode(`${headerB64}.${payloadB64}`);
  let validSignature = false;
  try {
    validSignature = await crypto.subtle.verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      verifyKey,
      toArrayBufferCopy(signature),
      toArrayBufferCopy(signingInput),
    );
  } catch {
    return { ok: false, reason: 'SIGNATURE_VERIFY_ERROR' };
  }

  if (!validSignature) {
    return { ok: false, reason: 'INVALID_SIGNATURE' };
  }

  return { ok: true, payload };
}

export async function verifyCfAccessRequest(
  request: Request,
  config: CfAccessConfig,
  options?: {
    fetchJwks?: JwksFetcher;
    nowMs?: number;
  },
): Promise<CfAccessVerifyResult> {
  const token = extractCfAccessJwt(request);
  if (!token) {
    return { ok: false, reason: 'MISSING_TOKEN' };
  }
  return verifyCfAccessJwt(token, config, options);
}
