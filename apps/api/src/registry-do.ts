import { DurableObject } from 'cloudflare:workers';
import { constantTimeEqualSecret, isValidVaultId } from './auth.js';
import {
  errorResponse,
  getMaxGlobalR2Bytes,
  isSingleTenant,
  jsonResponse,
  type Env,
} from './env.js';

interface RegistryRow {
  owner_vault_id: string | null;
  total_r2_bytes: number;
  updated_at: number;
}

export class RegistryDurableObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS registry_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          owner_vault_id TEXT,
          total_r2_bytes INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
        INSERT OR IGNORE INTO registry_state (id, owner_vault_id, total_r2_bytes, updated_at)
        VALUES (1, NULL, 0, 0);
      `);
    });
  }

  private getState(): RegistryRow {
    const rows = this.ctx.storage.sql
      .exec('SELECT owner_vault_id, total_r2_bytes, updated_at FROM registry_state WHERE id = 1')
      .toArray() as unknown as RegistryRow[];
    const row = rows[0];
    if (!row) {
      const now = Date.now();
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO registry_state (id, owner_vault_id, total_r2_bytes, updated_at) VALUES (1, NULL, 0, ?)',
        now,
      );
      return { owner_vault_id: null, total_r2_bytes: 0, updated_at: now };
    }
    return {
      owner_vault_id: row.owner_vault_id ?? null,
      total_r2_bytes: Number(row.total_r2_bytes ?? 0),
      updated_at: Number(row.updated_at ?? 0),
    };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'GET' && pathname === '/status') {
      const state = this.getState();
      return jsonResponse({
        ownerVaultId: state.owner_vault_id,
        totalR2Bytes: state.total_r2_bytes,
        maxGlobalR2Bytes: getMaxGlobalR2Bytes(this.env),
        singleTenant: isSingleTenant(this.env),
      });
    }

    if (request.method === 'POST' && pathname === '/check-owner') {
      let body: { vaultId?: string; bootstrapSecret?: string };
      try {
        body = (await request.json()) as { vaultId?: string; bootstrapSecret?: string };
      } catch {
        return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
      }

      const vaultId = body.vaultId ?? '';
      if (!isValidVaultId(vaultId)) {
        return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
      }

      const singleTenant = isSingleTenant(this.env);
      if (!singleTenant) {
        const state = this.getState();
        return jsonResponse({
          ok: true,
          ownerVaultId: state.owner_vault_id,
          singleTenant: false,
        });
      }

      // Perform async secret comparison BEFORE synchronous SQLite check-and-update
      // so concurrent check-owner calls cannot interleave between read and write.
      const configuredSecret = this.env.BOOTSTRAP_SECRET?.trim() ?? '';
      const providedSecret = typeof body.bootstrapSecret === 'string' ? body.bootstrapSecret : '';
      const bootstrapMatched =
        configuredSecret.length > 0 &&
        providedSecret.length > 0 &&
        (await constantTimeEqualSecret(providedSecret, configuredSecret));

      const state = this.getState();
      const now = Date.now();

      if (state.owner_vault_id === null) {
        if (configuredSecret.length > 0 && !bootstrapMatched) {
          return errorResponse(
            403,
            'BOOTSTRAP_SECRET_REQUIRED',
            'A valid bootstrap secret is required to claim initial vault ownership.',
          );
        }
        this.ctx.storage.sql.exec(
          'UPDATE registry_state SET owner_vault_id = ?, updated_at = ? WHERE id = 1',
          vaultId,
          now,
        );
        return jsonResponse({ ok: true, ownerVaultId: vaultId, claimed: true });
      }

      if (state.owner_vault_id === vaultId) {
        return jsonResponse({ ok: true, ownerVaultId: vaultId, claimed: false });
      }

      if (bootstrapMatched) {
        this.ctx.storage.sql.exec(
          'UPDATE registry_state SET owner_vault_id = ?, updated_at = ? WHERE id = 1',
          vaultId,
          now,
        );
        return jsonResponse({ ok: true, ownerVaultId: vaultId, rotated: true });
      }

      return errorResponse(
        403,
        'SINGLE_TENANT_LOCKED',
        'This server is locked to its single-tenant owner vault.',
      );
    }

    if (request.method === 'POST' && pathname === '/rotate-owner') {
      let body: { currentVaultId?: string; newVaultId?: string };
      try {
        body = (await request.json()) as { currentVaultId?: string; newVaultId?: string };
      } catch {
        return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
      }

      const currentVaultId = body.currentVaultId ?? '';
      const newVaultId = body.newVaultId ?? '';
      if (!isValidVaultId(currentVaultId) || !isValidVaultId(newVaultId)) {
        return errorResponse(400, 'INVALID_VAULT_ID', 'Invalid vaultId format.');
      }

      const state = this.getState();
      if (
        isSingleTenant(this.env) &&
        state.owner_vault_id !== null &&
        state.owner_vault_id !== currentVaultId
      ) {
        return errorResponse(
          403,
          'NOT_OWNER_VAULT',
          'Only the active owner vault can transfer single-tenant ownership.',
        );
      }

      const now = Date.now();
      this.ctx.storage.sql.exec(
        'UPDATE registry_state SET owner_vault_id = ?, updated_at = ? WHERE id = 1',
        newVaultId,
        now,
      );
      return jsonResponse({ ok: true, ownerVaultId: newVaultId });
    }

    if (request.method === 'POST' && pathname === '/reserve-bytes') {
      let body: { bytes?: number };
      try {
        body = (await request.json()) as { bytes?: number };
      } catch {
        return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
      }

      const bytes = body.bytes;
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
        return errorResponse(400, 'INVALID_BYTES', 'bytes must be a non-negative finite number.');
      }

      const delta = Math.floor(bytes);
      const maxBytes = getMaxGlobalR2Bytes(this.env);
      const state = this.getState();

      if (state.total_r2_bytes + delta > maxBytes) {
        return errorResponse(
          507,
          'STORAGE_QUOTA_EXCEEDED',
          'Global R2 storage budget exceeded (5 GB free-tier safeguard).',
          {
            totalR2Bytes: state.total_r2_bytes,
            maxGlobalR2Bytes: maxBytes,
            requestedBytes: delta,
          },
        );
      }

      const nextTotal = state.total_r2_bytes + delta;
      this.ctx.storage.sql.exec(
        'UPDATE registry_state SET total_r2_bytes = ?, updated_at = ? WHERE id = 1',
        nextTotal,
        Date.now(),
      );
      return jsonResponse({
        ok: true,
        totalR2Bytes: nextTotal,
        maxGlobalR2Bytes: maxBytes,
      });
    }

    if (request.method === 'POST' && pathname === '/release-bytes') {
      let body: { bytes?: number };
      try {
        body = (await request.json()) as { bytes?: number };
      } catch {
        return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
      }

      const bytes = body.bytes;
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
        return errorResponse(400, 'INVALID_BYTES', 'bytes must be a non-negative finite number.');
      }

      const delta = Math.floor(bytes);
      const state = this.getState();
      const nextTotal = Math.max(0, state.total_r2_bytes - delta);
      this.ctx.storage.sql.exec(
        'UPDATE registry_state SET total_r2_bytes = ?, updated_at = ? WHERE id = 1',
        nextTotal,
        Date.now(),
      );
      return jsonResponse({ ok: true, totalR2Bytes: nextTotal });
    }

    return errorResponse(404, 'NOT_FOUND', 'Unknown registry endpoint.');
  }
}
