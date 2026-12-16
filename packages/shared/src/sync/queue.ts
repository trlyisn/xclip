import type {
  ConsumeClipResponse,
  CreateClipRequest,
  CreateClipResponse,
  DeleteClipResponse,
  OfflineMutation,
  PatchClipRequest,
  PatchClipResponse,
  WireClip,
} from '../types';
import { XclipApiError } from './client';

export interface MutationExecutor {
  createClip(payload: CreateClipRequest): Promise<CreateClipResponse>;
  patchClip(
    clipId: string,
    payload: PatchClipRequest,
  ): Promise<PatchClipResponse>;
  deleteClip(clipId: string): Promise<DeleteClipResponse>;
  consumeClip(clipId: string): Promise<ConsumeClipResponse>;
}

export interface DeduplicationReconciliation {
  localClipId: string;
  existingClip: WireClip;
}

export interface QueueFlushOptions {
  now?: number;
  onDeduplicated?: (info: DeduplicationReconciliation) => void;
  onConsumed?: (clipId: string, response: ConsumeClipResponse) => void;
  onSynced?: (mutation: OfflineMutation) => void;
}

export interface QueueFlushResult {
  succeeded: number;
  deduplicated: DeduplicationReconciliation[];
  retried: OfflineMutation[];
  dropped: Array<{ mutation: OfflineMutation; error: Error }>;
  remaining: number;
}

export interface OfflineMutationQueueOptions {
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  maxAttempts?: number;
  idGenerator?: () => string;
}

const PERMANENT_HTTP_STATUSES = new Set([400, 404, 409, 410, 422]);

function isPermanentError(err: unknown): boolean {
  return err instanceof XclipApiError && PERMANENT_HTTP_STATUSES.has(err.status);
}

let fallbackCounter = 0;

function defaultMutationId(): string {
  fallbackCounter += 1;
  return `mut_${Date.now().toString(36)}_${fallbackCounter.toString(36)}`;
}

export class OfflineMutationQueue {
  private items: OfflineMutation[];
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxAttempts: number;
  private readonly idGenerator: () => string;

  constructor(
    initialItems: readonly OfflineMutation[] = [],
    options: OfflineMutationQueueOptions = {},
  ) {
    this.items = initialItems.map((item) => ({ ...item }));
    this.baseBackoffMs = options.baseBackoffMs ?? 1_500;
    this.maxBackoffMs = options.maxBackoffMs ?? 60_000;
    this.maxAttempts = options.maxAttempts ?? 12;
    this.idGenerator = options.idGenerator ?? defaultMutationId;
  }

  static fromJSON(
    raw: unknown,
    options?: OfflineMutationQueueOptions,
  ): OfflineMutationQueue {
    if (!Array.isArray(raw)) {
      return new OfflineMutationQueue([], options);
    }
    const valid = raw.filter(
      (entry): entry is OfflineMutation =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        typeof (entry as OfflineMutation).mutationId === 'string' &&
        typeof (entry as OfflineMutation).clipId === 'string' &&
        typeof (entry as OfflineMutation).kind === 'string',
    );
    return new OfflineMutationQueue(valid, options);
  }

  toJSON(): OfflineMutation[] {
    return this.items.map((item) => ({ ...item }));
  }

  size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
  }

  list(): readonly OfflineMutation[] {
    return this.items;
  }

  getReady(now: number = Date.now()): OfflineMutation[] {
    return this.items.filter((item) => item.nextRetryAt <= now);
  }

  enqueueCreate(
    clipId: string,
    payload: CreateClipRequest,
    now: number = Date.now(),
  ): OfflineMutation {
    const mutation: OfflineMutation = {
      mutationId: this.idGenerator(),
      kind: 'create',
      clipId,
      payload: { ...payload, id: payload.id ?? clipId },
      createdAt: now,
      attempts: 0,
      nextRetryAt: now,
    };
    this.items.push(mutation);
    return mutation;
  }

  enqueuePatch(
    clipId: string,
    payload: PatchClipRequest,
    now: number = Date.now(),
  ): OfflineMutation {
    // If an un-synced create for this clip exists, merge the patch directly into it.
    const pendingCreate = this.items.find(
      (item): item is Extract<OfflineMutation, { kind: 'create' }> =>
        item.kind === 'create' && item.clipId === clipId,
    );
    if (pendingCreate) {
      pendingCreate.payload = {
        ...pendingCreate.payload,
        ...(payload.encPayload !== undefined
          ? { encPayload: payload.encPayload }
          : {}),
        ...(payload.dedupHmac !== undefined
          ? { dedupHmac: payload.dedupHmac }
          : {}),
        ...(payload.pinned !== undefined ? { pinned: payload.pinned } : {}),
        ...(payload.ttlMs !== undefined ? { ttlMs: payload.ttlMs } : {}),
      };
      return pendingCreate;
    }

    // Coalesce with an existing pending patch for the same clip.
    const pendingPatch = this.items.find(
      (item): item is Extract<OfflineMutation, { kind: 'patch' }> =>
        item.kind === 'patch' && item.clipId === clipId,
    );
    if (pendingPatch) {
      pendingPatch.payload = { ...pendingPatch.payload, ...payload };
      pendingPatch.nextRetryAt = Math.min(pendingPatch.nextRetryAt, now);
      return pendingPatch;
    }

    const mutation: OfflineMutation = {
      mutationId: this.idGenerator(),
      kind: 'patch',
      clipId,
      payload: { ...payload },
      createdAt: now,
      attempts: 0,
      nextRetryAt: now,
    };
    this.items.push(mutation);
    return mutation;
  }

  enqueueDelete(clipId: string, now: number = Date.now()): OfflineMutation | null {
    // If this clip was only created locally and never reached the server, cancel it cleanly.
    const createIdx = this.items.findIndex(
      (item) => item.kind === 'create' && item.clipId === clipId,
    );
    if (createIdx !== -1) {
      this.items = this.items.filter((item) => item.clipId !== clipId);
      return null;
    }

    // Drop pending patches for this clip before queueing delete.
    this.items = this.items.filter(
      (item) => !(item.clipId === clipId && item.kind === 'patch'),
    );

    const existingDelete = this.items.find(
      (item) => item.kind === 'delete' && item.clipId === clipId,
    );
    if (existingDelete) {
      return existingDelete;
    }

    const mutation: OfflineMutation = {
      mutationId: this.idGenerator(),
      kind: 'delete',
      clipId,
      createdAt: now,
      attempts: 0,
      nextRetryAt: now,
    };
    this.items.push(mutation);
    return mutation;
  }

  enqueueConsume(clipId: string, now: number = Date.now()): OfflineMutation {
    const existing = this.items.find(
      (item) => item.kind === 'consume' && item.clipId === clipId,
    );
    if (existing) {
      return existing;
    }
    const mutation: OfflineMutation = {
      mutationId: this.idGenerator(),
      kind: 'consume',
      clipId,
      createdAt: now,
      attempts: 0,
      nextRetryAt: now,
    };
    this.items.push(mutation);
    return mutation;
  }

  /**
   * Rewrites queued mutations referencing `localClipId` to `existingClipId`
   * after the server deduplicates a `create` onto an existing clip row.
   */
  reconcileDeduplicatedId(localClipId: string, existingClipId: string): void {
    if (localClipId === existingClipId) return;
    for (const item of this.items) {
      if (item.clipId === localClipId) {
        item.clipId = existingClipId;
        if (item.kind === 'create') {
          item.payload = { ...item.payload, id: existingClipId };
        }
      }
    }
  }

  async flush(
    executor: MutationExecutor,
    options: QueueFlushOptions = {},
  ): Promise<QueueFlushResult> {
    const now = options.now ?? Date.now();
    let succeeded = 0;
    const deduplicated: DeduplicationReconciliation[] = [];
    const retried: OfflineMutation[] = [];
    const dropped: Array<{ mutation: OfflineMutation; error: Error }> = [];

    // Snapshot IDs ready at the start of flush so newly scheduled retries wait for next cycle.
    const readyIds = new Set(
      this.items
        .filter((item) => item.nextRetryAt <= now)
        .map((item) => item.mutationId),
    );

    while (readyIds.size > 0) {
      const next = this.items.find((item) => readyIds.has(item.mutationId));
      if (!next) break;
      readyIds.delete(next.mutationId);

      try {
        if (next.kind === 'create') {
          const res = await executor.createClip(next.payload);
          this.removeById(next.mutationId);
          if (res.deduplicated && res.clip.id !== next.clipId) {
            this.reconcileDeduplicatedId(next.clipId, res.clip.id);
            const info: DeduplicationReconciliation = {
              localClipId: next.clipId,
              existingClip: res.clip,
            };
            deduplicated.push(info);
            options.onDeduplicated?.(info);
          }
          succeeded += 1;
          options.onSynced?.(next);
        } else if (next.kind === 'patch') {
          await executor.patchClip(next.clipId, next.payload);
          this.removeById(next.mutationId);
          succeeded += 1;
          options.onSynced?.(next);
        } else if (next.kind === 'delete') {
          await executor.deleteClip(next.clipId);
          this.removeById(next.mutationId);
          succeeded += 1;
          options.onSynced?.(next);
        } else if (next.kind === 'consume') {
          const res = await executor.consumeClip(next.clipId);
          this.removeById(next.mutationId);
          succeeded += 1;
          options.onConsumed?.(next.clipId, res);
          options.onSynced?.(next);
        }
      } catch (rawErr) {
        const error =
          rawErr instanceof Error ? rawErr : new Error(String(rawErr));
        next.attempts += 1;
        next.lastError = error.message;

        if (isPermanentError(rawErr) || next.attempts >= this.maxAttempts) {
          this.removeById(next.mutationId);
          dropped.push({ mutation: next, error });
        } else {
          const backoff = Math.min(
            this.maxBackoffMs,
            this.baseBackoffMs * Math.pow(2, next.attempts - 1),
          );
          next.nextRetryAt = now + backoff;
          retried.push(next);
        }
      }
    }

    return {
      succeeded,
      deduplicated,
      retried,
      dropped,
      remaining: this.items.length,
    };
  }

  private removeById(mutationId: string): void {
    this.items = this.items.filter((item) => item.mutationId !== mutationId);
  }
}
