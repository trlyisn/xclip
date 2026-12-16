import { Directory, File, Paths } from 'expo-file-system';
import { blobAad, type BlobVariant, type XclipApiClient } from '@xclip/shared';
import { decryptLocalFile, encryptLocalFile } from '@/services/crypto';

export const IMAGE_CACHE_MAX_BYTES = 100 * 1024 * 1024; // 100 MB LRU cap

const CACHE_DIR_NAME = 'xclip-images';
const inFlightDownloads = new Map<string, Promise<string>>();
const accessOrder = new Map<string, number>();

function getCacheDirectory(): Directory {
  return new Directory(Paths.cache, CACHE_DIR_NAME);
}

export function ensureImageCacheDir(): Directory {
  const dir = getCacheDirectory();
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  return dir;
}

function sanitizeId(clipId: string): string {
  return clipId.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function extForMime(mimeType?: string): string {
  const lower = mimeType?.toLowerCase() ?? '';
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  return 'jpg';
}

function cachedFilename(
  clipId: string,
  variant: BlobVariant,
  mimeType?: string
): string {
  const ext = variant === 'thumb' ? 'jpg' : extForMime(mimeType);
  return `${sanitizeId(clipId)}_${variant}.${ext}`;
}

export function getCachedImageUri(
  clipId: string,
  variant: BlobVariant,
  mimeType?: string
): string | null {
  try {
    const dir = getCacheDirectory();
    if (!dir.exists) return null;
    const file = new File(dir, cachedFilename(clipId, variant, mimeType));
    if (file.exists) {
      accessOrder.set(file.uri, Date.now());
      return file.uri;
    }
    return null;
  } catch {
    return null;
  }
}

export async function cacheLocalImageCopy(
  clipId: string,
  variant: BlobVariant,
  sourceUri: string,
  mimeType?: string
): Promise<string> {
  const dir = ensureImageCacheDir();
  const destFile = new File(dir, cachedFilename(clipId, variant, mimeType));
  if (destFile.uri === sourceUri) {
    accessOrder.set(destFile.uri, Date.now());
    return destFile.uri;
  }
  try {
    if (destFile.exists) {
      destFile.delete();
    }
    const srcFile = new File(sourceUri);
    await srcFile.copy(destFile);
    accessOrder.set(destFile.uri, Date.now());
    void pruneImageCacheLru();
    return destFile.uri;
  } catch {
    return sourceUri;
  }
}

export async function encryptAndUploadImage(params: {
  api: XclipApiClient;
  encKeyB64: string;
  vaultId: string;
  clipId: string;
  variant: BlobVariant;
  plainUri: string;
}): Promise<number> {
  const { api, encKeyB64, vaultId, clipId, variant, plainUri } = params;
  const dir = ensureImageCacheDir();
  const tempEncFile = new File(
    dir,
    `tmp_up_${sanitizeId(clipId)}_${variant}_${Date.now()}.enc`
  );

  try {
    const aad = blobAad(vaultId, clipId, variant);
    await encryptLocalFile(encKeyB64, plainUri, tempEncFile.uri, aad);
    const encBytes = await tempEncFile.bytes();
    const res = await api.uploadBlob(clipId, variant, encBytes);
    return res.size;
  } finally {
    try {
      if (tempEncFile.exists) tempEncFile.delete();
    } catch {
      // Ignore cleanup errors
    }
  }
}

export async function fetchAndDecryptImage(params: {
  api: XclipApiClient;
  encKeyB64: string;
  vaultId: string;
  clipId: string;
  variant: BlobVariant;
  mimeType?: string;
}): Promise<string> {
  const { api, encKeyB64, vaultId, clipId, variant, mimeType } = params;

  const existing = getCachedImageUri(clipId, variant, mimeType);
  if (existing) {
    return existing;
  }

  const key = `${clipId}:${variant}`;
  const pending = inFlightDownloads.get(key);
  if (pending) {
    return pending;
  }

  const job = (async () => {
    const dir = ensureImageCacheDir();
    const outFile = new File(dir, cachedFilename(clipId, variant, mimeType));
    const tempEncFile = new File(
      dir,
      `tmp_dl_${sanitizeId(clipId)}_${variant}_${Date.now()}.enc`
    );

    try {
      const encBytes = await api.downloadBlob(clipId, variant);
      await tempEncFile.write(encBytes);
      const aad = blobAad(vaultId, clipId, variant);
      await decryptLocalFile(encKeyB64, tempEncFile.uri, outFile.uri, aad);
      accessOrder.set(outFile.uri, Date.now());
      void pruneImageCacheLru();
      return outFile.uri;
    } finally {
      try {
        if (tempEncFile.exists) tempEncFile.delete();
      } catch {
        // Ignore cleanup errors
      }
      inFlightDownloads.delete(key);
    }
  })();

  inFlightDownloads.set(key, job);
  return job;
}

export async function pruneImageCacheLru(
  maxBytes: number = IMAGE_CACHE_MAX_BYTES
): Promise<{ deletedCount: number; remainingBytes: number }> {
  try {
    const dir = getCacheDirectory();
    if (!dir.exists) {
      return { deletedCount: 0, remainingBytes: 0 };
    }

    const entries = dir.list();
    const fileEntries: { file: File; size: number; lastUsed: number }[] = [];
    let totalBytes = 0;

    for (const entry of entries) {
      if (entry instanceof File) {
        const info = entry.info();
        const size = typeof info.size === 'number' ? info.size : 0;
        const mtime =
          typeof info.modificationTime === 'number' ? info.modificationTime : 0;
        const lastUsed = Math.max(accessOrder.get(entry.uri) ?? 0, mtime);
        fileEntries.push({ file: entry, size, lastUsed });
        totalBytes += size;
      }
    }

    if (totalBytes <= maxBytes) {
      return { deletedCount: 0, remainingBytes: totalBytes };
    }

    // Oldest last-used first
    fileEntries.sort((a, b) => a.lastUsed - b.lastUsed);

    let deletedCount = 0;
    for (const item of fileEntries) {
      if (totalBytes <= maxBytes) break;
      try {
        item.file.delete();
        accessOrder.delete(item.file.uri);
        totalBytes = Math.max(0, totalBytes - item.size);
        deletedCount += 1;
      } catch {
        // Ignore locked/missing file
      }
    }

    return { deletedCount, remainingBytes: totalBytes };
  } catch {
    return { deletedCount: 0, remainingBytes: 0 };
  }
}

export function getImageCacheStats(): { fileCount: number; totalBytes: number } {
  try {
    const dir = getCacheDirectory();
    if (!dir.exists) return { fileCount: 0, totalBytes: 0 };
    const entries = dir.list();
    let fileCount = 0;
    let totalBytes = 0;
    for (const entry of entries) {
      if (entry instanceof File) {
        fileCount += 1;
        const info = entry.info();
        if (typeof info.size === 'number') {
          totalBytes += info.size;
        }
      }
    }
    return { fileCount, totalBytes };
  } catch {
    return { fileCount: 0, totalBytes: 0 };
  }
}

export function clearImageCache(): void {
  try {
    const dir = getCacheDirectory();
    if (dir.exists) {
      dir.delete();
    }
    accessOrder.clear();
  } catch {
    // Ignore cleanup errors
  }
}
