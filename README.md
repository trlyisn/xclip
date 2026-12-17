# xclip

> Instant end-to-end encrypted clipboard between desktop and iPhone — hosted at `xclip.lol`.

`xclip` pairs a zero-knowledge Cloudflare Workers backend (`apps/api`), a keyboard-first OLED Liquid Glass desktop PWA (`apps/web`), and a lightweight Expo SDK 58 iOS app with a zero-pod local Swift native module (`apps/mobile`).

## Monorepo Workspaces

| Package | Path | Role |
| --- | --- | --- |
| `@xclip/shared` | `packages/shared` | Immutable `cv:*` E2EE protocol (`WebCrypto` + `@noble/*`), smart content detection, dedup canonicalizer, REST/WS sync clients (with Cloudflare Access Service Token support), `OfflineMutationQueue`, WCAG AA OLED accents |
| `@xclip/api` | `apps/api` | Hono 5 Cloudflare Worker + native RS256 Cloudflare Access JWT gate + SQLite Durable Objects (`VaultDO`, `PairingDO`, `RegistryDO`) + R2 zero-buffer blob streaming + Workers Static Assets |
| `@xclip/web` | `apps/web` | Vite 8 + React 19 + Tailwind CSS v4 installable desktop PWA with global `Ctrl+V`, drag-and-drop images, keyboard shortcuts, and IndexedDB offline sync |
| `@xclip/mobile` | `apps/mobile` | Expo SDK 58 + Expo Router iOS client + `modules/clip-native` Swift module (`UIPasteControl`, `CryptoKit`/`CommonCrypto`, `AVCaptureSession` QR scanner, `UIScene` App Switcher blur shield) |

See [docs/superpowers/specs/2026-12-16-xclip-design.md](docs/superpowers/specs/2026-12-16-xclip-design.md) for the complete architecture and cryptographic specification.

## Requirements

- Node.js `>= 22` (tested on Node 24 / npm 11)
- Cloudflare account (Free tier Workers + SQLite Durable Objects + R2 + Zero Trust Access) for deployment
- GitHub Actions (`macos-latest`) for compiling unsigned Release `.ipa` artifacts for iOS sideloading

## Development Commands

```powershell
# Install all workspace dependencies
npm install

# Run brand check, typecheck, lint, and tests across all workspaces
npm run check

# Sync brand.config.json -> apps/api/wrangler.toml & apps/web/public/manifest.webmanifest
npm run sync:brand

# Local development (run in two terminals)
npm run dev:api   # Wrangler dev on http://127.0.0.1:8787
npm run dev:web   # Vite dev on http://localhost:5173 (proxies /api & /ws -> 8787)

# Production web bundle
npm run build:web
```

## Cloudflare Zero Trust Access Setup Guide (Public-Repo Safe)

This repository is designed to be **safe to publish publicly on GitHub** — zero secrets, tokens, or Access IDs are ever committed to git. `apps/api/wrangler.toml` disables `workers_dev` and `preview_urls` and binds strictly to your custom domain (`xclip.lol`), so no one can bypass Cloudflare Access via `*.workers.dev`.

### 1. Create a Hostname-Based Access Application (NOT Worker-Level!)

> **Important:** Always create a **Self-hosted Hostname-based** Zero Trust Access Application on `xclip.lol`. Do **not** attach a Worker-level Cloudflare Access policy in the Workers dashboard — Worker-level policies intercept and break WebSocket upgrades (`/ws/v1/*`).

1. Open **Cloudflare Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Set the application domain to `xclip.lol` (covering both the PWA and `/api/*` + `/ws/*`).
3. Copy the **Application Audience (AUD) Tag** from the application overview and note your team domain (`<your-team>.cloudflareaccess.com`).

### 2. Add Access Policies & Service Token

Add two policies to your `xclip.lol` Access Application:

1. **Allow (Desktop Browser / PWA):** Action = `Allow`, Include = your personal email or GitHub IdP account. Your browser authenticates once and sends the `CF_Authorization` cookie automatically on REST and WebSocket requests.
2. **Service Auth (iPhone App):**
   - Create a token under **Zero Trust → Access → Service Auth → Service Tokens → Create Service Token** (copy both `CF-Access-Client-Id` and `CF-Access-Client-Secret`).
   - Add a second policy on the `xclip.lol` application: Action = `Service Auth`, Include = `Service Token` → select the token you created.

### 3. Set Cloudflare Worker Secrets (Never Commit to Git)

From `apps/api`, configure the three runtime secrets so the Worker verifies Cloudflare Access RS256 JWTs in-process (defense in depth) and locks first-vault creation:

```powershell
Set-Location apps/api
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN   # e.g. myteam.cloudflareaccess.com
npx wrangler secret put CF_ACCESS_AUD           # Application Audience (AUD) tag
npx wrangler secret put BOOTSTRAP_SECRET        # Strong random secret required for first vault claim
```

When `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` are set, the Worker verifies the `Cf-Access-Jwt-Assertion` header or `CF_Authorization` cookie via RS256 against `https://<team>/cdn-cgi/access/certs` and fails closed (`401 CF_ACCESS_REQUIRED`) before touching any Durable Object or R2 bucket. When `BOOTSTRAP_SECRET` is set, even the very first vault registration requires it (`403 BOOTSTRAP_SECRET_REQUIRED` otherwise).

### 4. One-Time iPhone Pairing (Automatic Service Token Transfer)

1. Open `https://xclip.lol` on your desktop browser and sign in through Cloudflare Access.
2. Create or restore your vault (provide your `BOOTSTRAP_SECRET` on initial first-vault claim).
3. Open **Settings → Vault & Devices → Cloudflare Access** and paste your Service Token (`Client ID` and `Client Secret`) once.
4. Click **Pair iPhone**: the generated QR code (`cvpair://v1?u=...&k=...&ci=...&cs=...`) automatically transfers your server URL, 256-bit vault key, and Cloudflare Access Service Token to the iPhone app in a single scan (10-character pairing codes also carry the encrypted token inside the PBKDF2-wrapped payload).

## Branding & Rebranding

Edit [`brand.config.json`](brand.config.json) and run `npm run sync:brand`. Display names (`xclip`), domain (`xclip.lol`), bundle ID (`lol.xclip.app`), Worker name (`xclip-lol`), R2 bucket name (`xclip-blobs`), and PWA manifest update automatically while cryptographic domain separators (`cv:*`) and QR URI scheme (`cvpair://v1`) remain immutable so existing vaults never break.

## Manual CI / CD Workflows

Both GitHub Actions workflows are strictly manual (`workflow_dispatch`):

1. **Deploy Cloudflare (`deploy-cloudflare.yml`):** Verifies brand config, types, lint, and tests, builds `@xclip/web`, and deploys `apps/api` via Wrangler (requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets).
2. **Build Unsigned iOS IPA (`build-ios-ipa.yml`):** Runs a fast Linux verification gate (`verify`), then compiles an unsigned Release `.ipa` on `macos-latest` with milestone-scoped versioning (`scripts/resolve-milestone-patch.js`), CocoaPods caching, `main.jsbundle` verification, and artifact upload (`xclip-v<version>-unsigned.ipa`).
