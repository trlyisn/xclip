# xclip.lol

> Instant end-to-end encrypted clipboard between desktop and iPhone.

`xclip.lol` pairs a zero-knowledge Cloudflare Workers backend (`apps/api`), a keyboard-first OLED Liquid Glass desktop PWA (`apps/web`), and a lightweight Expo SDK 58 iOS app with a zero-pod local Swift native module (`apps/mobile`).

## Monorepo Workspaces

| Package | Path | Role |
| --- | --- | --- |
| `@xclip/shared` | `packages/shared` | Immutable `cv:*` E2EE protocol (`WebCrypto` + `@noble/*`), smart content detection, dedup canonicalizer, REST/WS sync clients, `OfflineMutationQueue`, WCAG AA OLED accents |
| `@xclip/api` | `apps/api` | Hono 5 Cloudflare Worker + SQLite Durable Objects (`VaultDO`, `PairingDO`, `RegistryDO`) + R2 zero-buffer blob streaming + Workers Static Assets |
| `@xclip/web` | `apps/web` | Vite 8 + React 19 + Tailwind CSS v4 installable desktop PWA with global `Ctrl+V`, drag-and-drop images, keyboard shortcuts, and IndexedDB offline sync |
| `@xclip/mobile` | `apps/mobile` | Expo SDK 58 + Expo Router iOS client + `modules/clip-native` Swift module (`UIPasteControl`, `CryptoKit`/`CommonCrypto`, `AVCaptureSession` QR scanner, `UIScene` App Switcher blur shield) |

See [docs/superpowers/specs/2026-12-16-xclip-design.md](docs/superpowers/specs/2026-12-16-xclip-design.md) for the complete architecture and cryptographic specification.

## Requirements

- Node.js `>= 22` (tested on Node 24 / npm 11)
- Cloudflare account (Free tier Workers + SQLite Durable Objects + R2) for deployment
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

## Branding & Rebranding

Edit [`brand.config.json`](brand.config.json) and run `npm run sync:brand`. Display names, bundle ID, Worker name, R2 bucket name, and PWA manifest update automatically while cryptographic domain separators (`cv:*`) and QR URI scheme (`cvpair://v1`) stay immutable so existing vaults never break.

## Manual CI / CD Workflows

Both GitHub Actions workflows are strictly manual (`workflow_dispatch`):

1. **Deploy Cloudflare (`deploy-cloudflare.yml`):** Verifies brand config, types, lint, and tests, builds `@xclip/web`, and deploys `apps/api` via Wrangler (requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets).
2. **Build Unsigned iOS IPA (`build-ios-ipa.yml`):** Runs a fast Linux verification gate (`verify`), then compiles an unsigned Release `.ipa` on `macos-latest` with milestone-scoped versioning (`scripts/resolve-milestone-patch.js`), CocoaPods caching, `main.jsbundle` verification, and artifact upload (`xclip-v<version>-unsigned.ipa`).
