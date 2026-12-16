#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const checkOnly = process.argv.includes('--check');

const brandPath = path.join(REPO_ROOT, 'brand.config.json');
const brand = JSON.parse(fs.readFileSync(brandPath, 'utf8'));

const issues = [];
const updated = [];

function syncWranglerToml() {
  const wranglerPath = path.join(REPO_ROOT, 'apps', 'api', 'wrangler.toml');
  if (!fs.existsSync(wranglerPath)) {
    if (checkOnly) {
      issues.push(`Missing ${path.relative(REPO_ROOT, wranglerPath)}`);
    } else {
      console.warn(
        `[sync-brand] Skipping missing ${path.relative(REPO_ROOT, wranglerPath)}`,
      );
    }
    return;
  }

  const original = fs.readFileSync(wranglerPath, 'utf8');
  let next = original;

  const nameRe = /^name\s*=\s*"[^"]*"/m;
  const bucketRe = /^bucket_name\s*=\s*"[^"]*"/m;

  if (nameRe.test(next)) {
    next = next.replace(nameRe, `name = "${brand.workerName}"`);
  } else {
    issues.push('apps/api/wrangler.toml is missing top-level `name = "..."`');
  }

  if (bucketRe.test(next)) {
    next = next.replace(bucketRe, `bucket_name = "${brand.r2BucketName}"`);
  } else {
    issues.push('apps/api/wrangler.toml is missing `bucket_name = "..."`');
  }

  if (next !== original) {
    if (checkOnly) {
      issues.push(
        `apps/api/wrangler.toml is out of sync with brand.config.json (expected name="${brand.workerName}", bucket_name="${brand.r2BucketName}")`,
      );
    } else {
      fs.writeFileSync(wranglerPath, next, 'utf8');
      updated.push('apps/api/wrangler.toml');
    }
  }
}

function syncWebManifest() {
  const manifestPath = path.join(
    REPO_ROOT,
    'apps',
    'web',
    'public',
    'manifest.webmanifest',
  );
  if (!fs.existsSync(manifestPath)) {
    if (checkOnly) {
      issues.push(`Missing ${path.relative(REPO_ROOT, manifestPath)}`);
    } else {
      console.warn(
        `[sync-brand] Skipping missing ${path.relative(REPO_ROOT, manifestPath)}`,
      );
    }
    return;
  }

  const original = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(original);
  const needsUpdate =
    manifest.name !== brand.displayName ||
    manifest.short_name !== brand.shortName ||
    manifest.description !== brand.tagline;

  if (needsUpdate) {
    if (checkOnly) {
      issues.push(
        `apps/web/public/manifest.webmanifest is out of sync with brand.config.json (expected name="${brand.displayName}", short_name="${brand.shortName}", description="${brand.tagline}")`,
      );
    } else {
      manifest.name = brand.displayName;
      manifest.short_name = brand.shortName;
      manifest.description = brand.tagline;
      fs.writeFileSync(
        manifestPath,
        `${JSON.stringify(manifest, null, 2)}\n`,
        'utf8',
      );
      updated.push('apps/web/public/manifest.webmanifest');
    }
  }
}

syncWranglerToml();
syncWebManifest();

if (issues.length > 0) {
  for (const issue of issues) {
    console.error(`[sync-brand] ERROR: ${issue}`);
  }
  console.error('[sync-brand] Run `npm run sync:brand` to synchronize brand config.');
  process.exit(1);
}

if (checkOnly) {
  console.log(
    `[sync-brand] OK (${brand.displayName} / ${brand.workerName} / ${brand.r2BucketName})`,
  );
} else if (updated.length > 0) {
  console.log(`[sync-brand] Updated: ${updated.join(', ')}`);
} else {
  console.log('[sync-brand] Already in sync.');
}
