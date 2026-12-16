export interface StoredBlobEntry {
  key: string;
  clipId: string;
  variant: 'thumb' | 'full';
  mimeType: string;
  data: ArrayBuffer;
  byteSize: number;
  lastAccessedAt: number;
}

const DB_NAME = 'xclip_vault_v1';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_CLIPS = 'clips';
const STORE_BLOBS = 'blobs';
const MAX_BLOB_CACHE_BYTES = 80 * 1024 * 1024; // 80 MB local cache cap

// Graceful in-memory fallback when IndexedDB is unavailable (e.g., jsdom / private mode)
const memKv = new Map<string, unknown>();
const memClips = new Map<string, unknown>();
const memBlobs = new Map<string, StoredBlobEntry>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
        if (!db.objectStoreNames.contains(STORE_CLIPS)) {
          db.createObjectStore(STORE_CLIPS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          const blobStore = db.createObjectStore(STORE_BLOBS, { keyPath: 'key' });
          blobStore.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function runTx<T>(
  db: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = executor(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export async function idbGetKv<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) {
    return (memKv.get(key) as T | undefined) ?? null;
  }
  try {
    const val = await runTx<T | undefined>(db, STORE_KV, 'readonly', (s) => s.get(key));
    return val ?? null;
  } catch {
    return (memKv.get(key) as T | undefined) ?? null;
  }
}

export async function idbSetKv<T>(key: string, value: T): Promise<void> {
  memKv.set(key, value);
  const db = await openDb();
  if (!db) return;
  try {
    await runTx(db, STORE_KV, 'readwrite', (s) => s.put(value, key));
  } catch {
    // Fallback already stored in memory
  }
}

export async function idbDeleteKv(key: string): Promise<void> {
  memKv.delete(key);
  const db = await openDb();
  if (!db) return;
  try {
    await runTx(db, STORE_KV, 'readwrite', (s) => s.delete(key));
  } catch {
    // Ignore storage errors
  }
}

export async function idbGetAllClips<T>(): Promise<T[]> {
  const db = await openDb();
  if (!db) {
    return Array.from(memClips.values()) as T[];
  }
  try {
    const rows = await runTx<T[]>(db, STORE_CLIPS, 'readonly', (s) => s.getAll());
    return rows ?? [];
  } catch {
    return Array.from(memClips.values()) as T[];
  }
}

export async function idbPutClips<T extends { id: string }>(clips: T[]): Promise<void> {
  for (const clip of clips) {
    memClips.set(clip.id, clip);
  }
  const db = await openDb();
  if (!db || clips.length === 0) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CLIPS, 'readwrite');
      const store = tx.objectStore(STORE_CLIPS);
      for (const clip of clips) {
        store.put(clip);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function idbDeleteClips(clipIds: string[]): Promise<void> {
  for (const id of clipIds) {
    memClips.delete(id);
  }
  const db = await openDb();
  if (!db || clipIds.length === 0) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CLIPS, 'readwrite');
      const store = tx.objectStore(STORE_CLIPS);
      for (const id of clipIds) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function idbReplaceAllClips<T extends { id: string }>(clips: T[]): Promise<void> {
  memClips.clear();
  for (const clip of clips) {
    memClips.set(clip.id, clip);
  }
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CLIPS, 'readwrite');
      const store = tx.objectStore(STORE_CLIPS);
      store.clear();
      for (const clip of clips) {
        store.put(clip);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function blobCacheKey(clipId: string, variant: 'thumb' | 'full'): string {
  return `${clipId}:${variant}`;
}

export async function idbGetBlob(
  clipId: string,
  variant: 'thumb' | 'full',
): Promise<StoredBlobEntry | null> {
  const key = blobCacheKey(clipId, variant);
  const db = await openDb();
  if (!db) {
    const entry = memBlobs.get(key);
    if (entry) {
      entry.lastAccessedAt = Date.now();
      return entry;
    }
    return null;
  }

  try {
    const entry = await runTx<StoredBlobEntry | undefined>(db, STORE_BLOBS, 'readonly', (s) =>
      s.get(key),
    );
    if (!entry) return null;
    const touched: StoredBlobEntry = { ...entry, lastAccessedAt: Date.now() };
    void runTx(db, STORE_BLOBS, 'readwrite', (s) => s.put(touched)).catch(() => {});
    return touched;
  } catch {
    return memBlobs.get(key) ?? null;
  }
}

export async function idbPutBlob(
  clipId: string,
  variant: 'thumb' | 'full',
  mimeType: string,
  bytes: Uint8Array,
): Promise<void> {
  const key = blobCacheKey(clipId, variant);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const entry: StoredBlobEntry = {
    key,
    clipId,
    variant,
    mimeType,
    data: buffer,
    byteSize: bytes.byteLength,
    lastAccessedAt: Date.now(),
  };

  memBlobs.set(key, entry);
  const db = await openDb();
  if (!db) return;

  try {
    await runTx(db, STORE_BLOBS, 'readwrite', (s) => s.put(entry));
    await pruneBlobCache(db);
  } catch {
    // Ignore quota errors cleanly
  }
}

async function pruneBlobCache(db: IDBDatabase): Promise<void> {
  try {
    const all = await runTx<StoredBlobEntry[]>(db, STORE_BLOBS, 'readonly', (s) => s.getAll());
    let totalBytes = all.reduce((sum, item) => sum + item.byteSize, 0);
    if (totalBytes <= MAX_BLOB_CACHE_BYTES) return;

    const sorted = [...all].sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    const toDelete: string[] = [];
    for (const item of sorted) {
      if (totalBytes <= MAX_BLOB_CACHE_BYTES * 0.8) break;
      toDelete.push(item.key);
      totalBytes -= item.byteSize;
    }

    if (toDelete.length > 0) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_BLOBS, 'readwrite');
        const store = tx.objectStore(STORE_BLOBS);
        for (const k of toDelete) {
          store.delete(k);
          memBlobs.delete(k);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch {
    // Non-critical
  }
}

export async function idbGetCacheStats(): Promise<{ clipCount: number; blobCount: number; blobBytes: number }> {
  const db = await openDb();
  if (!db) {
    let blobBytes = 0;
    for (const b of memBlobs.values()) blobBytes += b.byteSize;
    return { clipCount: memClips.size, blobCount: memBlobs.size, blobBytes };
  }

  try {
    const [clips, blobs] = await Promise.all([
      runTx<unknown[]>(db, STORE_CLIPS, 'readonly', (s) => s.getAll()),
      runTx<StoredBlobEntry[]>(db, STORE_BLOBS, 'readonly', (s) => s.getAll()),
    ]);
    const blobBytes = blobs.reduce((sum, b) => sum + b.byteSize, 0);
    return { clipCount: clips.length, blobCount: blobs.length, blobBytes };
  } catch {
    return { clipCount: 0, blobCount: 0, blobBytes: 0 };
  }
}

export async function idbClearCacheOnly(): Promise<void> {
  memClips.clear();
  memBlobs.clear();
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_CLIPS, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_CLIPS).clear();
      tx.objectStore(STORE_BLOBS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function idbWipeAll(): Promise<void> {
  memKv.clear();
  memClips.clear();
  memBlobs.clear();
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_KV, STORE_CLIPS, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_KV).clear();
      tx.objectStore(STORE_CLIPS).clear();
      tx.objectStore(STORE_BLOBS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
