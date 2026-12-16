#!/usr/bin/env node
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const MOBILE_PKG_REL = 'apps/mobile/package.json';
const MOBILE_PKG_ABS = path.join(REPO_ROOT, MOBILE_PKG_REL);

function parseMajorMinor(version) {
  if (typeof version !== 'string') return null;
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (!match) return null;
  return `${match[1]}.${match[2]}`;
}

function runGit(args, cwd = REPO_ROOT) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function readPackageVersionAtCommit(sha, relPath = MOBILE_PKG_REL, cwd = REPO_ROOT) {
  try {
    const raw = runGit(['show', `${sha}:${relPath}`], cwd);
    const parsed = JSON.parse(raw);
    return typeof parsed.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

/**
 * Walks `git log --format=%H -- apps/mobile/package.json` newest -> oldest to
 * find the oldest contiguous commit sharing the current `major.minor` release
 * line, then counts commits since that milestone anchor.
 */
function resolveMilestonePatch(options = {}) {
  const cwd = options.cwd ?? REPO_ROOT;
  const pkgRel = options.packageRelPath ?? MOBILE_PKG_REL;
  const pkgAbs = path.join(cwd, pkgRel);

  if (!fs.existsSync(pkgAbs)) {
    return 0;
  }

  let currentVersion;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgAbs, 'utf8'));
    currentVersion = pkg.version;
  } catch {
    return 0;
  }

  const targetLine = parseMajorMinor(currentVersion);
  if (!targetLine) {
    return 0;
  }

  let logOut;
  try {
    logOut = runGit(['log', '--format=%H', '--', pkgRel], cwd);
  } catch {
    return 0;
  }

  if (!logOut) {
    return 0;
  }

  const commits = logOut
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let milestoneSha = null;
  for (const sha of commits) {
    const version = readPackageVersionAtCommit(sha, pkgRel, cwd);
    const line = parseMajorMinor(version);
    if (line === targetLine) {
      milestoneSha = sha;
    } else {
      break;
    }
  }

  if (!milestoneSha) {
    return 0;
  }

  try {
    const countStr = runGit(['rev-list', '--count', `${milestoneSha}..HEAD`], cwd);
    const count = Number.parseInt(countStr, 10);
    return Number.isFinite(count) && count >= 0 ? count : 0;
  } catch {
    return 0;
  }
}

if (require.main === module) {
  const patch = resolveMilestonePatch();
  process.stdout.write(`${patch}\n`);
}

module.exports = {
  parseMajorMinor,
  resolveMilestonePatch,
};
