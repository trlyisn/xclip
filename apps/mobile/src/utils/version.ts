export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
}

export interface ResolveAppVersionInput {
  baseVersion: string;
  appVersionOverride?: string | null;
  milestonePatch?: string | number | null;
}

export function parseSemver(version: string): ParsedSemver {
  const cleaned = version.trim().replace(/^v/i, '');
  const parts = cleaned.split('.');
  const major = Number.parseInt(parts[0] ?? '1', 10);
  const minor = Number.parseInt(parts[1] ?? '0', 10);
  const patch = Number.parseInt(parts[2] ?? '0', 10);

  return {
    major: Number.isFinite(major) && major >= 0 ? major : 1,
    minor: Number.isFinite(minor) && minor >= 0 ? minor : 0,
    patch: Number.isFinite(patch) && patch >= 0 ? patch : 0,
  };
}

/**
 * Resolves the iOS marketing version (CFBundleShortVersionString).
 * Milestone-scoped: never splices CI BUILD_NUMBER into the patch digit.
 */
export function resolveAppVersion(input: ResolveAppVersionInput): string {
  const override = input.appVersionOverride?.trim();
  if (override) {
    return override.replace(/^v/i, '');
  }

  const parsed = parseSemver(input.baseVersion);
  let resolvedPatch = parsed.patch;

  if (input.milestonePatch !== undefined && input.milestonePatch !== null && input.milestonePatch !== '') {
    const numericPatch =
      typeof input.milestonePatch === 'number'
        ? input.milestonePatch
        : Number.parseInt(String(input.milestonePatch).trim(), 10);
    if (Number.isFinite(numericPatch) && numericPatch >= 0) {
      resolvedPatch = Math.max(parsed.patch, Math.floor(numericPatch));
    }
  }

  return `${parsed.major}.${parsed.minor}.${resolvedPatch}`;
}

/**
 * Resolves the monotonic iOS CFBundleVersion strictly from BUILD_NUMBER.
 */
export function resolveBuildNumber(buildNumberEnv?: string | number | null): string {
  if (buildNumberEnv === undefined || buildNumberEnv === null) {
    return '1';
  }
  const trimmed = String(buildNumberEnv).trim();
  if (/^\d+$/.test(trimmed) && Number.parseInt(trimmed, 10) > 0) {
    return String(Number.parseInt(trimmed, 10));
  }
  return '1';
}

export function formatDisplayVersion(version: string, buildNumber: string): string {
  return `v${version} (${buildNumber})`;
}
