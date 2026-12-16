import { DatabaseSync } from 'node:sqlite';
import { PairingDurableObject } from '../../src/pairing-do.js';
import { RegistryDurableObject } from '../../src/registry-do.js';
import { VaultDurableObject } from '../../src/vault-do.js';
import type { Env } from '../../src/env.js';

export class MockWebSocket {
  public readyState = 1;
  public readonly sentMessages: Array<string | ArrayBuffer> = [];
  public closedInfo: { code?: number; reason?: string } | null = null;
  private attachment: unknown = null;
  public peer: MockWebSocket | null = null;

  send(data: string | ArrayBuffer): void {
    if (this.readyState !== 1) {
      throw new Error('WebSocket is closed');
    }
    this.sentMessages.push(data);
    if (this.peer && this.peer.readyState === 1) {
      this.peer.sentMessages.push(data);
    }
  }

  close(code?: number, reason?: string): void {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.closedInfo = { code, reason };
    if (this.peer && this.peer.readyState !== 3) {
      this.peer.readyState = 3;
      this.peer.closedInfo = { code, reason };
    }
  }

  accept(): void {
    this.readyState = 1;
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.attachment);
  }
}

export class MockWebSocketPair {
  public readonly 0: MockWebSocket;
  public readonly 1: MockWebSocket;

  constructor() {
    const client = new MockWebSocket();
    const server = new MockWebSocket();
    client.peer = server;
    server.peer = client;
    this[0] = client;
    this[1] = server;
  }
}

export class MockWebSocketRequestResponsePair {
  constructor(
    public readonly request: string,
    public readonly response: string,
  ) {}
}

export class MockFixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(expectedLength: number) {
    let seen = 0;
    super({
      transform(chunk, controller) {
        const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        seen += bytes.byteLength;
        if (seen > expectedLength) {
          throw new TypeError(
            `FixedLengthStream overflow: received ${seen} bytes, expected ${expectedLength}`,
          );
        }
        controller.enqueue(bytes);
      },
      flush() {
        if (seen !== expectedLength) {
          throw new TypeError(
            `FixedLengthStream underflow: received ${seen} bytes, expected ${expectedLength}`,
          );
        }
      },
    });
  }
}

let globalsInstalled = false;

export function installCfGlobals(): void {
  if (globalsInstalled) {
    return;
  }
  globalsInstalled = true;

  const g = globalThis as Record<string, unknown>;
  g.WebSocketPair = MockWebSocketPair;
  g.WebSocketRequestResponsePair = MockWebSocketRequestResponsePair;
  g.FixedLengthStream = MockFixedLengthStream;

  // Node's Undici Response rejects status 101; wrap it for Workers WebSocket upgrade responses.
  const NativeResponse = globalThis.Response;
  class WorkersCompatResponse extends NativeResponse {
    public readonly webSocket: WebSocket | null;
    private readonly customStatus?: number;

    constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: WebSocket }) {
      if (init && init.status === 101) {
        super(null, { ...init, status: 200 });
        this.customStatus = 101;
        this.webSocket = init.webSocket ?? null;
      } else {
        super(body, init);
        this.webSocket = null;
      }
    }

    override get status(): number {
      return this.customStatus ?? super.status;
    }
  }
  g.Response = WorkersCompatResponse;
}

class MockSqlStorage {
  private readonly db: DatabaseSync;

  constructor() {
    this.db = new DatabaseSync(':memory:');
  }

  exec(query: string, ...bindings: unknown[]): {
    toArray: () => Record<string, unknown>[];
    one: () => Record<string, unknown>;
    rowsRead: number;
    rowsWritten: number;
    [Symbol.iterator]: () => Iterator<Record<string, unknown>>;
  } {
    const trimmed = query.trim();
    const isMultiStatement =
      bindings.length === 0 && trimmed.replace(/;+$/, '').includes(';');

    let rows: Record<string, unknown>[] = [];
    if (isMultiStatement) {
      this.db.exec(trimmed);
    } else {
      const stmt = this.db.prepare(trimmed);
      const rawRows = stmt.all(...bindings);
      rows = rawRows.map((r) => ({ ...r }));
    }

    return {
      toArray: () => rows,
      one: () => {
        if (rows.length === 0) {
          throw new Error('Expected at least one row');
        }
        return rows[0]!;
      },
      rowsRead: rows.length,
      rowsWritten: 0,
      [Symbol.iterator]: () => rows[Symbol.iterator](),
    };
  }
}

export class MockDurableObjectState {
  public readonly id: DurableObjectId;
  public readonly sql: MockSqlStorage;
  public readonly storage: DurableObjectStorage;
  public alarmAt: number | null = null;
  public autoResponsePair: { request: string; response: string } | null = null;
  private readonly sockets: Array<{ ws: MockWebSocket; tags: string[] }> = [];
  private initPromise: Promise<unknown> = Promise.resolve();

  constructor(name: string) {
    this.id = {
      name,
      toString: () => `do:${name}`,
      equals: (other: DurableObjectId) => other.toString() === `do:${name}`,
    } as unknown as DurableObjectId;

    this.sql = new MockSqlStorage();
    this.storage = {
      sql: this.sql,
      setAlarm: async (scheduledTime: number | Date) => {
        this.alarmAt =
          scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
      },
      getAlarm: async () => this.alarmAt,
      deleteAlarm: async () => {
        this.alarmAt = null;
      },
    } as unknown as DurableObjectStorage;
  }

  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T> {
    const next = this.initPromise.then(() => callback());
    this.initPromise = next.catch(() => {});
    return next;
  }

  async waitReady(): Promise<void> {
    await this.initPromise;
  }

  acceptWebSocket(ws: WebSocket, tags: string[] = []): void {
    const mock = ws as unknown as MockWebSocket;
    mock.accept();
    this.sockets.push({ ws: mock, tags });
  }

  getWebSockets(tag?: string): WebSocket[] {
    return this.sockets
      .filter(({ ws, tags }) => ws.readyState === 1 && (!tag || tags.includes(tag)))
      .map(({ ws }) => ws as unknown as WebSocket);
  }

  getAllAcceptedSockets(): MockWebSocket[] {
    return this.sockets.map(({ ws }) => ws);
  }

  setWebSocketAutoResponse(pair?: WebSocketRequestResponsePair): void {
    if (!pair) {
      this.autoResponsePair = null;
      return;
    }
    this.autoResponsePair = {
      request: pair.request,
      response: pair.response,
    };
  }

  getWebSocketAutoResponse(): WebSocketRequestResponsePair | null {
    if (!this.autoResponsePair) return null;
    return new MockWebSocketRequestResponsePair(
      this.autoResponsePair.request,
      this.autoResponsePair.response,
    ) as unknown as WebSocketRequestResponsePair;
  }

  waitUntil(_promise: Promise<unknown>): void {
    // no-op in tests
  }
}

type DoCtor<T> = new (ctx: DurableObjectState, env: Env) => T;

export class MockDurableObjectNamespace<
  T extends {
    fetch(req: Request): Promise<Response>;
    alarm?: (alarmInfo?: AlarmInvocationInfo) => void | Promise<void>;
  },
> {
  private readonly instances = new Map<string, { instance: T; state: MockDurableObjectState }>();

  constructor(
    private readonly Ctor: DoCtor<T>,
    private readonly getEnv: () => Env,
  ) {}

  idFromName(name: string): DurableObjectId {
    return {
      name,
      toString: () => name,
      equals: (other: DurableObjectId) => other.toString() === name,
    } as unknown as DurableObjectId;
  }

  private getOrCreate(name: string): { instance: T; state: MockDurableObjectState } {
    let entry = this.instances.get(name);
    if (!entry) {
      const state = new MockDurableObjectState(name);
      const instance = new this.Ctor(state as unknown as DurableObjectState, this.getEnv());
      entry = { instance, state };
      this.instances.set(name, entry);
    }
    return entry;
  }

  get(id: DurableObjectId): DurableObjectStub {
    const name = id.name ?? id.toString();
    const entry = this.getOrCreate(name);
    return {
      id,
      name,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        await entry.state.waitReady();
        const reqInit =
          init?.body instanceof ReadableStream
            ? ({ ...init, duplex: 'half' } as RequestInit)
            : init;
        const req = input instanceof Request ? input : new Request(String(input), reqInit);
        return entry.instance.fetch(req);
      },
    } as unknown as DurableObjectStub;
  }

  getEntry(name: string): { instance: T; state: MockDurableObjectState } {
    return this.getOrCreate(name);
  }
}

export interface StoredR2Entry {
  data: Uint8Array;
  httpMetadata?: R2HTTPMetadata;
  customMetadata?: Record<string, string>;
  httpEtag: string;
}

export class MockR2Bucket {
  public readonly objects = new Map<string, StoredR2Entry>();
  public readonly deleteCalls: Array<string | string[]> = [];

  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null,
    options?: R2PutOptions,
  ): Promise<R2Object> {
    let bytes: Uint8Array;
    if (value === null) {
      bytes = new Uint8Array(0);
    } else if (typeof value === 'string') {
      bytes = new TextEncoder().encode(value);
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value.slice(0));
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    } else {
      const reader = (value as ReadableStream<Uint8Array>).getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        const part = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        chunks.push(part);
        total += part.byteLength;
      }
      bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }

    const etag = `"etag-${key}-${bytes.byteLength}"`;
    this.objects.set(key, {
      data: bytes,
      httpMetadata: options?.httpMetadata as R2HTTPMetadata | undefined,
      customMetadata: options?.customMetadata,
      httpEtag: etag,
    });

    return {
      key,
      size: bytes.byteLength,
      httpEtag: etag,
    } as unknown as R2Object;
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const entry = this.objects.get(key);
    if (!entry) {
      return null;
    }
    const copy = new Uint8Array(entry.data);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(copy);
        controller.close();
      },
    });
    return {
      key,
      size: copy.byteLength,
      httpEtag: entry.httpEtag,
      httpMetadata: entry.httpMetadata,
      customMetadata: entry.customMetadata,
      body,
      arrayBuffer: async () => copy.buffer.slice(0),
    } as unknown as R2ObjectBody;
  }

  async delete(keys: string | string[]): Promise<void> {
    this.deleteCalls.push(Array.isArray(keys) ? [...keys] : keys);
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      this.objects.delete(k);
    }
  }
}

export interface TestHarness {
  env: Env;
  vaultNs: MockDurableObjectNamespace<VaultDurableObject>;
  pairingNs: MockDurableObjectNamespace<PairingDurableObject>;
  registryNs: MockDurableObjectNamespace<RegistryDurableObject>;
  blobs: MockR2Bucket;
  assetRequests: string[];
}

export function createTestEnv(overrides?: Partial<Env>): TestHarness {
  installCfGlobals();

  const env = {} as Env;
  const vaultNs = new MockDurableObjectNamespace(VaultDurableObject, () => env);
  const pairingNs = new MockDurableObjectNamespace(PairingDurableObject, () => env);
  const registryNs = new MockDurableObjectNamespace(RegistryDurableObject, () => env);
  const blobs = new MockR2Bucket();
  const assetRequests: string[] = [];

  const assets = {
    fetch: async (req: Request) => {
      assetRequests.push(new URL(req.url).pathname);
      return new Response('<html><body>xclip SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  } as unknown as Fetcher;

  Object.assign(env, {
    VAULT_DO: vaultNs as unknown as DurableObjectNamespace,
    PAIRING_DO: pairingNs as unknown as DurableObjectNamespace,
    REGISTRY_DO: registryNs as unknown as DurableObjectNamespace,
    BLOBS: blobs as unknown as R2Bucket,
    ASSETS: assets,
    SINGLE_TENANT: 'true',
    MAX_GLOBAL_R2_BYTES: '5368709120',
    MAX_BLOB_BYTES: '10485760',
    ...overrides,
  });

  return {
    env,
    vaultNs,
    pairingNs,
    registryNs,
    blobs,
    assetRequests,
  };
}
