import { describe, expect, it, vi } from 'vitest';

import {
  OfflineMutationQueue,
  XclipApiError,
  type MutationExecutor,
  type WireClip,
} from '../src/index';

function makeWireClip(id: string): WireClip {
  return {
    id,
    kind: 'text',
    encPayload: 'v1.iv.ct',
    pinned: false,
    burnAfterCopy: false,
    hasBlob: false,
    blobReady: false,
    blobSize: null,
    thumbSize: null,
    deviceId: 'dev-1',
    createdAt: 1_000,
    updatedAt: 2_000,
    expiresAt: 10_000,
  };
}

describe('OfflineMutationQueue', () => {
  it('coalesces patch into pending create and cancels delete of unsynced create', () => {
    const queue = new OfflineMutationQueue();
    queue.enqueueCreate(
      'local-1',
      { kind: 'text', encPayload: 'v1.a.b', pinned: false },
      100,
    );
    queue.enqueuePatch('local-1', { pinned: true }, 110);

    expect(queue.size()).toBe(1);
    const first = queue.list()[0];
    expect(first?.kind).toBe('create');
    if (first?.kind === 'create') {
      expect(first.payload.pinned).toBe(true);
    }

    const delResult = queue.enqueueDelete('local-1', 120);
    expect(delResult).toBeNull();
    expect(queue.size()).toBe(0);
  });

  it('reconciles deduplicated clip IDs for subsequent queued mutations', async () => {
    const queue = new OfflineMutationQueue();
    queue.enqueueCreate(
      'local-temp',
      { kind: 'text', encPayload: 'v1.a.b', dedupHmac: 'hmac-1' },
      100,
    );
    // Simulate a patch queued after another mutation or created separately
    const serialized = queue.toJSON();
    serialized.push({
      mutationId: 'mut-patch-after-create',
      kind: 'patch',
      clipId: 'local-temp',
      payload: { pinned: true },
      createdAt: 105,
      attempts: 0,
      nextRetryAt: 105,
    });
    const hydrated = OfflineMutationQueue.fromJSON(serialized);

    const existing = makeWireClip('server-existing-42');
    const patchedIds: string[] = [];
    const onDeduplicated = vi.fn();

    const executor: MutationExecutor = {
      createClip: vi.fn(async () => ({ clip: existing, deduplicated: true })),
      patchClip: vi.fn(async (clipId) => {
        patchedIds.push(clipId);
        return { clip: { ...existing, pinned: true } };
      }),
      deleteClip: vi.fn(async (id) => ({ deleted: true as const, id, deletedAt: 200 })),
      consumeClip: vi.fn(async (id) => ({ id, encPayload: 'v1.a.b' })),
    };

    const result = await hydrated.flush(executor, {
      now: 200,
      onDeduplicated,
    });

    expect(result.succeeded).toBe(2);
    expect(result.remaining).toBe(0);
    expect(result.deduplicated).toEqual([
      { localClipId: 'local-temp', existingClip: existing },
    ]);
    expect(onDeduplicated).toHaveBeenCalledWith({
      localClipId: 'local-temp',
      existingClip: existing,
    });
    expect(patchedIds).toEqual(['server-existing-42']);
  });

  it('applies exponential backoff on transient failures and drops permanent 4xx errors', async () => {
    const queue = new OfflineMutationQueue([], {
      baseBackoffMs: 1_000,
      maxBackoffMs: 10_000,
    });
    queue.enqueueDelete('gone-clip', 100);
    queue.enqueueConsume('flaky-clip', 100);

    const executor: MutationExecutor = {
      createClip: vi.fn(async () => ({ clip: makeWireClip('x'), deduplicated: false })),
      patchClip: vi.fn(async () => ({ clip: makeWireClip('x') })),
      deleteClip: vi.fn(async () => {
        throw new XclipApiError('Not Found', 404, { code: 'NOT_FOUND' });
      }),
      consumeClip: vi.fn(async () => {
        throw new XclipApiError('Service Unavailable', 503);
      }),
    };

    const res1 = await queue.flush(executor, { now: 1_000 });
    expect(res1.dropped).toHaveLength(1);
    expect(res1.dropped[0]?.mutation.clipId).toBe('gone-clip');
    expect(res1.retried).toHaveLength(1);
    expect(res1.retried[0]?.attempts).toBe(1);
    expect(res1.retried[0]?.nextRetryAt).toBe(2_000);
    expect(res1.remaining).toBe(1);

    // Before backoff expires, nothing runs
    const resEarly = await queue.flush(executor, { now: 1_500 });
    expect(resEarly.retried).toHaveLength(0);
    expect(resEarly.remaining).toBe(1);

    // Second transient failure doubles backoff (2000ms)
    const res2 = await queue.flush(executor, { now: 2_000 });
    expect(res2.retried[0]?.attempts).toBe(2);
    expect(res2.retried[0]?.nextRetryAt).toBe(4_000);
  });
});
