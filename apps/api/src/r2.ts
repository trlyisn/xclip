import type { BlobVariant } from '@xclip/shared';
import {
  MIN_ENCRYPTED_BLOB_BYTES,
  R2_DELETE_BATCH_SIZE,
  REGISTRY_SINGLETON_NAME,
  type Env,
} from './env.js';

export function blobObjectKey(vaultId: string, clipId: string, variant: BlobVariant): string {
  return `v1/${vaultId}/${clipId}/${variant}`;
}

export function blobObjectKeysForClip(vaultId: string, clipId: string): string[] {
  return [
    blobObjectKey(vaultId, clipId, 'full'),
    blobObjectKey(vaultId, clipId, 'thumb'),
  ];
}

/**
 * Deletes R2 keys in chunks of 500 so each chunk uses a single R2 subrequest.
 */
export async function batchDeleteR2Objects(bucket: R2Bucket, keys: string[]): Promise<void> {
  const unique = Array.from(new Set(keys.filter((k) => k.length > 0)));
  if (unique.length === 0) {
    return;
  }
  for (let i = 0; i < unique.length; i += R2_DELETE_BATCH_SIZE) {
    const chunk = unique.slice(i, i + R2_DELETE_BATCH_SIZE);
    await bucket.delete(chunk);
  }
}

export type ContentLengthValidation =
  | { ok: true; size: number }
  | { ok: false; status: number; error: string; message: string };

export function parseBlobContentLength(
  request: Request,
  maxBlobBytes: number,
): ContentLengthValidation {
  const raw = request.headers.get('Content-Length');
  if (raw === null || raw.trim() === '') {
    return {
      ok: false,
      status: 411,
      error: 'CONTENT_LENGTH_REQUIRED',
      message: 'Content-Length header is required for blob uploads.',
    };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_CONTENT_LENGTH',
      message: 'Content-Length must be a non-negative integer.',
    };
  }
  const size = Number(trimmed);
  if (!Number.isSafeInteger(size) || size < MIN_ENCRYPTED_BLOB_BYTES) {
    return {
      ok: false,
      status: 400,
      error: 'BLOB_TOO_SMALL',
      message: `Encrypted blob must be at least ${MIN_ENCRYPTED_BLOB_BYTES} bytes (> 29B envelope overhead).`,
    };
  }
  if (size > maxBlobBytes) {
    return {
      ok: false,
      status: 413,
      error: 'BLOB_TOO_LARGE',
      message: `Encrypted blob exceeds maximum allowed size of ${maxBlobBytes} bytes.`,
    };
  }
  return { ok: true, size };
}

/**
 * Zero-buffer streaming upload straight from request.body into R2 via FixedLengthStream.
 * Never buffers the payload into Worker RAM.
 */
export async function streamEncryptedBlobToR2(params: {
  bucket: R2Bucket;
  key: string;
  body: ReadableStream;
  contentLength: number;
  vaultId: string;
  clipId: string;
  variant: BlobVariant;
}): Promise<void> {
  const { bucket, key, body, contentLength, vaultId, clipId, variant } = params;
  const fixedStream = new FixedLengthStream(contentLength);
  const pipePromise = body.pipeTo(fixedStream.writable as WritableStream);
  const putPromise = bucket.put(key, fixedStream.readable, {
    httpMetadata: {
      contentType: 'application/octet-stream',
    },
    customMetadata: {
      vaultId,
      clipId,
      variant,
    },
  });
  await Promise.all([pipePromise, putPromise]);
}

export function getRegistryStub(env: Pick<Env, 'REGISTRY_DO'>): DurableObjectStub {
  const id = env.REGISTRY_DO.idFromName(REGISTRY_SINGLETON_NAME);
  return env.REGISTRY_DO.get(id);
}

export interface RegistryStatus {
  ownerVaultId: string | null;
  totalR2Bytes: number;
  maxGlobalR2Bytes: number;
  singleTenant: boolean;
}

export async function registryGetStatus(env: Pick<Env, 'REGISTRY_DO'>): Promise<RegistryStatus> {
  const stub = getRegistryStub(env);
  const res = await stub.fetch('https://registry.internal/status', { method: 'GET' });
  return (await res.json()) as RegistryStatus;
}

export type OwnerCheckResult =
  | { ok: true; ownerVaultId: string | null; claimed?: boolean; rotated?: boolean }
  | { ok: false; status: number; error: string; message: string };

export async function registryCheckOrClaimOwner(
  env: Pick<Env, 'REGISTRY_DO'>,
  vaultId: string,
  bootstrapSecret?: string,
): Promise<OwnerCheckResult> {
  const stub = getRegistryStub(env);
  const res = await stub.fetch('https://registry.internal/check-owner', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vaultId, bootstrapSecret }),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: String(data.error ?? 'SINGLE_TENANT_LOCKED'),
      message: String(data.message ?? 'Server is locked to its owner vault.'),
    };
  }
  return {
    ok: true,
    ownerVaultId: (data.ownerVaultId as string | null) ?? null,
    claimed: Boolean(data.claimed),
    rotated: Boolean(data.rotated),
  };
}

export type RotateOwnerResult =
  | { ok: true; ownerVaultId: string }
  | { ok: false; status: number; error: string; message: string };

export async function registryRotateOwner(
  env: Pick<Env, 'REGISTRY_DO'>,
  currentVaultId: string,
  newVaultId: string,
): Promise<RotateOwnerResult> {
  const stub = getRegistryStub(env);
  const res = await stub.fetch('https://registry.internal/rotate-owner', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentVaultId, newVaultId }),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: String(data.error ?? 'ROTATE_FAILED'),
      message: String(data.message ?? 'Could not rotate owner vault.'),
    };
  }
  return { ok: true, ownerVaultId: String(data.ownerVaultId) };
}

export type ReserveBytesResult =
  | { ok: true; totalR2Bytes: number; maxGlobalR2Bytes: number }
  | {
      ok: false;
      status: number;
      error: string;
      message: string;
      totalR2Bytes: number;
      maxGlobalR2Bytes: number;
    };

export async function registryReserveBytes(
  env: Pick<Env, 'REGISTRY_DO'>,
  bytes: number,
): Promise<ReserveBytesResult> {
  const stub = getRegistryStub(env);
  const res = await stub.fetch('https://registry.internal/reserve-bytes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bytes }),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: String(data.error ?? 'STORAGE_QUOTA_EXCEEDED'),
      message: String(data.message ?? 'Global R2 storage quota exceeded.'),
      totalR2Bytes: Number(data.totalR2Bytes ?? 0),
      maxGlobalR2Bytes: Number(data.maxGlobalR2Bytes ?? 0),
    };
  }
  return {
    ok: true,
    totalR2Bytes: Number(data.totalR2Bytes ?? 0),
    maxGlobalR2Bytes: Number(data.maxGlobalR2Bytes ?? 0),
  };
}

export async function registryReleaseBytes(
  env: Pick<Env, 'REGISTRY_DO'>,
  bytes: number,
): Promise<number> {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return 0;
  }
  const stub = getRegistryStub(env);
  const res = await stub.fetch('https://registry.internal/release-bytes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bytes: Math.floor(bytes) }),
  });
  const data = (await res.json()) as { totalR2Bytes?: number };
  return Number(data.totalR2Bytes ?? 0);
}
