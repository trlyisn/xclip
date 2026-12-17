import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyncEvent, WireClip } from '@xclip/shared';
import { createApp } from '../src/index.js';
import { createTestEnv, type MockWebSocket } from './helpers/mock-cf.js';

const VAULT_ID = 'deadbeefdeadbeefdeadbeefdeadbeef';
const AUTH_SECRET = 'vault-do-auth-secret-0123456789abcdef';

async function register(
  app: ReturnType<typeof createApp>,
  env: ReturnType<typeof createTestEnv>['env'],
  name: string,
  platform = 'web',
  authSecret = AUTH_SECRET,
) {
  const res = await app.request(
    `/api/v1/vault/${VAULT_ID}/devices/register`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authSecret, name, platform }),
    },
    env,
  );
  return res;
}

async function connectWs(
  app: ReturnType<typeof createApp>,
  env: ReturnType<typeof createTestEnv>['env'],
  deviceToken: string,
) {
  const ticketRes = await app.request(
    `/api/v1/vault/${VAULT_ID}/ws-ticket`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${deviceToken}` },
    },
    env,
  );
  expect(ticketRes.status).toBe(200);
  const { ticket } = (await ticketRes.json()) as { ticket: string };

  const wsRes = (await app.request(
    `/ws/v1/vault/${VAULT_ID}?ticket=${encodeURIComponent(ticket)}`,
    {
      method: 'GET',
      headers: { Upgrade: 'websocket' },
    },
    env,
  )) as Response & { webSocket?: MockWebSocket };
  expect(wsRes.status).toBe(101);
  expect(wsRes.webSocket).toBeDefined();
  return { ticket, clientWs: wsRes.webSocket! };
}

function parseEvents(ws: MockWebSocket): SyncEvent[] {
  return ws.sentMessages
    .filter((m): m is string => typeof m === 'string' && m.startsWith('{'))
    .map((m) => JSON.parse(m) as SyncEvent);
}

describe('VaultDurableObject — SQLite, Dedup, Burn, Cap, WS Revoke & Alarms', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('enforces constant-time authSecret check and configures ping/pong auto-response', async () => {
    const { env, vaultNs } = createTestEnv();
    const app = createApp();

    const first = await register(app, env, 'Desktop');
    expect(first.status).toBe(201);

    // Wrong authSecret on existing vault fails with 401
    const wrong = await register(app, env, 'Attacker', 'web', 'wrong-secret-0123456789abcdef');
    expect(wrong.status).toBe(401);

    // Hibernatable WS auto-response configured for ping -> pong
    const entry = vaultNs.getEntry(VAULT_ID);
    expect(entry.state.autoResponsePair).toEqual({ request: 'ping', response: 'pong' });
  });

  it('performs AAD-safe auto-dedup (never overwrites encPayload) and skips pinned/burn/image clips', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T12:00:00.000Z'));

    const { env } = createTestEnv();
    const app = createApp();
    const { deviceToken } = (await (await register(app, env, 'Desktop')).json()) as {
      deviceToken: string;
    };
    const { clientWs } = await connectWs(app, env, deviceToken);

    // Create initial unpinned text clip with dedupHmac
    const c1 = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'clip_orig',
          kind: 'text',
          encPayload: 'v1.origIv.origCiphertextBoundToClipOrig',
          dedupHmac: 'hmac_hello_world',
        }),
      },
      env,
    );
    expect(c1.status).toBe(201);
    const body1 = (await c1.json()) as { clip: WireClip; deduplicated: boolean };
    expect(body1.deduplicated).toBe(false);

    vi.advanceTimersByTime(60_000);

    // Send duplicate with DIFFERENT id & DIFFERENT encPayload -> MUST NOT overwrite encPayload!
    const c2 = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'clip_new_id',
          kind: 'text',
          encPayload: 'v1.newIv.ciphertextBoundToWrongAad',
          dedupHmac: 'hmac_hello_world',
        }),
      },
      env,
    );
    expect(c2.status).toBe(200);
    const body2 = (await c2.json()) as { clip: WireClip; deduplicated: boolean };
    expect(body2.deduplicated).toBe(true);
    expect(body2.clip.id).toBe('clip_orig');
    expect(body2.clip.encPayload).toBe('v1.origIv.origCiphertextBoundToClipOrig');
    expect(body2.clip.updatedAt).toBeGreaterThan(body1.clip.updatedAt);
    expect(body2.clip.expiresAt).toBeGreaterThan(body1.clip.expiresAt!);

    // Verify WS broadcast clip.updated for dedup
    const events = parseEvents(clientWs);
    expect(events.some((e) => e.type === 'clip.updated' && e.clip.id === 'clip_orig')).toBe(true);

    // Pinned clip with same dedupHmac creates a separate clip (no dedup!)
    const pinnedRes = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'clip_pinned',
          kind: 'text',
          encPayload: 'v1.pinIv.pinCiphertext',
          dedupHmac: 'hmac_hello_world',
          pinned: true,
        }),
      },
      env,
    );
    expect(pinnedRes.status).toBe(201);
    const pinnedBody = (await pinnedRes.json()) as { clip: WireClip; deduplicated: boolean };
    expect(pinnedBody.deduplicated).toBe(false);
    expect(pinnedBody.clip.expiresAt).toBeNull();

    // Burn clip with same dedupHmac also creates a separate sealed clip
    const burnRes = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'clip_burn_dedup',
          kind: 'text',
          encPayload: 'v1.burnIv.secret',
          dedupHmac: 'hmac_hello_world',
          burnAfterCopy: true,
        }),
      },
      env,
    );
    expect(burnRes.status).toBe(201);
  });

  it('implements true atomic sealed burn-after-paste clips (text-only, 15m TTL cap, 410 on second consume)', async () => {
    vi.useFakeTimers();
    const start = new Date('2026-12-16T12:00:00.000Z').getTime();
    vi.setSystemTime(start);

    const { env } = createTestEnv();
    const app = createApp();
    const { deviceToken } = (await (await register(app, env, 'Desktop')).json()) as {
      deviceToken: string;
    };
    const { clientWs } = await connectWs(app, env, deviceToken);

    // Reject burn-after-paste on image clips
    const badImg = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          kind: 'image',
          encPayload: 'v1.iv.img',
          burnAfterCopy: true,
        }),
      },
      env,
    );
    expect(badImg.status).toBe(400);

    // Create burn text clip with excessive ttlMs (24h) -> clamped to 15m safety cap!
    const createRes = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'burn_1',
          kind: 'text',
          encPayload: 'v1.iv.super-secret-password',
          burnAfterCopy: true,
          ttlMs: 86_400_000,
        }),
      },
      env,
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { clip: WireClip };
    expect(created.clip.encPayload).toBeNull();
    expect(created.clip.sealed).toBe(true);
    expect(created.clip.expiresAt).toBe(start + 15 * 60 * 1000);

    // GET /clips MUST return encPayload: null, sealed: true
    const listRes = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      { headers: { Authorization: `Bearer ${deviceToken}` } },
      env,
    );
    const listed = (await listRes.json()) as { clips: WireClip[] };
    expect(listed.clips).toHaveLength(1);
    expect(listed.clips[0]!.encPayload).toBeNull();
    expect(listed.clips[0]!.sealed).toBe(true);

    // WS clip.created MUST also have encPayload: null, sealed: true
    const createdEvent = parseEvents(clientWs).find((e) => e.type === 'clip.created');
    expect(createdEvent).toBeDefined();
    if (createdEvent?.type === 'clip.created') {
      expect(createdEvent.clip.encPayload).toBeNull();
      expect(createdEvent.clip.sealed).toBe(true);
    }

    // Consume #1 returns ciphertext atomically and broadcasts clip.deleted reason: burned
    const consume1 = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips/burn_1/consume`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${deviceToken}` },
      },
      env,
    );
    expect(consume1.status).toBe(200);
    expect(await consume1.json()).toEqual({
      id: 'burn_1',
      encPayload: 'v1.iv.super-secret-password',
    });

    const burnedEvent = parseEvents(clientWs).find(
      (e) => e.type === 'clip.deleted' && e.id === 'burn_1',
    );
    expect(burnedEvent).toMatchObject({
      type: 'clip.deleted',
      id: 'burn_1',
      reason: 'burned',
    });

    // Consume #2 immediately returns 410 Gone
    const consume2 = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips/burn_1/consume`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${deviceToken}` },
      },
      env,
    );
    expect(consume2.status).toBe(410);
  });

  it('closes revoked device WebSockets with code 4001 and invalidates its token', async () => {
    const { env } = createTestEnv();
    const app = createApp();

    const d1 = (await (await register(app, env, 'Desktop', 'web')).json()) as {
      device: { id: string };
      deviceToken: string;
    };
    const d2 = (await (await register(app, env, 'iPhone', 'ios')).json()) as {
      device: { id: string };
      deviceToken: string;
    };

    const ws1 = await connectWs(app, env, d1.deviceToken);
    const ws2 = await connectWs(app, env, d2.deviceToken);

    // Single-use WS ticket cannot be reused
    const reuseRes = await app.request(
      `/ws/v1/vault/${VAULT_ID}?ticket=${encodeURIComponent(ws2.ticket)}`,
      { method: 'GET', headers: { Upgrade: 'websocket' } },
      env,
    );
    expect(reuseRes.status).toBe(401);

    // Desktop revokes iPhone
    const revokeRes = await app.request(
      `/api/v1/vault/${VAULT_ID}/devices/${d2.device.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${d1.deviceToken}` },
      },
      env,
    );
    expect(revokeRes.status).toBe(200);

    // iPhone WebSocket closed with 4001 DEVICE_REVOKED; Desktop stays open and receives device.revoked
    expect(ws2.clientWs.closedInfo).toEqual({ code: 4001, reason: 'DEVICE_REVOKED' });
    expect(ws1.clientWs.readyState).toBe(1);
    expect(
      parseEvents(ws1.clientWs).some(
        (e) => e.type === 'device.revoked' && e.deviceId === d2.device.id,
      ),
    ).toBe(true);

    // Revoked iPhone token immediately fails REST calls with 401
    const denied = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      { headers: { Authorization: `Bearer ${d2.deviceToken}` } },
      env,
    );
    expect(denied.status).toBe(401);
  });

  it('enforces 200 unpinned clip cap while preserving pinned clips and cleaning up blobs', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T12:00:00.000Z'));

    const { env, blobs } = createTestEnv();
    const app = createApp();
    const { deviceToken } = (await (await register(app, env, 'Desktop')).json()) as {
      deviceToken: string;
    };

    // Create 2 pinned clips
    for (let i = 0; i < 2; i++) {
      await app.request(
        `/api/v1/vault/${VAULT_ID}/clips`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${deviceToken}`,
          },
          body: JSON.stringify({
            id: `pin_${i}`,
            kind: 'text',
            encPayload: `v1.iv.pin_${i}`,
            pinned: true,
          }),
        },
        env,
      );
    }

    // Create oldest unpinned image clip with uploaded blob (should be pruned!)
    await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'unpinned_0',
          kind: 'image',
          encPayload: 'v1.iv.img0',
          hasBlob: true,
        }),
      },
      env,
    );
    const putRes = await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/unpinned_0/full`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': '40',
        },
        body: new Uint8Array(40).fill(5),
      },
      env,
    );
    expect(putRes.status).toBe(200);
    expect(blobs.objects.size).toBe(1);

    // Insert 201 more unpinned clips so total unpinned would be 202 -> oldest 2 pruned
    for (let i = 1; i <= 201; i++) {
      vi.advanceTimersByTime(10);
      await app.request(
        `/api/v1/vault/${VAULT_ID}/clips`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${deviceToken}`,
          },
          body: JSON.stringify({
            id: `unpinned_${i}`,
            kind: 'text',
            encPayload: `v1.iv.u_${i}`,
          }),
        },
        env,
      );
    }

    const listRes = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips?limit=300`,
      { headers: { Authorization: `Bearer ${deviceToken}` } },
      env,
    );
    const { clips } = (await listRes.json()) as { clips: WireClip[] };
    const pinnedCount = clips.filter((c) => c.pinned).length;
    const unpinnedCount = clips.filter((c) => !c.pinned).length;
    expect(pinnedCount).toBe(2);
    expect(unpinnedCount).toBe(200);
    expect(clips.some((c) => c.id === 'unpinned_0')).toBe(false);
    expect(clips.some((c) => c.id === 'unpinned_1')).toBe(false);
    expect(clips.some((c) => c.id === 'unpinned_201')).toBe(true);

    // Oldest image clip's R2 object was deleted & quota freed back to 0!
    expect(blobs.objects.size).toBe(0);
    const storage = (await (
      await app.request(
        `/api/v1/vault/${VAULT_ID}/storage`,
        { method: 'GET', headers: { Authorization: `Bearer ${deviceToken}` } },
        env,
      )
    ).json()) as { usedBytes: number };
    expect(storage.usedBytes).toBe(0);
  });

  it('purges expired clips, orphaned pending_blobs, expired tickets & old tombstones in alarm() with 500-key R2 batching', async () => {
    vi.useFakeTimers();
    const t0 = new Date('2026-12-16T12:00:00.000Z').getTime();
    vi.setSystemTime(t0);

    const { env, vaultNs, blobs } = createTestEnv();
    const app = createApp();
    const { deviceToken } = (await (await register(app, env, 'Desktop')).json()) as {
      deviceToken: string;
    };
    const { clientWs } = await connectWs(app, env, deviceToken);

    // 1. Create an orphaned pending_blob image clip (never uploads blob -> GC after 10m!)
    await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'orphan_img',
          kind: 'image',
          encPayload: 'v1.iv.orphan',
          hasBlob: true,
        }),
      },
      env,
    );

    // 2. Create a short-TTL image clip with uploaded blob
    await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'exp_img',
          kind: 'image',
          encPayload: 'v1.iv.exp',
          hasBlob: true,
          ttlMs: 120_000,
        }),
      },
      env,
    );
    await app.request(
      `/api/v1/vault/${VAULT_ID}/blobs/exp_img/full`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Length': '64',
        },
        body: new Uint8Array(64).fill(3),
      },
      env,
    );

    // 3. Create an unused ws-ticket (expires in 60s)
    await app.request(
      `/api/v1/vault/${VAULT_ID}/ws-ticket`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${deviceToken}` },
      },
      env,
    );

    // 4. Create a long-lived clip that should survive and keep alarm scheduled
    await app.request(
      `/api/v1/vault/${VAULT_ID}/clips`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({
          id: 'survivor',
          kind: 'text',
          encPayload: 'v1.iv.alive',
          ttlMs: 3_600_000,
        }),
      },
      env,
    );

    const entry = vaultNs.getEntry(VAULT_ID);

    // Advance 11 minutes (past 60s ticket, 2m exp_img, and 10m orphan_img) and run alarm()
    vi.advanceTimersByTime(11 * 60 * 1000);
    await entry.instance.alarm();

    const listRes = await app.request(
      `/api/v1/vault/${VAULT_ID}/clips?since=${t0 - 1}`,
      { headers: { Authorization: `Bearer ${deviceToken}` } },
      env,
    );
    const listData = (await listRes.json()) as {
      clips: WireClip[];
      tombstones: Array<{ clipId: string }>;
    };
    expect(listData.clips.map((c) => c.id)).toEqual(['survivor']);
    expect(listData.tombstones.map((t) => t.clipId).sort()).toEqual(['exp_img', 'orphan_img']);

    // R2 objects were deleted in a SINGLE batched delete call and quota freed to 0
    expect(blobs.objects.size).toBe(0);
    expect(blobs.deleteCalls.length).toBe(1);
    expect(Array.isArray(blobs.deleteCalls[0])).toBe(true);

    const storage = (await (
      await app.request(
        `/api/v1/vault/${VAULT_ID}/storage`,
        { method: 'GET', headers: { Authorization: `Bearer ${deviceToken}` } },
        env,
      )
    ).json()) as { usedBytes: number };
    expect(storage.usedBytes).toBe(0);

    // Broadcasted clips.purged to connected WS
    const purgedEvt = parseEvents(clientWs).find((e) => e.type === 'clips.purged');
    expect(purgedEvt).toBeDefined();
    if (purgedEvt?.type === 'clips.purged') {
      expect(purgedEvt.ids.sort()).toEqual(['exp_img', 'orphan_img']);
      expect(typeof purgedEvt.purgedAt).toBe('number');
    }

    // Alarm remains scheduled for survivor
    expect(entry.state.alarmAt).toBe(t0 + 3_600_000);

    // Advance 31 days and fire alarm(): survivor + old tombstones all wiped, alarm cleared!
    vi.advanceTimersByTime(31 * 24 * 60 * 60 * 1000);
    await entry.instance.alarm();

    const remainingTombstones = entry.state.sql
      .exec('SELECT clip_id FROM tombstones')
      .toArray();
    // 'survivor' was just deleted right now so its tombstone stays for 30d; exp_img & orphan_img tombstones were purged!
    expect(remainingTombstones.map((r) => r.clip_id)).toEqual(['survivor']);
  });
});
