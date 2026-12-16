# xclip.lol — Architecture & Cryptographic Design Specification

**Date:** 2026-12-16
**Brand Config:** `brand.config.json` (`xclip.lol` / `lol.xclip.app` / `xclip-lol` / `xclip-blobs`)
**Status:** Active Implementation Blueprint

---

## 1. Product Goal & Constraints

`xclip.lol` is a zero-knowledge, end-to-end encrypted real-time clipboard bridge between a Windows desktop browser/PWA (`apps/web`) and a personal sideloaded iPhone app (`apps/mobile`), hosted on a single Cloudflare Workers + SQLite Durable Objects + R2 free-tier deployment (`apps/api`).

### Core Constraints
- **Zero-knowledge server:** The Cloudflare Worker, Durable Objects, and R2 bucket never receive plaintext clip text, image pixels, vault keys, or pairing PINs.
- **Zero-pod native iOS ergonomics:** One single App ID (`lol.xclip.app`, no extensions) with a local Swift Expo module (`apps/mobile/modules/clip-native`) using exclusively built-in Apple frameworks (`UIKit`, `CryptoKit`, `CommonCrypto`, `AVFoundation`, `ImageIO`, `UniformTypeIdentifiers`) for native `UIPasteControl` (zero "Allow Paste" nag), hardware-accelerated crypto, QR scanning, and `UIScene`-safe App Switcher blur shielding.
- **Zero-surprise Cloudflare free tier:** SQLite-backed Durable Objects with WebSocket hibernation + auto-response `"ping"`/`"pong"`, R2 hard global 5 GB billing safeguard in `RegistryDurableObject`, and manual `workflow_dispatch` CI/CD pipelines.
- **Rebrandability without breaking vaults:** Display metadata lives in `brand.config.json`, while cryptographic domain separators (`cv:*`) and QR scheme (`cvpair://v1`) remain strictly immutable.

---

## 2. Monorepo Structure

```text
.
├── brand.config.json                 # Single source of truth for display & infra naming
├── package.json                      # npm workspaces (Node 24 / TypeScript ~6.0.3 / Vitest 5)
├── tsconfig.base.json                # Shared strict TS config
├── scripts/
│   ├── resolve-milestone-patch.js    # Git-history milestone patch counter for iOS CFBundleShortVersionString
│   └── sync-brand.mjs                # Syncs/validates brand.config.json -> wrangler.toml & manifest.webmanifest
├── .github/workflows/
│   ├── deploy-cloudflare.yml         # Manual workflow_dispatch: verify -> build web -> wrangler deploy
│   └── build-ios-ipa.yml             # Manual workflow_dispatch: Linux verify -> macOS unsigned Release .ipa
├── packages/shared/                  # @xclip/shared — E2EE protocol, smart detection, sync client/queue, OLED accents
├── apps/api/                         # @xclip/api — Hono 5 Worker + VaultDO + PairingDO + RegistryDO + R2 + Static Assets
├── apps/web/                         # @xclip/web — Vite 8 + React 19 + Tailwind v4 OLED Liquid Glass PWA
└── apps/mobile/                      # @xclip/mobile — Expo SDK 58 + Expo Router iOS app + local Swift ClipNative module
```

---

## 3. End-to-End Encryption Protocol (`@xclip/shared`)

All three crypto implementations — WebCrypto (`src/crypto/webCrypto.ts`), `@noble/ciphers` + `@noble/hashes` (`src/crypto/nobleFallback.ts`), and Swift `CryptoKit` + `CommonCrypto` (`apps/mobile/modules/clip-native/ios/NativeCrypto.swift`) — produce byte-for-byte identical outputs.

### 3.1 Immutable Domain Separators
Never derived from `brand.config.json`:
- `DOMAIN_VAULT_ID = "cv:id:v1:"`
- `DOMAIN_AUTH = "cv:auth:v1"`
- `DOMAIN_ENC = "cv:enc:v1"`
- `DOMAIN_DEDUP = "cv:dedup:v1"`
- `DOMAIN_PAIR_AAD_PREFIX = "cv:pair:v1:"`
- `QR_PAIR_PREFIX = "cvpair://v1"`

### 3.2 Key Hierarchy
A vault is defined by a client-generated 256-bit random `vaultKey` (32 bytes, base64url encoded).
- `vaultId = hex(SHA-256("cv:id:v1:" || vaultKeyBytes)).slice(0, 32)` (128-bit lowercase hex)
- `authSecret = base64url(HKDF-SHA256(ikm: vaultKeyBytes, salt: empty, info: "cv:auth:v1", len: 32))`
- `encKeyB64 = base64url(HKDF-SHA256(ikm: vaultKeyBytes, salt: empty, info: "cv:enc:v1", len: 32))`
- `dedupKeyB64 = base64url(HKDF-SHA256(ikm: vaultKeyBytes, salt: empty, info: "cv:dedup:v1", len: 32))`

The server stores only `SHA-256(authSecret)` and per-device `SHA-256(deviceToken)` (compared in constant time).

### 3.3 Envelopes & Associated Data (AAD)
- **Clip JSON envelope (`v1.<iv_b64u>.<ct_and_tag_b64u>`):**
  - AES-256-GCM, 12-byte random IV, 16-byte authentication tag appended to ciphertext.
  - AAD: `clip:<vaultId>:<clipId>`.
- **Binary blob envelope (`[0x01][12B IV][ciphertext][16B tag]`):**
  - AES-256-GCM over raw image/thumbnail bytes.
  - AAD: `blob:<vaultId>:<clipId>:<variant>` (`full` | `thumb`).
- **Blind Deduplication HMAC:**
  - `dedupHmac = base64url(HMAC-SHA256(dedupKey, canonicalizeForDedup(text)))` where canonicalization converts CRLF/CR to LF and trims outer whitespace without modifying the encrypted plaintext.
  - Server auto-deduplicates ONLY unpinned, non-burn text clips and **never overwrites `enc_payload`** (preserving the original `clipId` AAD binding); it refreshes `updated_at` and `expires_at` and returns `{ clip, deduplicated: true }`.

### 3.4 Pairing Protocols
1. **QR Code (`cvpair://v1?u=<serverUrl>&k=<vaultKeyB64>`):** Instant offline transfer configuring both server URL and 256-bit vault key in one scan.
2. **10-Character Code (`XXXX-XXX-XXX` Crockford Base32):**
   - `slotId` = first 4 chars (20-bit server lookup key).
   - `pin` = last 6 chars (30-bit client-only secret, never transmitted to the server).
   - `PBKDF2-HMAC-SHA256(pin, 16B random salt, 300_000 iterations) -> 64 bytes`:
     - First 32 bytes = `claimVerifier` (`verifierHashHex = hex(SHA-256(claimVerifier))` stored in `PairingDO`).
     - Last 32 bytes = `wrapKey` (AES-256-GCM key wrapping `{ v: 1, vaultKeyB64, serverUrl }` with AAD `cv:pair:v1:<SLOTID>`).
   - Server enforces **120-second TTL** (via DO alarm) and **3-attempt hard burn** (`410 PAIRING_BURNED`).
3. **Recovery Key:** 32-byte `vaultKey` encoded in 52-char Crockford Base32 grouped `XXXX-XXXX-...` (13 groups, tolerant of `O/0`, `I/L/1`, case, and hyphens).

---

## 4. Backend Architecture (`apps/api`)

- **Worker + Static Assets:** Hono 5 serves `/api/v1/*` and `/ws/v1/*` first (`run_worker_first`) and delegates all other routes to Workers Static Assets (`apps/web/dist`) with SPA fallback.
- **`RegistryDurableObject` (SQLite):** Enforces single-tenant first-vault ownership lock (`SINGLE_TENANT=true`, rotatable via `POST /api/v1/vault/:vaultId/rotate-owner` or `BOOTSTRAP_SECRET`) and tracks atomic global R2 usage capped at `MAX_GLOBAL_R2_BYTES = 5 GiB` (`507 Insufficient Storage` on overflow).
- **`VaultDurableObject` (SQLite + Hibernatable WebSockets + Alarms):**
  - Stores vault metadata, devices, short-lived SQLite-backed `ws_tickets`, clips, tombstones (30d), and orphaned `pending_blobs` (10m GC).
  - Auto-responds `"ping" -> "pong"` via `setWebSocketAutoResponse` (0 duration billed).
  - Enforces 200 unpinned clip cap and true atomic single-use **burn-after-paste** (text-only, sealed stub with `encPayload: null` in list/WS, atomic read+delete on `POST /clips/:id/consume`, `410 Gone` on replay).
  - Closes revoked device sockets immediately with code `4001 DEVICE_REVOKED`.
  - Batches R2 blob deletions in chunks of 500 inside `alarm()`.
- **Zero-Buffer 10 MB Blob Streaming:** `PUT /api/v1/vault/:vaultId/blobs/:clipId/:variant` validates `Content-Length` (`29 < len <= 10 MB`), checks auth and reserves R2 quota, and streams `request.body` through `FixedLengthStream` directly into R2 without buffering in Worker memory.

---

## 5. Desktop PWA (`apps/web`) & iOS App (`apps/mobile`)

- **Unified Visual Language:** Pure `#000000` / `#05050A` OLED dark canvas, frosted Liquid Glass overlays with `1px` specular borders, subtle GPU/SVG Aurora ambient light (disabled on fullscreen media viewers and lock screens), and 6 shared WCAG AA (>= 4.5:1) accent themes (`cobalt`, `violet`, `emerald`, `amber`, `rose`, `ice`).
- **Desktop Ergonomics (`apps/web`):** Global `Ctrl+V` capture (text + images with 320px canvas thumbnails), drag-and-drop image upload, keyboard-first navigation (`/`, `Ctrl+K`, `1`–`9`, `↑`/`↓`, `Enter`, `P`, `E`, `Del` + 5s Undo, `N`, `?`), synchronous `ClipboardItem({ 'image/png': Promise<Blob> })` copy for Chrome/Edge, and IndexedDB offline cache + `OfflineMutationQueue`.
- **iOS Ergonomics & Security (`apps/mobile` + `clip-native`):**
  - Zero-flash `#000000` boot cover until Zustand stores hydrate.
  - Anti-loop `AppState` re-lock policy (`background` only, never `inactive`), Face ID + SecureStore salted PIN lock (portrait + landscape), universal `<Modal>` guard (`visible && !isLocked && openedSession === lockSessionId`), and native `UIScene` App Switcher blur shield.
  - 60fps scrolling discipline (zero live `BlurView` inside scrollable rows).
  - Deep links (`xclip://capture?text=...&burn=0|1`, `xclip://copy-latest`) for Apple Shortcuts / Action Button / Back Tap.
  - Milestone-scoped `CFBundleShortVersionString` via `scripts/resolve-milestone-patch.js` and strictly monotonic CI `CFBundleVersion` (`github.run_number`).
