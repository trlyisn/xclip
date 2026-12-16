import { DurableObject } from 'cloudflare:workers';
import {
  base64urlDecode,
  constantTimeEqualHex,
  isValidSha256Hex,
  normalizeSlotId,
  sha256Hex,
} from './auth.js';
import {
  errorResponse,
  jsonResponse,
  MAX_PAIRING_PAYLOAD_BYTES,
  PAIRING_MAX_ATTEMPTS,
  PAIRING_TTL_MS,
  type Env,
} from './env.js';

interface PairingRow {
  slot_id: string;
  salt_b64: string;
  verifier_hash_hex: string;
  wrapped_payload: string;
  created_at: number;
  expires_at: number;
  attempts_left: number;
}

export class PairingDurableObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS pairing_slot (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          slot_id TEXT NOT NULL,
          salt_b64 TEXT NOT NULL,
          verifier_hash_hex TEXT NOT NULL,
          wrapped_payload TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          attempts_left INTEGER NOT NULL
        );
      `);
    });
  }

  private getSlot(): PairingRow | null {
    const rows = this.ctx.storage.sql
      .exec(
        'SELECT slot_id, salt_b64, verifier_hash_hex, wrapped_payload, created_at, expires_at, attempts_left FROM pairing_slot WHERE id = 1',
      )
      .toArray() as unknown as PairingRow[];
    const row = rows[0];
    if (!row) {
      return null;
    }
    return {
      slot_id: String(row.slot_id),
      salt_b64: String(row.salt_b64),
      verifier_hash_hex: String(row.verifier_hash_hex),
      wrapped_payload: String(row.wrapped_payload),
      created_at: Number(row.created_at),
      expires_at: Number(row.expires_at),
      attempts_left: Number(row.attempts_left),
    };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'POST' && pathname === '/create') {
      let body: {
        slotId?: string;
        saltB64?: string;
        verifierHashHex?: string;
        wrappedPayload?: string;
      };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
      }

      const slotId = normalizeSlotId(body.slotId ?? '');
      if (!slotId) {
        return errorResponse(400, 'INVALID_SLOT_ID', 'slotId must be 4 Crockford Base32 characters.');
      }
      if (
        typeof body.saltB64 !== 'string' ||
        body.saltB64.length === 0 ||
        body.saltB64.length > 256 ||
        !base64urlDecode(body.saltB64)
      ) {
        return errorResponse(400, 'INVALID_SALT', 'saltB64 must be a valid base64url string.');
      }
      if (!isValidSha256Hex(body.verifierHashHex ?? '')) {
        return errorResponse(
          400,
          'INVALID_VERIFIER_HASH',
          'verifierHashHex must be a 64-character SHA-256 hex digest.',
        );
      }
      if (
        typeof body.wrappedPayload !== 'string' ||
        body.wrappedPayload.length === 0 ||
        body.wrappedPayload.length > MAX_PAIRING_PAYLOAD_BYTES
      ) {
        return errorResponse(
          400,
          'INVALID_WRAPPED_PAYLOAD',
          'wrappedPayload must be a non-empty string within size limits.',
        );
      }

      const now = Date.now();
      const expiresAt = now + PAIRING_TTL_MS;
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO pairing_slot
          (id, slot_id, salt_b64, verifier_hash_hex, wrapped_payload, created_at, expires_at, attempts_left)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
        slotId,
        body.saltB64,
        body.verifierHashHex!.toLowerCase(),
        body.wrappedPayload,
        now,
        expiresAt,
        PAIRING_MAX_ATTEMPTS,
      );
      await this.ctx.storage.setAlarm(expiresAt);

      return jsonResponse({ slotId, expiresAt }, 201);
    }

    if (request.method === 'GET' && pathname === '/salt') {
      const slot = this.getSlot();
      if (!slot) {
        return errorResponse(404, 'PAIRING_NOT_FOUND', 'Pairing slot not found.');
      }
      if (slot.expires_at <= Date.now()) {
        this.ctx.storage.sql.exec('DELETE FROM pairing_slot WHERE id = 1');
        await this.ctx.storage.deleteAlarm();
        return errorResponse(410, 'PAIRING_EXPIRED', 'Pairing code has expired.');
      }
      // Return only salt & expiry — never return wrappedPayload before verification!
      return jsonResponse({
        slotId: slot.slot_id,
        saltB64: slot.salt_b64,
        expiresAt: slot.expires_at,
      });
    }

    if (request.method === 'POST' && pathname === '/claim') {
      let body: { claimVerifierB64?: string };
      try {
        body = (await request.json()) as { claimVerifierB64?: string };
      } catch {
        return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
      }

      if (typeof body.claimVerifierB64 !== 'string' || body.claimVerifierB64.length === 0) {
        return errorResponse(400, 'INVALID_VERIFIER', 'claimVerifierB64 is required.');
      }

      // Compute SHA-256 BEFORE reading SQLite so the read + verify + decrement/delete
      // executes in a single synchronous turn with zero concurrent brute-force race.
      const decodedVerifier = base64urlDecode(body.claimVerifierB64);
      const candidateHashHex = decodedVerifier ? await sha256Hex(decodedVerifier) : null;

      const slot = this.getSlot();
      if (!slot) {
        return errorResponse(404, 'PAIRING_NOT_FOUND', 'Pairing slot not found.');
      }

      const now = Date.now();
      if (slot.expires_at <= now) {
        this.ctx.storage.sql.exec('DELETE FROM pairing_slot WHERE id = 1');
        await this.ctx.storage.deleteAlarm();
        return errorResponse(410, 'PAIRING_EXPIRED', 'Pairing code has expired.');
      }

      const matched =
        candidateHashHex !== null &&
        constantTimeEqualHex(candidateHashHex, slot.verifier_hash_hex);

      if (matched) {
        this.ctx.storage.sql.exec('DELETE FROM pairing_slot WHERE id = 1');
        await this.ctx.storage.deleteAlarm();
        return jsonResponse({ wrappedPayload: slot.wrapped_payload }, 200);
      }

      const attemptsLeft = slot.attempts_left - 1;
      if (attemptsLeft <= 0) {
        this.ctx.storage.sql.exec('DELETE FROM pairing_slot WHERE id = 1');
        await this.ctx.storage.deleteAlarm();
        return errorResponse(
          410,
          'PAIRING_BURNED',
          'Pairing code burned after too many failed attempts.',
        );
      }

      this.ctx.storage.sql.exec(
        'UPDATE pairing_slot SET attempts_left = ? WHERE id = 1',
        attemptsLeft,
      );
      return errorResponse(403, 'INVALID_CODE', 'Invalid pairing code.', { attemptsLeft });
    }

    return errorResponse(404, 'NOT_FOUND', 'Unknown pairing endpoint.');
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    this.ctx.storage.sql.exec('DELETE FROM pairing_slot WHERE expires_at <= ?', now);
    const remaining = this.getSlot();
    if (remaining) {
      await this.ctx.storage.setAlarm(remaining.expires_at);
    }
  }
}
