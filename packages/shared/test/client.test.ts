import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  WS_CLOSE_REVOKED,
  XclipApiClient,
  XclipApiError,
  XclipRealtimeClient,
  type FetchLike,
  type SyncEvent,
  type WebSocketLike,
} from '../src/index';

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

describe('XclipApiClient', () => {
  it('calls REST endpoints with exact paths, bearer token, and query params', async () => {
    const calls: Array<{ url: string; method?: string; headers?: Record<string, string> }> = [];
    const mockFetch: FetchLike = async (url, init) => {
      calls.push({ url, method: init?.method, headers: init?.headers });
      if (url.endsWith('/api/v1/health')) {
        return jsonResponse({
          ok: true,
          singleTenant: true,
          storage: { usedBytes: 128, maxBytes: 5368709120 },
        });
      }
      if (url.includes('/clips?since=1234')) {
        return jsonResponse({
          clips: [],
          tombstones: [],
          serverTime: 5000,
          settings: { defaultTtlMs: 604800000 },
        });
      }
      if (url.includes('/blobs/clip-1/thumb') && init?.method === 'PUT') {
        return jsonResponse({
          ok: true,
          clipId: 'clip-1',
          variant: 'thumb',
          size: 32,
          blobReady: true,
        });
      }
      if (url.includes('/blobs/clip-1/thumb') && init?.method === 'GET') {
        const buf = new Uint8Array([1, 2, 3, 4]).buffer;
        return {
          ok: true,
          status: 200,
          text: async () => '',
          arrayBuffer: async () => buf,
        };
      }
      return jsonResponse({ error: 'INVALID_CODE', attemptsLeft: 2 }, 403);
    };

    const client = new XclipApiClient({
      serverUrl: 'https://xclip.lol/',
      vaultId: 'vault123',
      deviceToken: 'tok-abc',
      fetchImpl: mockFetch,
    });

    const health = await client.health();
    expect(health.ok).toBe(true);

    const list = await client.listClips(1234);
    expect(list.serverTime).toBe(5000);
    expect(calls[1]?.headers?.Authorization).toBe('Bearer tok-abc');

    const upload = await client.uploadBlob('clip-1', 'thumb', new Uint8Array(32));
    expect(upload.blobReady).toBe(true);

    const downloaded = await client.downloadBlob('clip-1', 'thumb');
    expect(downloaded).toEqual(new Uint8Array([1, 2, 3, 4]));

    await expect(
      client.claimPairing('abcd', { claimVerifierB64: 'xyz' }),
    ).rejects.toMatchObject({
      name: 'XclipApiError',
      status: 403,
      code: 'INVALID_CODE',
      attemptsLeft: 2,
    });
  });

  it('triggers onUnauthorized when authenticated endpoint returns 401', async () => {
    const onUnauthorized = vi.fn();
    const client = new XclipApiClient({
      serverUrl: 'https://xclip.lol',
      vaultId: 'v1',
      deviceToken: 'expired',
      onUnauthorized,
      fetchImpl: async () => jsonResponse({ error: 'UNAUTHORIZED' }, 401),
    });

    await expect(client.listDevices()).rejects.toBeInstanceOf(XclipApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
});

class MockWebSocket implements WebSocketLike {
  readyState = 0;
  sent: string[] = [];
  closedWith: { code?: number; reason?: string } | null = null;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith = { code, reason };
    this.onclose?.({ code: code ?? 1000, reason });
  }

  triggerOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  triggerMessage(data: unknown): void {
    this.onmessage?.({ data });
  }

  triggerClose(code: number, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

describe('XclipRealtimeClient', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('connects via ws-ticket, sends 25s ping/pong keepalives, dispatches events, reconnects, and stops on 4001 revoke', async () => {
    vi.useFakeTimers();
    const sockets: MockWebSocket[] = [];
    const events: SyncEvent[] = [];
    const statuses: string[] = [];
    const onRevoked = vi.fn();
    const onReconnected = vi.fn();

    const rt = new XclipRealtimeClient({
      api: {
        createWsTicket: vi.fn(async () => ({
          ticket: `tkt-${sockets.length + 1}`,
          expiresAt: Date.now() + 30_000,
        })),
      },
      serverUrl: 'https://xclip.lol',
      vaultId: 'vault-abc',
      onEvent: (ev) => events.push(ev),
      onStatusChange: (s) => statuses.push(s),
      onRevoked,
      onReconnected,
      pingIntervalMs: 25_000,
      baseBackoffMs: 1_000,
      webSocketFactory: (url) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    rt.connect();
    await vi.advanceTimersByTimeAsync(0);

    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.url).toBe(
      'wss://xclip.lol/ws/v1/vault/vault-abc?ticket=tkt-1',
    );

    sockets[0]?.triggerOpen();
    expect(rt.getStatus()).toBe('connected');

    // Keepalive ping/pong
    await vi.advanceTimersByTimeAsync(25_000);
    expect(sockets[0]?.sent).toEqual(['ping']);
    sockets[0]?.triggerMessage('pong');

    // Event dispatch
    sockets[0]?.triggerMessage(
      JSON.stringify({
        type: 'clip.deleted',
        id: 'c1',
        deletedAt: 999,
        reason: 'burned',
      }),
    );
    expect(events).toEqual([
      { type: 'clip.deleted', id: 'c1', deletedAt: 999, reason: 'burned' },
    ]);

    // Unexpected close triggers reconnect with 1s backoff
    sockets[0]?.triggerClose(1006, 'NETWORK');
    expect(rt.getStatus()).toBe('reconnecting');

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    sockets[1]?.triggerOpen();
    expect(onReconnected).toHaveBeenCalledTimes(1);

    // 4001 device revoked stops reconnecting permanently
    sockets[1]?.triggerClose(WS_CLOSE_REVOKED, 'DEVICE_REVOKED');
    expect(rt.getStatus()).toBe('revoked');
    expect(onRevoked).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(2);
    expect(statuses).toContain('revoked');
  });
});
