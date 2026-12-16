import { DurableObject } from 'cloudflare:workers';
import type {
  ClipKind,
  DeviceRecord,
  SyncEvent,
  TombstoneRecord,
  VaultSettings,
  WireClip,
} from '@xclip/shared';
import {
  constantTimeEqualHex,
  extractBearerToken,
  isValidClipId,
  isValidDeviceId,
  isValidVariant,
  randomId,
  randomTokenB64u,
  sha256Hex,
} from './auth.js';
import {
  BURN_MAX_TTL_MS,
  DEFAULT_TTL_MS,
  errorResponse,
  jsonResponse,
  MAX_ENC_PAYLOAD_BYTES,
  MAX_UNPINNED_CLIPS,
  MIN_TTL_MS,
  PENDING_BLOB_GC_MS,
  TOMBSTONE_GC_MS,
  WS_CLOSE_DEVICE_REVOKED,
  WS_TICKET_TTL_MS,
  type Env,
} from './env.js';
import {
  batchDeleteR2Objects,
  blobObjectKeysForClip,
  registryReleaseBytes,
} from './r2.js';

interface DeviceRow {
  id: string;
  token_hash: string;
  name: string;
  platform: string;
  created_at: number;
  last_seen_at: number;
}

interface ClipRow {
  id: string;
  kind: ClipKind;
  enc_payload: string;
  dedup_hmac: string | null;
  pinned: number;
  burn_after_copy: number;
  has_blob: number;
  blob_ready: number;
  blob_size: number;
  thumb_size: number;
  device_id: string;
  created_at: number;
  updated_at: number;
  expires_at: number | null;
}

interface WsAttachment {
  deviceId: string;
  connectedAt: number;
}

export class VaultDurableObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));

    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS devices (
          id TEXT PRIMARY KEY,
          token_hash TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          platform TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          last_seen_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_devices_token_hash ON devices(token_hash);

        CREATE TABLE IF NOT EXISTS ws_tickets (
          ticket TEXT PRIMARY KEY,
          device_id TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ws_tickets_expires ON ws_tickets(expires_at);

        CREATE TABLE IF NOT EXISTS clips (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('text', 'image')),
          enc_payload TEXT NOT NULL,
          dedup_hmac TEXT,
          pinned INTEGER NOT NULL DEFAULT 0,
          burn_after_copy INTEGER NOT NULL DEFAULT 0,
          has_blob INTEGER NOT NULL DEFAULT 0,
          blob_ready INTEGER NOT NULL DEFAULT 0,
          blob_size INTEGER NOT NULL DEFAULT 0,
          thumb_size INTEGER NOT NULL DEFAULT 0,
          device_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          expires_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_clips_updated_at ON clips(updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_clips_dedup ON clips(dedup_hmac) WHERE dedup_hmac IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_clips_expires ON clips(expires_at) WHERE expires_at IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_clips_unpinned_order ON clips(pinned, updated_at ASC);

        CREATE TABLE IF NOT EXISTS tombstones (
          clip_id TEXT PRIMARY KEY,
          deleted_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tombstones_deleted_at ON tombstones(deleted_at);

        CREATE TABLE IF NOT EXISTS pending_blobs (
          clip_id TEXT PRIMARY KEY,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pending_blobs_created_at ON pending_blobs(created_at);
      `);
    });
  }

  private getMeta(key: string): string | null {
    const rows = this.ctx.storage.sql
      .exec('SELECT value FROM meta WHERE key = ?', key)
      .toArray() as unknown as Array<{ value: string }>;
    return rows[0]?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)',
      key,
      value,
    );
  }

  private captureVaultId(request: Request): string | null {
    const fromHeader = request.headers.get('X-Vault-Id')?.trim() ?? '';
    if (fromHeader.length > 0) {
      if (this.getMeta('vault_id') !== fromHeader) {
        this.setMeta('vault_id', fromHeader);
      }
      return fromHeader;
    }
    return this.getMeta('vault_id');
  }

  private getSettings(): VaultSettings {
    const raw = this.getMeta('default_ttl_ms');
    if (raw === null) {
      return { defaultTtlMs: DEFAULT_TTL_MS };
    }
    if (raw === 'null') {
      return { defaultTtlMs: null };
    }
    const parsed = Number(raw);
    return {
      defaultTtlMs: Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_TTL_MS,
    };
  }

  private toDeviceRecord(row: DeviceRow): DeviceRecord {
    return {
      id: String(row.id),
      name: String(row.name),
      platform: String(row.platform) as DeviceRecord['platform'],
      createdAt: Number(row.created_at),
      lastSeenAt: Number(row.last_seen_at),
    };
  }

  private toWireClip(row: ClipRow): WireClip {
    const burnAfterCopy = Number(row.burn_after_copy) === 1;
    const wire: WireClip = {
      id: String(row.id),
      kind: row.kind,
      encPayload: burnAfterCopy ? null : String(row.enc_payload),
      dedupHmac: row.dedup_hmac ?? null,
      pinned: Number(row.pinned) === 1,
      burnAfterCopy,
      hasBlob: Number(row.has_blob) === 1,
      blobReady: Number(row.blob_ready) === 1,
      blobSize: Number(row.blob_size ?? 0),
      thumbSize: Number(row.thumb_size ?? 0),
      deviceId: String(row.device_id),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      expiresAt:
        row.expires_at === null || row.expires_at === undefined ? null : Number(row.expires_at),
    };
    if (burnAfterCopy) {
      wire.sealed = true;
    }
    return wire;
  }

  private async authenticateDevice(request: Request): Promise<DeviceRow | null> {
    const token = extractBearerToken(request);
    if (!token) {
      return null;
    }
    const candidateHash = await sha256Hex(token);
    const rows = this.ctx.storage.sql
      .exec(
        'SELECT id, token_hash, name, platform, created_at, last_seen_at FROM devices WHERE token_hash = ?',
        candidateHash,
      )
      .toArray() as unknown as DeviceRow[];
    const row = rows[0];
    if (!row || !constantTimeEqualHex(candidateHash, String(row.token_hash))) {
      return null;
    }
    const expectedDeviceId = request.headers.get('X-Device-Id')?.trim();
    if (expectedDeviceId && expectedDeviceId !== String(row.id)) {
      return null;
    }
    const now = Date.now();
    if (now - Number(row.last_seen_at) >= 30_000) {
      this.ctx.storage.sql.exec('UPDATE devices SET last_seen_at = ? WHERE id = ?', now, row.id);
      row.last_seen_at = now;
    }
    return row;
  }

  private broadcast(event: SyncEvent): void {
    const payload = JSON.stringify(event);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        // Ignore stale or closing sockets; runtime will fire webSocketClose/Error.
      }
    }
  }

  private async scheduleNextAlarm(): Promise<void> {
    const candidates: number[] = [];

    const clipMin = this.ctx.storage.sql
      .exec('SELECT MIN(expires_at) AS t FROM clips WHERE expires_at IS NOT NULL')
      .toArray()[0] as { t?: number | null } | undefined;
    if (clipMin?.t !== null && clipMin?.t !== undefined) {
      candidates.push(Number(clipMin.t));
    }

    const ticketMin = this.ctx.storage.sql
      .exec('SELECT MIN(expires_at) AS t FROM ws_tickets')
      .toArray()[0] as { t?: number | null } | undefined;
    if (ticketMin?.t !== null && ticketMin?.t !== undefined) {
      candidates.push(Number(ticketMin.t));
    }

    const pendingMin = this.ctx.storage.sql
      .exec('SELECT MIN(created_at) AS t FROM pending_blobs')
      .toArray()[0] as { t?: number | null } | undefined;
    if (pendingMin?.t !== null && pendingMin?.t !== undefined) {
      candidates.push(Number(pendingMin.t) + PENDING_BLOB_GC_MS);
    }

    const tombstoneMin = this.ctx.storage.sql
      .exec('SELECT MIN(deleted_at) AS t FROM tombstones')
      .toArray()[0] as { t?: number | null } | undefined;
    if (tombstoneMin?.t !== null && tombstoneMin?.t !== undefined) {
      candidates.push(Number(tombstoneMin.t) + TOMBSTONE_GC_MS);
    }

    if (candidates.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const earliest = Math.min(...candidates);
    await this.ctx.storage.setAlarm(earliest);
  }

  private async pruneOverflowUnpinnedClips(now: number): Promise<void> {
    const overflow = this.ctx.storage.sql
      .exec(
        `SELECT id, has_blob, blob_size, thumb_size
         FROM clips
         WHERE pinned = 0
         ORDER BY updated_at DESC, created_at DESC
         LIMIT -1 OFFSET ?`,
        MAX_UNPINNED_CLIPS,
      )
      .toArray() as unknown as Array<{
      id: string;
      has_blob: number;
      blob_size: number;
      thumb_size: number;
    }>;

    if (overflow.length === 0) {
      return;
    }

    const vaultId = this.getMeta('vault_id');
    const r2Keys: string[] = [];
    const prunedIds: string[] = [];
    let releasedBytes = 0;

    for (const row of overflow) {
      const clipId = String(row.id);
      prunedIds.push(clipId);
      this.ctx.storage.sql.exec('DELETE FROM clips WHERE id = ?', clipId);
      this.ctx.storage.sql.exec('DELETE FROM pending_blobs WHERE clip_id = ?', clipId);
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO tombstones (clip_id, deleted_at) VALUES (?, ?)',
        clipId,
        now,
      );
      if (Number(row.has_blob) === 1 && vaultId) {
        r2Keys.push(...blobObjectKeysForClip(vaultId, clipId));
        releasedBytes += Number(row.blob_size ?? 0) + Number(row.thumb_size ?? 0);
      }
    }

    if (r2Keys.length > 0) {
      await batchDeleteR2Objects(this.env.BLOBS, r2Keys);
    }
    if (releasedBytes > 0) {
      await registryReleaseBytes(this.env, releasedBytes);
    }

    this.broadcast({
      type: 'clips.purged',
      ids: prunedIds,
      purgedAt: now,
    });
  }

  private computeExpiresAt(params: {
    now: number;
    pinned: boolean;
    burnAfterCopy: boolean;
    ttlMs: number | null | undefined;
    defaultTtlMs: number | null;
  }): number | null {
    const { now, pinned, burnAfterCopy, ttlMs, defaultTtlMs } = params;
    if (pinned) {
      return null;
    }
    if (burnAfterCopy) {
      const requested =
        typeof ttlMs === 'number' && Number.isFinite(ttlMs) && ttlMs > 0
          ? Math.floor(ttlMs)
          : BURN_MAX_TTL_MS;
      return now + Math.min(requested, BURN_MAX_TTL_MS);
    }
    if (ttlMs === null) {
      return null;
    }
    if (typeof ttlMs === 'number' && Number.isFinite(ttlMs) && ttlMs > 0) {
      return now + Math.floor(ttlMs);
    }
    return defaultTtlMs === null ? null : now + defaultTtlMs;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    this.captureVaultId(request);

    // 1. Device registration (authenticated via vault authSecret)
    if (request.method === 'POST' && pathname === '/devices/register') {
      return this.handleRegisterDevice(request);
    }

    // 2. WebSocket upgrade (authenticated via single-use SQLite ws_ticket)
    if (request.method === 'GET' && pathname === '/ws') {
      return this.handleWebSocketUpgrade(request, url);
    }

    // 3. Internal blob-uploaded callback from Worker (already authenticated before streaming)
    if (request.method === 'POST' && pathname === '/internal/blob-uploaded') {
      return this.handleInternalBlobUploaded(request);
    }

    // All remaining endpoints require a valid device bearer token
    const device = await this.authenticateDevice(request);
    if (!device) {
      return errorResponse(401, 'UNAUTHORIZED', 'Valid device token required.');
    }

    if (request.method === 'POST' && pathname === '/internal/verify-device') {
      return this.handleInternalVerifyDevice(request, device);
    }

    if (request.method === 'GET' && pathname === '/devices') {
      const rows = this.ctx.storage.sql
        .exec(
          'SELECT id, token_hash, name, platform, created_at, last_seen_at FROM devices ORDER BY last_seen_at DESC',
        )
        .toArray() as unknown as DeviceRow[];
      return jsonResponse({ devices: rows.map((r) => this.toDeviceRecord(r)) });
    }

    const deleteDeviceMatch = /^\/devices\/([^/]+)$/.exec(pathname);
    if (request.method === 'DELETE' && deleteDeviceMatch) {
      const targetDeviceId = decodeURIComponent(deleteDeviceMatch[1]!);
      return this.handleRevokeDevice(targetDeviceId);
    }

    if (request.method === 'GET' && pathname === '/settings') {
      return jsonResponse({ settings: this.getSettings() });
    }

    if (request.method === 'PATCH' && pathname === '/settings') {
      return this.handlePatchSettings(request);
    }

    if (request.method === 'POST' && pathname === '/ws-ticket') {
      return this.handleCreateWsTicket(device);
    }

    if (request.method === 'GET' && pathname === '/clips') {
      return this.handleListClips(url);
    }

    if (request.method === 'POST' && pathname === '/clips') {
      return this.handleCreateClip(request, device);
    }

    const consumeMatch = /^\/clips\/([^/]+)\/consume$/.exec(pathname);
    if (request.method === 'POST' && consumeMatch) {
      const clipId = decodeURIComponent(consumeMatch[1]!);
      return this.handleConsumeClip(clipId);
    }

    const clipMatch = /^\/clips\/([^/]+)$/.exec(pathname);
    if (clipMatch) {
      const clipId = decodeURIComponent(clipMatch[1]!);
      if (request.method === 'PATCH') {
        return this.handlePatchClip(request, clipId);
      }
      if (request.method === 'DELETE') {
        return this.handleDeleteClip(clipId);
      }
    }

    return errorResponse(404, 'NOT_FOUND', 'Unknown vault endpoint.');
  }

  private async handleRegisterDevice(request: Request): Promise<Response> {
    let body: {
      authSecret?: string;
      deviceId?: string;
      name?: string;
      platform?: string;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    const authSecret = (body.authSecret ?? request.headers.get('X-Vault-Auth') ?? '').trim();
    if (authSecret.length < 16 || authSecret.length > 256) {
      return errorResponse(400, 'INVALID_AUTH_SECRET', 'authSecret is required.');
    }

    const name = (body.name ?? '').trim();
    if (name.length === 0 || name.length > 80) {
      return errorResponse(400, 'INVALID_DEVICE_NAME', 'Device name must be 1-80 characters.');
    }

    const platform = (body.platform ?? 'web').trim();
    if (platform.length === 0 || platform.length > 32) {
      return errorResponse(400, 'INVALID_PLATFORM', 'Invalid platform.');
    }

    const requestedDeviceId = body.deviceId?.trim();
    if (requestedDeviceId !== undefined && !isValidDeviceId(requestedDeviceId)) {
      return errorResponse(400, 'INVALID_DEVICE_ID', 'Invalid deviceId format.');
    }

    // Perform async hashing BEFORE synchronous SQLite check/init to avoid race conditions
    const candidateAuthHash = await sha256Hex(authSecret);
    const deviceToken = randomTokenB64u(32);
    const tokenHash = await sha256Hex(deviceToken);

    const now = Date.now();
    const existingAuthHash = this.getMeta('auth_secret_hash');
    if (existingAuthHash === null) {
      this.setMeta('auth_secret_hash', candidateAuthHash);
      this.setMeta('created_at', String(now));
      if (this.getMeta('default_ttl_ms') === null) {
        this.setMeta('default_ttl_ms', String(DEFAULT_TTL_MS));
      }
    } else if (!constantTimeEqualHex(candidateAuthHash, existingAuthHash)) {
      return errorResponse(401, 'INVALID_AUTH_SECRET', 'Invalid vault authentication secret.');
    }

    const deviceId = requestedDeviceId ?? randomId('dev');
    this.ctx.storage.sql.exec(
      `INSERT INTO devices (id, token_hash, name, platform, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         token_hash = excluded.token_hash,
         name = excluded.name,
         platform = excluded.platform,
         last_seen_at = excluded.last_seen_at`,
      deviceId,
      tokenHash,
      name,
      platform,
      now,
      now,
    );

    const saved = this.ctx.storage.sql
      .exec(
        'SELECT id, token_hash, name, platform, created_at, last_seen_at FROM devices WHERE id = ?',
        deviceId,
      )
      .toArray()[0] as unknown as DeviceRow;

    return jsonResponse(
      {
        device: this.toDeviceRecord(saved),
        deviceToken,
        settings: this.getSettings(),
      },
      201,
    );
  }

  private async handleInternalVerifyDevice(request: Request, device: DeviceRow): Promise<Response> {
    let body: { clipId?: string; requireBlobClip?: boolean } = {};
    try {
      const text = await request.text();
      if (text.length > 0) {
        body = JSON.parse(text) as typeof body;
      }
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Invalid verification body.');
    }

    if (body.requireBlobClip) {
      const clipId = body.clipId ?? '';
      if (!isValidClipId(clipId)) {
        return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clipId.');
      }
      const row = this.ctx.storage.sql
        .exec('SELECT id, has_blob, expires_at FROM clips WHERE id = ?', clipId)
        .toArray()[0] as { id?: string; has_blob?: number; expires_at?: number | null } | undefined;
      if (!row) {
        return errorResponse(404, 'CLIP_NOT_FOUND', 'Clip not found.');
      }
      if (row.expires_at !== null && row.expires_at !== undefined && Number(row.expires_at) <= Date.now()) {
        return errorResponse(404, 'CLIP_EXPIRED', 'Clip has expired.');
      }
      if (Number(row.has_blob) !== 1) {
        return errorResponse(400, 'CLIP_HAS_NO_BLOB', 'Clip does not accept binary blobs.');
      }
    }

    return jsonResponse({ ok: true, deviceId: String(device.id) });
  }

  private async handleInternalBlobUploaded(request: Request): Promise<Response> {
    let body: { clipId?: string; variant?: string; size?: number };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    const clipId = body.clipId ?? '';
    const variant = body.variant ?? '';
    const size = Number(body.size ?? 0);

    if (!isValidClipId(clipId) || !isValidVariant(variant) || !Number.isFinite(size) || size <= 0) {
      return errorResponse(400, 'INVALID_BLOB_UPDATE', 'Invalid blob upload completion payload.');
    }

    const rows = this.ctx.storage.sql
      .exec('SELECT * FROM clips WHERE id = ?', clipId)
      .toArray() as unknown as ClipRow[];
    const existing = rows[0];
    if (!existing) {
      return errorResponse(404, 'CLIP_NOT_FOUND', 'Clip was deleted while blob was uploading.', {
        clipMissing: true,
      });
    }

    const previousSize =
      variant === 'full' ? Number(existing.blob_size ?? 0) : Number(existing.thumb_size ?? 0);
    const now = Date.now();

    if (variant === 'full') {
      this.ctx.storage.sql.exec(
        'UPDATE clips SET blob_ready = 1, blob_size = ?, updated_at = ? WHERE id = ?',
        Math.floor(size),
        now,
        clipId,
      );
    } else {
      this.ctx.storage.sql.exec(
        'UPDATE clips SET blob_ready = 1, thumb_size = ?, updated_at = ? WHERE id = ?',
        Math.floor(size),
        now,
        clipId,
      );
    }

    this.ctx.storage.sql.exec('DELETE FROM pending_blobs WHERE clip_id = ?', clipId);
    await this.scheduleNextAlarm();

    const updated = this.ctx.storage.sql
      .exec('SELECT * FROM clips WHERE id = ?', clipId)
      .toArray()[0] as unknown as ClipRow;
    const wire = this.toWireClip(updated);

    this.broadcast({ type: 'clip.updated', clip: wire });

    return jsonResponse({
      ok: true,
      previousSize,
      clip: wire,
    });
  }

  private handleRevokeDevice(targetDeviceId: string): Response {
    if (!isValidDeviceId(targetDeviceId)) {
      return errorResponse(400, 'INVALID_DEVICE_ID', 'Invalid deviceId.');
    }

    const existing = this.ctx.storage.sql
      .exec('SELECT id FROM devices WHERE id = ?', targetDeviceId)
      .toArray();
    if (existing.length === 0) {
      return errorResponse(404, 'DEVICE_NOT_FOUND', 'Device not found.');
    }

    this.ctx.storage.sql.exec('DELETE FROM devices WHERE id = ?', targetDeviceId);
    this.ctx.storage.sql.exec('DELETE FROM ws_tickets WHERE device_id = ?', targetDeviceId);

    // Close all live hibernatable WebSockets belonging to the revoked device with code 4001.
    for (const ws of this.ctx.getWebSockets()) {
      let attachment: WsAttachment | null = null;
      try {
        attachment = ws.deserializeAttachment() as WsAttachment | null;
      } catch {
        attachment = null;
      }
      if (attachment?.deviceId === targetDeviceId) {
        try {
          ws.close(WS_CLOSE_DEVICE_REVOKED, 'DEVICE_REVOKED');
        } catch {
          // Socket may already be closed
        }
      }
    }

    // Notify remaining devices
    this.broadcast({ type: 'device.revoked', deviceId: targetDeviceId });

    return jsonResponse({ deleted: true, deviceId: targetDeviceId });
  }

  private async handlePatchSettings(request: Request): Promise<Response> {
    let body: { defaultTtlMs?: number | null };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    if (!('defaultTtlMs' in body)) {
      return errorResponse(400, 'INVALID_SETTINGS', 'defaultTtlMs field is required.');
    }

    const val = body.defaultTtlMs;
    if (val !== null) {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < MIN_TTL_MS) {
        return errorResponse(
          400,
          'INVALID_TTL',
          `defaultTtlMs must be null or a number >= ${MIN_TTL_MS}.`,
        );
      }
      this.setMeta('default_ttl_ms', String(Math.floor(val)));
    } else {
      this.setMeta('default_ttl_ms', 'null');
    }

    const settings = this.getSettings();
    this.broadcast({ type: 'settings.updated', settings });
    return jsonResponse({ settings });
  }

  private async handleCreateWsTicket(device: DeviceRow): Promise<Response> {
    const now = Date.now();
    const ticket = randomTokenB64u(32);
    const expiresAt = now + WS_TICKET_TTL_MS;

    this.ctx.storage.sql.exec(
      'INSERT INTO ws_tickets (ticket, device_id, expires_at) VALUES (?, ?, ?)',
      ticket,
      String(device.id),
      expiresAt,
    );

    await this.scheduleNextAlarm();

    return jsonResponse({ ticket, expiresAt });
  }

  private handleWebSocketUpgrade(request: Request, url: URL): Response {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return errorResponse(426, 'UPGRADE_REQUIRED', 'Expected WebSocket upgrade request.');
    }

    const ticket = url.searchParams.get('ticket')?.trim() ?? '';
    if (!ticket) {
      return errorResponse(401, 'MISSING_WS_TICKET', 'WebSocket ticket is required.');
    }

    const now = Date.now();
    const rows = this.ctx.storage.sql
      .exec('SELECT ticket, device_id, expires_at FROM ws_tickets WHERE ticket = ?', ticket)
      .toArray() as unknown as Array<{ ticket: string; device_id: string; expires_at: number }>;
    const row = rows[0];
    if (!row) {
      return errorResponse(401, 'INVALID_WS_TICKET', 'Invalid or already used WebSocket ticket.');
    }

    // Consume ticket immediately (strictly single-use)
    this.ctx.storage.sql.exec('DELETE FROM ws_tickets WHERE ticket = ?', ticket);

    if (Number(row.expires_at) <= now) {
      return errorResponse(401, 'WS_TICKET_EXPIRED', 'WebSocket ticket has expired.');
    }

    const deviceId = String(row.device_id);
    const deviceRows = this.ctx.storage.sql
      .exec('SELECT id FROM devices WHERE id = ?', deviceId)
      .toArray();
    if (deviceRows.length === 0) {
      return errorResponse(401, 'DEVICE_REVOKED', 'Device has been revoked.');
    }

    this.ctx.storage.sql.exec('UPDATE devices SET last_seen_at = ? WHERE id = ?', now, deviceId);

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server, [deviceId]);
    const attachment: WsAttachment = { deviceId, connectedAt: now };
    server.serializeAttachment(attachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  private handleListClips(url: URL): Response {
    const now = Date.now();
    const sinceParam = url.searchParams.get('since');
    const limitParam = url.searchParams.get('limit');
    const rawLimit = limitParam ? Number(limitParam) : 300;
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 500) : 300;

    let clips: ClipRow[];
    let tombstones: TombstoneRecord[] = [];

    if (sinceParam !== null && sinceParam.trim() !== '') {
      const since = Number(sinceParam);
      if (!Number.isFinite(since) || since < 0) {
        return errorResponse(400, 'INVALID_SINCE', 'since must be a non-negative timestamp.');
      }
      clips = this.ctx.storage.sql
        .exec(
          `SELECT * FROM clips
           WHERE updated_at > ?
             AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY updated_at DESC
           LIMIT ?`,
          Math.floor(since),
          now,
          limit,
        )
        .toArray() as unknown as ClipRow[];

      const tRows = this.ctx.storage.sql
        .exec(
          `SELECT clip_id, deleted_at FROM tombstones
           WHERE deleted_at > ?
           ORDER BY deleted_at ASC`,
          Math.floor(since),
        )
        .toArray() as unknown as Array<{ clip_id: string; deleted_at: number }>;
      tombstones = tRows.map((t) => ({
        clipId: String(t.clip_id),
        deletedAt: Number(t.deleted_at),
      }));
    } else {
      clips = this.ctx.storage.sql
        .exec(
          `SELECT * FROM clips
           WHERE expires_at IS NULL OR expires_at > ?
           ORDER BY pinned DESC, updated_at DESC
           LIMIT ?`,
          now,
          limit,
        )
        .toArray() as unknown as ClipRow[];
    }

    return jsonResponse({
      clips: clips.map((c) => this.toWireClip(c)),
      tombstones,
      serverTime: now,
      settings: this.getSettings(),
    });
  }

  private async handleCreateClip(request: Request, device: DeviceRow): Promise<Response> {
    let body: {
      id?: string;
      kind?: ClipKind;
      encPayload?: string;
      dedupHmac?: string | null;
      pinned?: boolean;
      burnAfterCopy?: boolean;
      hasBlob?: boolean;
      ttlMs?: number | null;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    const kind = body.kind;
    if (kind !== 'text' && kind !== 'image') {
      return errorResponse(400, 'INVALID_KIND', 'kind must be "text" or "image".');
    }

    if (
      typeof body.encPayload !== 'string' ||
      body.encPayload.length === 0 ||
      body.encPayload.length > MAX_ENC_PAYLOAD_BYTES
    ) {
      return errorResponse(
        400,
        'INVALID_ENC_PAYLOAD',
        'encPayload must be a non-empty encrypted string within size limits.',
      );
    }

    const pinned = Boolean(body.pinned);
    const burnAfterCopy = Boolean(body.burnAfterCopy);
    const hasBlob = body.hasBlob !== undefined ? Boolean(body.hasBlob) : kind === 'image';

    if (burnAfterCopy && kind === 'image') {
      return errorResponse(
        400,
        'BURN_IMAGE_UNSUPPORTED',
        'Burn-after-paste is only supported for text clips.',
      );
    }
    if (burnAfterCopy && pinned) {
      return errorResponse(
        400,
        'INVALID_CLIP_FLAGS',
        'Burn-after-paste clips cannot be pinned.',
      );
    }

    const dedupHmac =
      typeof body.dedupHmac === 'string' && body.dedupHmac.trim().length > 0
        ? body.dedupHmac.trim()
        : null;
    if (dedupHmac && dedupHmac.length > 128) {
      return errorResponse(400, 'INVALID_DEDUP_HMAC', 'dedupHmac exceeds maximum length.');
    }

    const clipId = body.id?.trim() ?? randomId('clip');
    if (!isValidClipId(clipId)) {
      return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clip id format.');
    }

    const now = Date.now();
    const { defaultTtlMs } = this.getSettings();
    const expiresAt = this.computeExpiresAt({
      now,
      pinned,
      burnAfterCopy,
      ttlMs: body.ttlMs,
      defaultTtlMs,
    });

    // AAD-SAFE AUTO-DEDUP:
    // ONLY deduplicate unpinned non-burn text clips with a dedupHmac.
    // NEVER overwrite enc_payload (which is bound via AES-GCM AAD to the existing clipId)!
    if (kind === 'text' && !pinned && !burnAfterCopy && dedupHmac !== null) {
      const existing = this.ctx.storage.sql
        .exec(
          `SELECT * FROM clips
           WHERE kind = 'text'
             AND pinned = 0
             AND burn_after_copy = 0
             AND dedup_hmac = ?
             AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY updated_at DESC
           LIMIT 1`,
          dedupHmac,
          now,
        )
        .toArray()[0] as unknown as ClipRow | undefined;

      if (existing) {
        this.ctx.storage.sql.exec(
          'UPDATE clips SET updated_at = ?, expires_at = ? WHERE id = ?',
          now,
          expiresAt,
          existing.id,
        );
        await this.scheduleNextAlarm();

        const refreshed = this.ctx.storage.sql
          .exec('SELECT * FROM clips WHERE id = ?', existing.id)
          .toArray()[0] as unknown as ClipRow;
        const wire = this.toWireClip(refreshed);
        this.broadcast({ type: 'clip.updated', clip: wire });

        return jsonResponse({ clip: wire, deduplicated: true }, 200);
      }
    }

    const collision = this.ctx.storage.sql
      .exec('SELECT id FROM clips WHERE id = ?', clipId)
      .toArray();
    if (collision.length > 0) {
      return errorResponse(409, 'CLIP_ID_EXISTS', 'A clip with this ID already exists.');
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO clips (
        id, kind, enc_payload, dedup_hmac, pinned, burn_after_copy,
        has_blob, blob_ready, blob_size, thumb_size, device_id,
        created_at, updated_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?)`,
      clipId,
      kind,
      body.encPayload,
      dedupHmac,
      pinned ? 1 : 0,
      burnAfterCopy ? 1 : 0,
      hasBlob ? 1 : 0,
      String(device.id),
      now,
      now,
      expiresAt,
    );

    if (hasBlob) {
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO pending_blobs (clip_id, created_at) VALUES (?, ?)',
        clipId,
        now,
      );
    }

    if (!pinned) {
      await this.pruneOverflowUnpinnedClips(now);
    }

    await this.scheduleNextAlarm();

    const created = this.ctx.storage.sql
      .exec('SELECT * FROM clips WHERE id = ?', clipId)
      .toArray()[0] as unknown as ClipRow;
    const wire = this.toWireClip(created);

    this.broadcast({ type: 'clip.created', clip: wire });

    return jsonResponse({ clip: wire, deduplicated: false }, 201);
  }

  private async handlePatchClip(request: Request, clipId: string): Promise<Response> {
    if (!isValidClipId(clipId)) {
      return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clipId.');
    }

    let body: {
      encPayload?: string;
      dedupHmac?: string | null;
      pinned?: boolean;
      ttlMs?: number | null;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    const now = Date.now();
    const existing = this.ctx.storage.sql
      .exec('SELECT * FROM clips WHERE id = ?', clipId)
      .toArray()[0] as unknown as ClipRow | undefined;

    if (!existing || (existing.expires_at !== null && Number(existing.expires_at) <= now)) {
      return errorResponse(404, 'CLIP_NOT_FOUND', 'Clip not found.');
    }

    if (Number(existing.burn_after_copy) === 1) {
      return errorResponse(
        400,
        'BURN_CLIP_IMMUTABLE',
        'Sealed burn-after-paste clips cannot be edited or pinned.',
      );
    }

    let nextEncPayload = String(existing.enc_payload);
    if (body.encPayload !== undefined) {
      if (
        typeof body.encPayload !== 'string' ||
        body.encPayload.length === 0 ||
        body.encPayload.length > MAX_ENC_PAYLOAD_BYTES
      ) {
        return errorResponse(400, 'INVALID_ENC_PAYLOAD', 'Invalid encPayload.');
      }
      nextEncPayload = body.encPayload;
    }

    let nextDedupHmac = existing.dedup_hmac ?? null;
    if (body.dedupHmac !== undefined) {
      if (body.dedupHmac === null || body.dedupHmac === '') {
        nextDedupHmac = null;
      } else if (typeof body.dedupHmac === 'string' && body.dedupHmac.length <= 128) {
        nextDedupHmac = body.dedupHmac.trim();
      } else {
        return errorResponse(400, 'INVALID_DEDUP_HMAC', 'Invalid dedupHmac.');
      }
    }

    const wasPinned = Number(existing.pinned) === 1;
    const nextPinned = body.pinned !== undefined ? Boolean(body.pinned) : wasPinned;
    const { defaultTtlMs } = this.getSettings();

    let nextExpiresAt: number | null =
      existing.expires_at === null ? null : Number(existing.expires_at);
    if (nextPinned) {
      nextExpiresAt = null;
    } else if (wasPinned || body.ttlMs !== undefined) {
      nextExpiresAt = this.computeExpiresAt({
        now,
        pinned: false,
        burnAfterCopy: false,
        ttlMs: body.ttlMs,
        defaultTtlMs,
      });
    }

    this.ctx.storage.sql.exec(
      `UPDATE clips
       SET enc_payload = ?, dedup_hmac = ?, pinned = ?, expires_at = ?, updated_at = ?
       WHERE id = ?`,
      nextEncPayload,
      nextDedupHmac,
      nextPinned ? 1 : 0,
      nextExpiresAt,
      now,
      clipId,
    );

    if (wasPinned && !nextPinned) {
      await this.pruneOverflowUnpinnedClips(now);
    }

    await this.scheduleNextAlarm();

    const updated = this.ctx.storage.sql
      .exec('SELECT * FROM clips WHERE id = ?', clipId)
      .toArray()[0] as unknown as ClipRow | undefined;

    // Edge case: unpinning may have immediately pruned this clip if 200 newer unpinned clips exist
    if (!updated) {
      return errorResponse(410, 'CLIP_PRUNED', 'Clip was pruned after unpinning due to capacity limit.');
    }

    const wire = this.toWireClip(updated);
    this.broadcast({ type: 'clip.updated', clip: wire });

    return jsonResponse({ clip: wire });
  }

  private async handleDeleteClip(clipId: string): Promise<Response> {
    if (!isValidClipId(clipId)) {
      return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clipId.');
    }

    const existing = this.ctx.storage.sql
      .exec('SELECT id, has_blob, blob_size, thumb_size FROM clips WHERE id = ?', clipId)
      .toArray()[0] as
      | { id: string; has_blob: number; blob_size: number; thumb_size: number }
      | undefined;

    if (!existing) {
      return errorResponse(404, 'CLIP_NOT_FOUND', 'Clip not found.');
    }

    const now = Date.now();
    this.ctx.storage.sql.exec('DELETE FROM clips WHERE id = ?', clipId);
    this.ctx.storage.sql.exec('DELETE FROM pending_blobs WHERE clip_id = ?', clipId);
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO tombstones (clip_id, deleted_at) VALUES (?, ?)',
      clipId,
      now,
    );

    const vaultId = this.getMeta('vault_id');
    if (Number(existing.has_blob) === 1 && vaultId) {
      await batchDeleteR2Objects(this.env.BLOBS, blobObjectKeysForClip(vaultId, clipId));
      const released = Number(existing.blob_size ?? 0) + Number(existing.thumb_size ?? 0);
      if (released > 0) {
        await registryReleaseBytes(this.env, released);
      }
    }

    await this.scheduleNextAlarm();

    this.broadcast({
      type: 'clip.deleted',
      id: clipId,
      reason: 'deleted',
      deletedAt: now,
    });

    return jsonResponse({ deleted: true, id: clipId, deletedAt: now });
  }

  private async handleConsumeClip(clipId: string): Promise<Response> {
    if (!isValidClipId(clipId)) {
      return errorResponse(400, 'INVALID_CLIP_ID', 'Invalid clipId.');
    }

    const now = Date.now();
    // Strictly synchronous SELECT + DELETE + tombstone with zero await in between!
    const existing = this.ctx.storage.sql
      .exec(
        'SELECT id, enc_payload, burn_after_copy, expires_at FROM clips WHERE id = ?',
        clipId,
      )
      .toArray()[0] as
      | { id: string; enc_payload: string; burn_after_copy: number; expires_at: number | null }
      | undefined;

    if (!existing) {
      const tomb = this.ctx.storage.sql
        .exec('SELECT clip_id FROM tombstones WHERE clip_id = ?', clipId)
        .toArray();
      if (tomb.length > 0) {
        return errorResponse(410, 'CLIP_BURNED', 'Clip has already been burned or deleted.');
      }
      return errorResponse(404, 'CLIP_NOT_FOUND', 'Clip not found.');
    }

    if (Number(existing.burn_after_copy) !== 1) {
      return errorResponse(
        400,
        'NOT_A_BURN_CLIP',
        'Only burn-after-paste clips can be consumed.',
      );
    }

    if (existing.expires_at !== null && Number(existing.expires_at) <= now) {
      this.ctx.storage.sql.exec('DELETE FROM clips WHERE id = ?', clipId);
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO tombstones (clip_id, deleted_at) VALUES (?, ?)',
        clipId,
        now,
      );
      this.broadcast({
        type: 'clip.deleted',
        id: clipId,
        reason: 'pruned',
        deletedAt: now,
      });
      await this.scheduleNextAlarm();
      return errorResponse(410, 'CLIP_EXPIRED', 'Burn clip has expired.');
    }

    const encPayload = String(existing.enc_payload);
    this.ctx.storage.sql.exec('DELETE FROM clips WHERE id = ?', clipId);
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO tombstones (clip_id, deleted_at) VALUES (?, ?)',
      clipId,
      now,
    );

    this.broadcast({
      type: 'clip.deleted',
      id: clipId,
      reason: 'burned',
      deletedAt: now,
    });

    await this.scheduleNextAlarm();

    return jsonResponse({ id: clipId, encPayload }, 200);
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    // Normal "ping" -> "pong" is handled by setWebSocketAutoResponse without waking the DO.
    // Fallback reply if a client or test invokes webSocketMessage directly.
    if (message === 'ping') {
      try {
        ws.send('pong');
      } catch {
        // ignore
      }
    }
  }

  webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // ignore already closed socket
    }
  }

  webSocketError(ws: WebSocket): void {
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // ignore
    }
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const vaultId = this.getMeta('vault_id');

    // 1. Expired clips
    const expiredClips = this.ctx.storage.sql
      .exec(
        `SELECT id, has_blob, blob_size, thumb_size
         FROM clips
         WHERE expires_at IS NOT NULL AND expires_at <= ?`,
        now,
      )
      .toArray() as unknown as Array<{
      id: string;
      has_blob: number;
      blob_size: number;
      thumb_size: number;
    }>;

    // 2. Orphaned pending two-step blob uploads older than 10 minutes
    const orphanCutoff = now - PENDING_BLOB_GC_MS;
    const orphanBlobs = this.ctx.storage.sql
      .exec(
        `SELECT p.clip_id AS id,
                COALESCE(c.has_blob, 1) AS has_blob,
                COALESCE(c.blob_size, 0) AS blob_size,
                COALESCE(c.thumb_size, 0) AS thumb_size
         FROM pending_blobs p
         LEFT JOIN clips c ON c.id = p.clip_id
         WHERE p.created_at <= ?`,
        orphanCutoff,
      )
      .toArray() as unknown as Array<{
      id: string;
      has_blob: number;
      blob_size: number;
      thumb_size: number;
    }>;

    const purgeMap = new Map<
      string,
      { hasBlob: boolean; blobSize: number; thumbSize: number }
    >();
    for (const row of expiredClips) {
      purgeMap.set(String(row.id), {
        hasBlob: Number(row.has_blob) === 1,
        blobSize: Number(row.blob_size ?? 0),
        thumbSize: Number(row.thumb_size ?? 0),
      });
    }
    for (const row of orphanBlobs) {
      const id = String(row.id);
      if (!purgeMap.has(id)) {
        purgeMap.set(id, {
          hasBlob: Number(row.has_blob) === 1,
          blobSize: Number(row.blob_size ?? 0),
          thumbSize: Number(row.thumb_size ?? 0),
        });
      }
    }

    const purgedIds: string[] = [];
    const r2Keys: string[] = [];
    let releasedBytes = 0;

    for (const [clipId, info] of purgeMap.entries()) {
      purgedIds.push(clipId);
      this.ctx.storage.sql.exec('DELETE FROM clips WHERE id = ?', clipId);
      this.ctx.storage.sql.exec('DELETE FROM pending_blobs WHERE clip_id = ?', clipId);
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO tombstones (clip_id, deleted_at) VALUES (?, ?)',
        clipId,
        now,
      );
      if (info.hasBlob && vaultId) {
        r2Keys.push(...blobObjectKeysForClip(vaultId, clipId));
        releasedBytes += info.blobSize + info.thumbSize;
      }
    }

    // 3. Expired single-use WebSocket tickets
    this.ctx.storage.sql.exec('DELETE FROM ws_tickets WHERE expires_at <= ?', now);

    // 4. Tombstones older than 30 days
    const tombstoneCutoff = now - TOMBSTONE_GC_MS;
    this.ctx.storage.sql.exec('DELETE FROM tombstones WHERE deleted_at <= ?', tombstoneCutoff);

    // 5. Batch-delete R2 objects in chunks of 500 (1 subrequest per chunk!)
    if (r2Keys.length > 0) {
      await batchDeleteR2Objects(this.env.BLOBS, r2Keys);
    }

    // 6. Release freed R2 bytes in global RegistryDO
    if (releasedBytes > 0) {
      await registryReleaseBytes(this.env, releasedBytes);
    }

    // 7. Notify connected devices
    if (purgedIds.length > 0) {
      this.broadcast({
        type: 'clips.purged',
        ids: purgedIds,
        purgedAt: now,
      });
    }

    // 8. Reschedule next alarm if any timed records remain
    await this.scheduleNextAlarm();
  }
}
