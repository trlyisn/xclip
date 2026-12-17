export interface Env {
  VAULT_DO: DurableObjectNamespace;
  PAIRING_DO: DurableObjectNamespace;
  REGISTRY_DO: DurableObjectNamespace;
  BLOBS: R2Bucket;
  ASSETS: Fetcher;
  SINGLE_TENANT?: string;
  MAX_GLOBAL_R2_BYTES?: string;
  MAX_BLOB_BYTES?: string;
  BOOTSTRAP_SECRET?: string;
  CORS_ORIGINS?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
}

export interface CfAccessConfig {
  teamDomain: string;
  issuer: string;
  aud: string;
}

export function getCfAccessConfig(
  env: Pick<Env, 'CF_ACCESS_TEAM_DOMAIN' | 'CF_ACCESS_AUD'>,
): CfAccessConfig | null {
  const rawDomain = (env.CF_ACCESS_TEAM_DOMAIN ?? '').trim();
  const aud = (env.CF_ACCESS_AUD ?? '').trim();
  if (!rawDomain || !aud) {
    return null;
  }
  const teamDomain = rawDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!teamDomain) {
    return null;
  }
  return {
    teamDomain,
    issuer: `https://${teamDomain}`,
    aud,
  };
}

export const API_VERSION = '1.0.0';
export const DEFAULT_TTL_MS = 604_800_000; // 7 days
export const MIN_TTL_MS = 60_000; // 1 minute
export const BURN_MAX_TTL_MS = 900_000; // 15 minutes
export const PAIRING_TTL_MS = 120_000; // 120 seconds
export const PAIRING_MAX_ATTEMPTS = 3;
export const WS_TICKET_TTL_MS = 60_000; // 60 seconds
export const PENDING_BLOB_GC_MS = 600_000; // 10 minutes
export const TOMBSTONE_GC_MS = 2_592_000_000; // 30 days
export const MAX_UNPINNED_CLIPS = 200;
export const MIN_ENCRYPTED_BLOB_BYTES = 30; // strictly > 29 (1B ver + 12B IV + 16B GCM tag)
export const DEFAULT_MAX_GLOBAL_R2_BYTES = 5_368_709_120; // 5 GiB hard cap
export const DEFAULT_MAX_BLOB_BYTES = 10_485_760; // 10 MiB per blob
export const MAX_ENC_PAYLOAD_BYTES = 524_288; // 512 KiB max encrypted text clip payload
export const MAX_PAIRING_PAYLOAD_BYTES = 16_384; // 16 KiB max wrapped pairing payload
export const R2_DELETE_BATCH_SIZE = 500;
export const REGISTRY_SINGLETON_NAME = 'global';
export const WS_CLOSE_DEVICE_REVOKED = 4001;

export function isSingleTenant(env: Pick<Env, 'SINGLE_TENANT'>): boolean {
  return (env.SINGLE_TENANT ?? 'true').trim().toLowerCase() !== 'false';
}

export function getMaxGlobalR2Bytes(env: Pick<Env, 'MAX_GLOBAL_R2_BYTES'>): number {
  const parsed = Number(env.MAX_GLOBAL_R2_BYTES);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_MAX_GLOBAL_R2_BYTES;
  }
  return Math.floor(parsed);
}

export function getMaxBlobBytes(env: Pick<Env, 'MAX_BLOB_BYTES'>): number {
  const parsed = Number(env.MAX_BLOB_BYTES);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_MAX_BLOB_BYTES;
  }
  return Math.floor(parsed);
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export function errorResponse(
  status: number,
  error: string,
  message?: string,
  extra?: Record<string, unknown>,
): Response {
  return jsonResponse(
    {
      error,
      ...(message ? { message } : {}),
      ...(extra ?? {}),
    },
    status,
  );
}
