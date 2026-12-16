import {
  formatDisplayVersion,
  resolveAppVersion,
  resolveBuildNumber,
} from '@/utils/version';

describe('Milestone-scoped version resolver', () => {
  it('uses baseVersion when no override or milestonePatch is set', () => {
    expect(resolveAppVersion({ baseVersion: '1.0.0' })).toBe('1.0.0');
  });

  it('uses APP_VERSION override verbatim (stripping leading v)', () => {
    expect(
      resolveAppVersion({
        baseVersion: '1.0.0',
        appVersionOverride: 'v2.3.4',
        milestonePatch: 12,
      })
    ).toBe('2.3.4');
  });

  it('applies Math.max(basePatch, MILESTONE_PATCH) without touching major.minor', () => {
    expect(
      resolveAppVersion({
        baseVersion: '1.4.0',
        milestonePatch: '3',
      })
    ).toBe('1.4.3');

    expect(
      resolveAppVersion({
        baseVersion: '1.4.5',
        milestonePatch: '2',
      })
    ).toBe('1.4.5');
  });

  it('keeps CI buildNumber isolated from marketing version', () => {
    const version = resolveAppVersion({
      baseVersion: '1.0.0',
      milestonePatch: '1',
    });
    const build = resolveBuildNumber('47');
    expect(version).toBe('1.0.1');
    expect(build).toBe('47');
    expect(formatDisplayVersion(version, build)).toBe('v1.0.1 (47)');
  });

  it('falls back to buildNumber 1 for missing or invalid BUILD_NUMBER', () => {
    expect(resolveBuildNumber(undefined)).toBe('1');
    expect(resolveBuildNumber('')).toBe('1');
    expect(resolveBuildNumber('0')).toBe('1');
    expect(resolveBuildNumber('abc')).toBe('1');
  });
});
