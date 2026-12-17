import type {
  BlobVariant,
  CfAccessCredentials,
  ClaimPairingRequest,
  ClaimPairingResponse,
  ConsumeClipResponse,
  CreateClipRequest,
  CreateClipResponse,
  CreatePairingRequest,
  CreatePairingResponse,
  DeleteClipResponse,
  DeleteDeviceResponse,
  HealthResponse,
  ListClipsResponse,
  ListDevicesResponse,
  PairingSaltResponse,
  PatchClipRequest,
  PatchClipResponse,
  PatchSettingsRequest,
  RegisterDeviceRequest,
  RegisterDeviceResponse,
  RotateOwnerResponse,
  SettingsResponse,
  SyncEvent,
  UploadBlobResponse,
  VaultStorageStatusResponse,
  WsTicketResponse,
} from '../types';

/* -------------------------------------------------------------------------- */
/* Portable Fetch & WebSocket Interfaces                                      */
/* -------------------------------------------------------------------------- */

export interface FetchRequestInitLike {
  method?: string;
  headers?: Record<string, string>;
  body?: string | ArrayBuffer;
}

export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchLike = (
  input: string,
  init?: FetchRequestInitLike,
) => Promise<FetchResponseLike>;

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface WebSocketConnectOptions {
  headers?: Record<string, string>;
}

type WebSocketConstructorLike = new (
  url: string,
  protocols?: string | string[],
  options?: WebSocketConnectOptions,
) => WebSocketLike;

function normalizeCfAccess(
  creds?: CfAccessCredentials | null,
): CfAccessCredentials | null {
  if (!creds) return null;
  const clientId = creds.clientId.trim();
  const clientSecret = creds.clientSecret.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function buildCfAccessHeaders(
  creds?: CfAccessCredentials | null,
): Record<string, string> {
  const normalized = normalizeCfAccess(creds);
  if (!normalized) return {};
  return {
    'CF-Access-Client-Id': normalized.clientId,
    'CF-Access-Client-Secret': normalized.clientSecret,
  };
}

function isReactNativeRuntime(): boolean {
  const nav = (globalThis as { navigator?: { product?: string } }).navigator;
  return nav?.product === 'ReactNative';
}

function getDefaultFetch(): FetchLike {
  const fn = (globalThis as { fetch?: FetchLike }).fetch;
  if (typeof fn !== 'function') {
    throw new Error('Global fetch is not available');
  }
  return (input, init) => fn(input, init);
}

function createDefaultWebSocket(
  url: string,
  options?: WebSocketConnectOptions,
): WebSocketLike {
  const Ctor = (globalThis as { WebSocket?: WebSocketConstructorLike })
    .WebSocket;
  if (typeof Ctor !== 'function') {
    throw new Error('Global WebSocket is not available');
  }
  const hasHeaders = Boolean(
    options?.headers && Object.keys(options.headers).length > 0,
  );
  if (hasHeaders && isReactNativeRuntime()) {
    return new Ctor(url, [], { headers: options!.headers });
  }
  return new Ctor(url);
}

/* -------------------------------------------------------------------------- */
/* Error Class                                                                */
/* -------------------------------------------------------------------------- */

export class XclipApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly body?: unknown;
  readonly attemptsLeft?: number;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; body?: unknown; attemptsLeft?: number },
  ) {
    super(message);
    this.name = 'XclipApiError';
    this.status = status;
    this.code = options?.code;
    this.body = options?.body;
    this.attemptsLeft = options?.attemptsLeft;
  }
}

/* -------------------------------------------------------------------------- */
/* REST API Client (`/api/v1/*`)                                              */
/* -------------------------------------------------------------------------- */

export interface XclipApiClientConfig {
  serverUrl: string;
  vaultId?: string;
  deviceToken?: string;
  cfAccess?: CfAccessCredentials | null;
  fetchImpl?: FetchLike;
  onUnauthorized?: () => void;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export class XclipApiClient {
  private serverUrl: string;
  private vaultId?: string;
  private deviceToken?: string;
  private cfAccess: CfAccessCredentials | null;
  private readonly fetchImpl: FetchLike;
  private readonly onUnauthorized?: () => void;

  constructor(config: XclipApiClientConfig) {
    this.serverUrl = normalizeBaseUrl(config.serverUrl);
    this.vaultId = config.vaultId;
    this.deviceToken = config.deviceToken;
    this.cfAccess = normalizeCfAccess(config.cfAccess);
    this.fetchImpl = config.fetchImpl ?? getDefaultFetch();
    this.onUnauthorized = config.onUnauthorized;
  }

  getServerUrl(): string {
    return this.serverUrl;
  }

  setServerUrl(serverUrl: string): void {
    this.serverUrl = normalizeBaseUrl(serverUrl);
  }

  setCredentials(creds: { vaultId?: string; deviceToken?: string }): void {
    this.vaultId = creds.vaultId;
    this.deviceToken = creds.deviceToken;
  }

  setCfAccess(creds: CfAccessCredentials | null): void {
    this.cfAccess = normalizeCfAccess(creds);
  }

  getCfAccess(): CfAccessCredentials | null {
    return this.cfAccess;
  }

  private requireVaultId(): string {
    if (!this.vaultId) {
      throw new Error('XclipApiClient: vaultId is not configured');
    }
    return this.vaultId;
  }

  private requireAuthHeaders(): Record<string, string> {
    if (!this.deviceToken) {
      throw new Error('XclipApiClient: deviceToken is not configured');
    }
    return {
      Authorization: `Bearer ${this.deviceToken}`,
    };
  }

  private async requestJson<T>(
    path: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: unknown;
      authenticated?: boolean;
    } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...buildCfAccessHeaders(this.cfAccess),
      ...(options.authenticated ? this.requireAuthHeaders() : {}),
      ...options.headers,
    };

    const init: FetchRequestInitLike = {
      method: options.method ?? 'GET',
      headers,
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    const res = await this.fetchImpl(`${this.serverUrl}${path}`, init);
    return this.parseJsonResponse<T>(res, Boolean(options.authenticated));
  }

  private async parseJsonResponse<T>(
    res: FetchResponseLike,
    authenticated: boolean,
  ): Promise<T> {
    const text = await res.text();
    let parsed: unknown = undefined;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!res.ok) {
      const obj =
        parsed && typeof parsed === 'object'
          ? (parsed as Record<string, unknown>)
          : undefined;
      const code =
        typeof obj?.error === 'string'
          ? obj.error
          : typeof obj?.code === 'string'
            ? obj.code
            : undefined;
      const message =
        typeof obj?.message === 'string'
          ? obj.message
          : code ?? `HTTP ${res.status}`;
      const attemptsLeft =
        typeof obj?.attemptsLeft === 'number' ? obj.attemptsLeft : undefined;

      if (
        authenticated &&
        code !== 'CF_ACCESS_REQUIRED' &&
        (res.status === 401 || (res.status === 403 && code === 'DEVICE_REVOKED'))
      ) {
        this.onUnauthorized?.();
      }

      throw new XclipApiError(message, res.status, {
        code,
        body: parsed,
        attemptsLeft,
      });
    }

    return parsed as T;
  }

  /* ---- Health & Storage Status ---- */

  health(): Promise<HealthResponse> {
    return this.requestJson<HealthResponse>('/api/v1/health');
  }

  getStorageStatus(): Promise<VaultStorageStatusResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<VaultStorageStatusResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/storage`,
      { authenticated: true },
    );
  }

  /* ---- Devices & Vault Ownership ---- */

  registerDevice(
    vaultId: string,
    body: RegisterDeviceRequest,
  ): Promise<RegisterDeviceResponse> {
    return this.requestJson<RegisterDeviceResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/devices/register`,
      {
        method: 'POST',
        body,
      },
    );
  }

  listDevices(): Promise<ListDevicesResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<ListDevicesResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/devices`,
      { authenticated: true },
    );
  }

  deleteDevice(deviceId: string): Promise<DeleteDeviceResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<DeleteDeviceResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/devices/${encodeURIComponent(deviceId)}`,
      { method: 'DELETE', authenticated: true },
    );
  }

  rotateOwner(newVaultId: string): Promise<RotateOwnerResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<RotateOwnerResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/rotate-owner`,
      {
        method: 'POST',
        body: { newVaultId },
        authenticated: true,
      },
    );
  }

  /* ---- WebSocket Ticket ---- */

  createWsTicket(): Promise<WsTicketResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<WsTicketResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/ws-ticket`,
      { method: 'POST', authenticated: true },
    );
  }

  /* ---- Settings ---- */

  getSettings(): Promise<SettingsResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<SettingsResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/settings`,
      { authenticated: true },
    );
  }

  patchSettings(body: PatchSettingsRequest): Promise<SettingsResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<SettingsResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/settings`,
      { method: 'PATCH', body, authenticated: true },
    );
  }

  /* ---- Clips ---- */

  listClips(since?: number): Promise<ListClipsResponse> {
    const vaultId = this.requireVaultId();
    const qs =
      since !== undefined && Number.isFinite(since)
        ? `?since=${encodeURIComponent(String(Math.floor(since)))}`
        : '';
    return this.requestJson<ListClipsResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/clips${qs}`,
      { authenticated: true },
    );
  }

  createClip(body: CreateClipRequest): Promise<CreateClipResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<CreateClipResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/clips`,
      { method: 'POST', body, authenticated: true },
    );
  }

  patchClip(
    clipId: string,
    body: PatchClipRequest,
  ): Promise<PatchClipResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<PatchClipResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/clips/${encodeURIComponent(clipId)}`,
      { method: 'PATCH', body, authenticated: true },
    );
  }

  deleteClip(clipId: string): Promise<DeleteClipResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<DeleteClipResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/clips/${encodeURIComponent(clipId)}`,
      { method: 'DELETE', authenticated: true },
    );
  }

  consumeClip(clipId: string): Promise<ConsumeClipResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<ConsumeClipResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/clips/${encodeURIComponent(clipId)}/consume`,
      { method: 'POST', authenticated: true },
    );
  }

  /* ---- Encrypted Blobs (R2) ---- */

  async uploadBlob(
    clipId: string,
    variant: BlobVariant,
    bytes: Uint8Array,
  ): Promise<UploadBlobResponse> {
    const vaultId = this.requireVaultId();
    const bodyCopy = new Uint8Array(bytes.byteLength);
    bodyCopy.set(bytes);

    const res = await this.fetchImpl(
      `${this.serverUrl}/api/v1/vault/${encodeURIComponent(vaultId)}/blobs/${encodeURIComponent(clipId)}/${variant}`,
      {
        method: 'PUT',
        headers: {
          ...buildCfAccessHeaders(this.cfAccess),
          ...this.requireAuthHeaders(),
          'Content-Type': 'application/octet-stream',
          Accept: 'application/json',
        },
        body: bodyCopy.buffer,
      },
    );

    return this.parseJsonResponse<UploadBlobResponse>(res, true);
  }

  async downloadBlob(
    clipId: string,
    variant: BlobVariant,
  ): Promise<Uint8Array> {
    const vaultId = this.requireVaultId();
    const res = await this.fetchImpl(
      `${this.serverUrl}/api/v1/vault/${encodeURIComponent(vaultId)}/blobs/${encodeURIComponent(clipId)}/${variant}`,
      {
        method: 'GET',
        headers: {
          ...buildCfAccessHeaders(this.cfAccess),
          ...this.requireAuthHeaders(),
        },
      },
    );

    if (!res.ok) {
      await this.parseJsonResponse<never>(res, true);
    }

    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }

  /* ---- Pairing ---- */

  createPairing(body: CreatePairingRequest): Promise<CreatePairingResponse> {
    const vaultId = this.requireVaultId();
    return this.requestJson<CreatePairingResponse>(
      `/api/v1/vault/${encodeURIComponent(vaultId)}/pair`,
      { method: 'POST', body, authenticated: true },
    );
  }

  getPairingSalt(slotId: string): Promise<PairingSaltResponse> {
    return this.requestJson<PairingSaltResponse>(
      `/api/v1/pair/${encodeURIComponent(slotId.toUpperCase())}/salt`,
    );
  }

  claimPairing(
    slotId: string,
    body: ClaimPairingRequest,
  ): Promise<ClaimPairingResponse> {
    return this.requestJson<ClaimPairingResponse>(
      `/api/v1/pair/${encodeURIComponent(slotId.toUpperCase())}/claim`,
      { method: 'POST', body },
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Real-Time WebSocket Sync Client                                            */
/* -------------------------------------------------------------------------- */

export type RealtimeStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'revoked';

export interface XclipRealtimeClientConfig {
  api: Pick<XclipApiClient, 'createWsTicket'>;
  serverUrl: string;
  vaultId: string;
  cfAccess?: CfAccessCredentials | null;
  onEvent: (event: SyncEvent) => void;
  onStatusChange?: (status: RealtimeStatus) => void;
  onRevoked?: () => void;
  onReconnected?: () => void;
  pingIntervalMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  webSocketFactory?: (
    url: string,
    options?: WebSocketConnectOptions,
  ) => WebSocketLike;
}

export const WS_CLOSE_REVOKED = 4001;
const WS_OPEN_STATE = 1;

function httpToWsUrl(serverUrl: string): string {
  const normalized = normalizeBaseUrl(serverUrl);
  if (normalized.startsWith('https://')) {
    return `wss://${normalized.slice('https://'.length)}`;
  }
  if (normalized.startsWith('http://')) {
    return `ws://${normalized.slice('http://'.length)}`;
  }
  return normalized;
}

export class XclipRealtimeClient {
  private readonly api: Pick<XclipApiClient, 'createWsTicket'>;
  private readonly serverUrl: string;
  private readonly vaultId: string;
  private cfAccess: CfAccessCredentials | null;
  private readonly onEvent: (event: SyncEvent) => void;
  private readonly onStatusChange?: (status: RealtimeStatus) => void;
  private readonly onRevoked?: () => void;
  private readonly onReconnected?: () => void;
  private readonly pingIntervalMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly webSocketFactory: (
    url: string,
    options?: WebSocketConnectOptions,
  ) => WebSocketLike;

  private socket: WebSocketLike | null = null;
  private status: RealtimeStatus = 'disconnected';
  private stopped = true;
  private hasConnectedOnce = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private awaitingPong = false;

  constructor(config: XclipRealtimeClientConfig) {
    this.api = config.api;
    this.serverUrl = normalizeBaseUrl(config.serverUrl);
    this.vaultId = config.vaultId;
    this.cfAccess = normalizeCfAccess(config.cfAccess);
    this.onEvent = config.onEvent;
    this.onStatusChange = config.onStatusChange;
    this.onRevoked = config.onRevoked;
    this.onReconnected = config.onReconnected;
    this.pingIntervalMs = config.pingIntervalMs ?? 25_000;
    this.baseBackoffMs = config.baseBackoffMs ?? 1_000;
    this.maxBackoffMs = config.maxBackoffMs ?? 30_000;
    this.webSocketFactory = config.webSocketFactory ?? createDefaultWebSocket;
  }

  setCfAccess(creds: CfAccessCredentials | null): void {
    this.cfAccess = normalizeCfAccess(creds);
  }

  getStatus(): RealtimeStatus {
    return this.status;
  }

  connect(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.reconnectAttempts = 0;
    void this.openConnection();
  }

  disconnect(): void {
    this.stopped = true;
    this.clearTimers();
    const sock = this.socket;
    this.socket = null;
    if (sock) {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onclose = null;
      sock.onerror = null;
      try {
        sock.close(1000, 'CLIENT_DISCONNECT');
      } catch {
        // Ignore close errors on already-closed sockets.
      }
    }
    this.setStatus('disconnected');
  }

  private setStatus(next: RealtimeStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange?.(next);
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.awaitingPong = false;
  }

  private async openConnection(): Promise<void> {
    if (this.stopped) return;
    this.clearTimers();
    this.setStatus(this.hasConnectedOnce ? 'reconnecting' : 'connecting');

    let ticket: string;
    try {
      const res = await this.api.createWsTicket();
      ticket = res.ticket;
    } catch (err) {
      if (this.stopped) return;
      if (
        err instanceof XclipApiError &&
        err.code !== 'CF_ACCESS_REQUIRED' &&
        (err.status === 401 ||
          (err.status === 403 && err.code === 'DEVICE_REVOKED'))
      ) {
        this.handleRevoked();
        return;
      }
      this.scheduleReconnect();
      return;
    }

    if (this.stopped) return;

    const wsUrl = `${httpToWsUrl(this.serverUrl)}/ws/v1/vault/${encodeURIComponent(this.vaultId)}?ticket=${encodeURIComponent(ticket)}`;
    const cfHeaders = buildCfAccessHeaders(this.cfAccess);
    const sock =
      Object.keys(cfHeaders).length > 0
        ? this.webSocketFactory(wsUrl, { headers: cfHeaders })
        : this.webSocketFactory(wsUrl);
    this.socket = sock;

    sock.onopen = () => {
      if (this.stopped || this.socket !== sock) return;
      const wasReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.reconnectAttempts = 0;
      this.awaitingPong = false;
      this.setStatus('connected');
      this.startHeartbeat(sock);
      if (wasReconnect) {
        this.onReconnected?.();
      }
    };

    sock.onmessage = (event) => {
      if (this.stopped || this.socket !== sock) return;
      const raw = event.data;
      if (raw === 'pong') {
        this.awaitingPong = false;
        return;
      }
      if (typeof raw !== 'string') return;
      try {
        const parsed = JSON.parse(raw) as SyncEvent;
        if (parsed && typeof parsed.type === 'string') {
          this.onEvent(parsed);
        }
      } catch {
        // Ignore malformed non-JSON frames.
      }
    };

    sock.onerror = () => {
      // Wait for onclose to drive reconnect state transitions.
    };

    sock.onclose = (event) => {
      if (this.socket !== sock) return;
      this.socket = null;
      this.clearTimers();
      if (this.stopped) return;

      if (event.code === WS_CLOSE_REVOKED) {
        this.handleRevoked();
        return;
      }

      this.scheduleReconnect();
    };
  }

  private startHeartbeat(sock: WebSocketLike): void {
    this.pingTimer = setInterval(() => {
      if (this.stopped || this.socket !== sock) return;
      if (this.awaitingPong) {
        try {
          sock.close(4000, 'PING_TIMEOUT');
        } catch {
          // Ignore close error.
        }
        return;
      }
      if (sock.readyState === WS_OPEN_STATE) {
        this.awaitingPong = true;
        try {
          sock.send('ping');
        } catch {
          // onclose will schedule reconnect.
        }
      }
    }, this.pingIntervalMs);
  }

  private handleRevoked(): void {
    this.stopped = true;
    this.clearTimers();
    this.socket = null;
    this.setStatus('revoked');
    this.onRevoked?.();
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    this.setStatus('reconnecting');
    const exp = Math.min(this.reconnectAttempts, 10);
    const delay = Math.min(
      this.maxBackoffMs,
      this.baseBackoffMs * Math.pow(2, exp),
    );
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openConnection();
    }, delay);
  }
}
