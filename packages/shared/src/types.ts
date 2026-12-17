export type ClipKind = 'text' | 'image';

export type SmartType = 'text' | 'otp' | 'url' | 'color' | 'code';

export type CodeLanguage =
  | 'ts'
  | 'js'
  | 'py'
  | 'swift'
  | 'sql'
  | 'json'
  | 'bash'
  | 'html'
  | 'css';

export type DevicePlatform =
  | 'web'
  | 'ios'
  | 'macos'
  | 'windows'
  | 'linux'
  | 'other';

export type BlobVariant = 'full' | 'thumb';

export interface SmartMeta {
  otpCode?: string;
  urlHost?: string;
  urlHref?: string;
  colorHex?: string;
  codeLang?: CodeLanguage;
}

export interface ImageMeta {
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  thumbByteSize?: number;
  thumbMimeType?: string;
  downscaled?: boolean;
  fileName?: string;
}

export interface DecryptedClipPayload {
  v: 1;
  kind: ClipKind;
  text?: string;
  title?: string;
  tags?: string[];
  smartType?: SmartType;
  smartMeta?: SmartMeta;
  image?: ImageMeta;
}

export interface WireClip {
  id: string;
  kind: ClipKind;
  encPayload: string | null;
  sealed?: boolean;
  dedupHmac?: string | null;
  pinned: boolean;
  burnAfterCopy: boolean;
  hasBlob: boolean;
  blobReady: boolean;
  blobSize: number | null;
  thumbSize: number | null;
  deviceId: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
}

export interface LocalClip {
  id: string;
  kind: ClipKind;
  payload: DecryptedClipPayload | null;
  encPayload: string | null;
  sealed: boolean;
  dedupHmac?: string | null;
  pinned: boolean;
  burnAfterCopy: boolean;
  hasBlob: boolean;
  blobReady: boolean;
  blobSize: number | null;
  thumbSize: number | null;
  deviceId: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  pendingSync?: boolean;
  localThumbUri?: string;
  localFullUri?: string;
  decryptError?: string;
}

export interface DeviceRecord {
  id: string;
  name: string;
  platform: DevicePlatform;
  createdAt: number;
  lastSeenAt: number;
}

export interface VaultSettings {
  defaultTtlMs: number | null;
}

export interface TombstoneRecord {
  clipId: string;
  deletedAt: number;
}

export type SyncEvent =
  | { type: 'clip.created'; clip: WireClip }
  | { type: 'clip.updated'; clip: WireClip }
  | {
      type: 'clip.deleted';
      id: string;
      deletedAt: number;
      reason?: 'deleted' | 'burned' | 'pruned';
    }
  | { type: 'clips.purged'; ids: string[]; purgedAt: number }
  | { type: 'device.revoked'; deviceId: string }
  | { type: 'settings.updated'; settings: VaultSettings };

export interface DerivedVaultKeys {
  /** First 32 lowercase hex chars (128 bits) of SHA-256("cv:id:v1:" || vaultKeyBytes) */
  vaultId: string;
  /** base64url(32B HKDF-SHA256(vaultKey, "", "cv:auth:v1")) */
  authSecret: string;
  /** base64url(32B HKDF-SHA256(vaultKey, "", "cv:enc:v1")) */
  encKeyB64: string;
  /** base64url(32B HKDF-SHA256(vaultKey, "", "cv:dedup:v1")) */
  dedupKeyB64: string;
}

export interface PairingDerivedKeys {
  /** base64url(first 32 bytes of 64-byte PBKDF2-SHA256 output) */
  claimVerifierB64: string;
  /** lowercase hex(SHA-256(claimVerifierBytes)) stored by PairingDO */
  verifierHashHex: string;
  /** base64url(last 32 bytes of 64-byte PBKDF2-SHA256 output) used as AES-256-GCM wrap key */
  wrapKeyB64: string;
}

export interface PairingCodeParts {
  /** 4-char Crockford Base32 server lookup slot */
  slotId: string;
  /** 6-char Crockford Base32 client-only secret PIN (never sent to server) */
  pin: string;
  /** Human-readable XXXX-XXX-XXX representation */
  formatted: string;
}

export interface CfAccessCredentials {
  clientId: string;
  clientSecret: string;
}

export interface QrPairingPayload {
  serverUrl: string;
  vaultKeyB64: string;
  cfAccessClientId?: string;
  cfAccessClientSecret?: string;
}

export interface WrappedPairingContent {
  v: 1;
  vaultKeyB64: string;
  serverUrl?: string;
  cfAccessClientId?: string;
  cfAccessClientSecret?: string;
}

export interface CryptoAdapter {
  readonly name: string;
  randomBytes(length: number): Promise<Uint8Array>;
  sha256(data: Uint8Array): Promise<Uint8Array>;
  deriveVaultKeys(vaultKeyB64: string): Promise<DerivedVaultKeys>;
  encryptText(encKeyB64: string, plaintext: string, aad: string): Promise<string>;
  decryptText(encKeyB64: string, envelope: string, aad: string): Promise<string>;
  encryptBytes(
    encKeyB64: string,
    plaintext: Uint8Array,
    aad: string,
  ): Promise<Uint8Array>;
  decryptBytes(
    encKeyB64: string,
    envelope: Uint8Array,
    aad: string,
  ): Promise<Uint8Array>;
  hmacDedup(dedupKeyB64: string, canonicalText: string): Promise<string>;
  pbkdf2PairingDerive(
    pin: string,
    saltB64: string,
    iterations?: number,
  ): Promise<PairingDerivedKeys>;
}

/* -------------------------------------------------------------------------- */
/* REST API Wire Contracts (aligned with apps/api)                            */
/* -------------------------------------------------------------------------- */

export interface HealthResponse {
  ok: boolean;
  version?: string;
  singleTenant?: boolean;
  storage?: {
    usedBytes: number;
    maxBytes: number;
  };
}

export interface VaultStorageStatusResponse {
  usedBytes: number;
  maxBytes: number;
  singleTenant: boolean;
}

export interface RegisterDeviceRequest {
  authSecret: string;
  deviceId?: string;
  name: string;
  platform: DevicePlatform;
  bootstrapSecret?: string;
}

export interface RegisterDeviceResponse {
  device: DeviceRecord;
  deviceToken: string;
  settings: VaultSettings;
}

export interface ListDevicesResponse {
  devices: DeviceRecord[];
}

export interface DeleteDeviceResponse {
  deleted: true;
  deviceId: string;
}

export interface RotateOwnerRequest {
  newVaultId: string;
}

export interface RotateOwnerResponse {
  ok: true;
  ownerVaultId: string;
}

export interface WsTicketResponse {
  ticket: string;
  expiresAt: number;
}

export interface SettingsResponse {
  settings: VaultSettings;
}

export interface PatchSettingsRequest {
  defaultTtlMs: number | null;
}

export interface ListClipsResponse {
  clips: WireClip[];
  tombstones: TombstoneRecord[];
  serverTime: number;
  settings: VaultSettings;
}

export interface CreateClipRequest {
  id?: string;
  kind: ClipKind;
  encPayload: string;
  dedupHmac?: string | null;
  pinned?: boolean;
  burnAfterCopy?: boolean;
  hasBlob?: boolean;
  ttlMs?: number | null;
}

export interface CreateClipResponse {
  clip: WireClip;
  deduplicated: boolean;
}

export interface PatchClipRequest {
  encPayload?: string;
  dedupHmac?: string | null;
  pinned?: boolean;
  ttlMs?: number | null;
}

export interface PatchClipResponse {
  clip: WireClip;
}

export interface DeleteClipResponse {
  deleted: true;
  id: string;
  deletedAt: number;
}

export interface ConsumeClipResponse {
  id: string;
  encPayload: string;
}

export interface UploadBlobResponse {
  ok: true;
  clipId: string;
  variant: BlobVariant;
  size: number;
  blobReady: boolean;
}

export interface CreatePairingRequest {
  slotId: string;
  saltB64: string;
  verifierHashHex: string;
  wrappedPayload: string;
}

export interface CreatePairingResponse {
  slotId: string;
  expiresAt: number;
}

export interface PairingSaltResponse {
  slotId: string;
  saltB64: string;
  expiresAt: number;
}

export interface ClaimPairingRequest {
  claimVerifierB64: string;
}

export interface ClaimPairingResponse {
  wrappedPayload: string;
}

export type OfflineMutation =
  | {
      mutationId: string;
      kind: 'create';
      clipId: string;
      payload: CreateClipRequest;
      createdAt: number;
      attempts: number;
      nextRetryAt: number;
      lastError?: string;
    }
  | {
      mutationId: string;
      kind: 'patch';
      clipId: string;
      payload: PatchClipRequest;
      createdAt: number;
      attempts: number;
      nextRetryAt: number;
      lastError?: string;
    }
  | {
      mutationId: string;
      kind: 'delete';
      clipId: string;
      createdAt: number;
      attempts: number;
      nextRetryAt: number;
      lastError?: string;
    }
  | {
      mutationId: string;
      kind: 'consume';
      clipId: string;
      createdAt: number;
      attempts: number;
      nextRetryAt: number;
      lastError?: string;
    };
