import { evaluateAppStateLockTransition } from '@/services/security/lockPolicy';

describe('evaluateAppStateLockTransition (anti-loop AppState policy)', () => {
  it('records lastBackgroundAt ONLY on background, NEVER on inactive', () => {
    const inactiveRes = evaluateAppStateLockTransition({
      nextState: 'inactive',
      now: 10_000,
      lastBackgroundAt: null,
      lockEnabled: true,
      hasUnlockCredential: true,
      relockTimeoutSec: 0,
      isLocked: false,
      biometricInFlight: false,
    });
    expect(inactiveRes.nextLastBackgroundAt).toBeNull();
    expect(inactiveRes.shouldLock).toBe(false);

    // Returning from inactive (Control Center / Face ID prompt) must NOT lock
    const resumeFromInactive = evaluateAppStateLockTransition({
      nextState: 'active',
      now: 25_000,
      lastBackgroundAt: inactiveRes.nextLastBackgroundAt,
      lockEnabled: true,
      hasUnlockCredential: true,
      relockTimeoutSec: 0,
      isLocked: false,
      biometricInFlight: false,
    });
    expect(resumeFromInactive.shouldLock).toBe(false);

    // Background DOES record timestamp
    const bgRes = evaluateAppStateLockTransition({
      nextState: 'background',
      now: 30_000,
      lastBackgroundAt: null,
      lockEnabled: true,
      hasUnlockCredential: true,
      relockTimeoutSec: 60,
      isLocked: false,
      biometricInFlight: false,
    });
    expect(bgRes.nextLastBackgroundAt).toBe(30_000);
    expect(bgRes.shouldLock).toBe(false);
  });

  it('locks when elapsed background time meets or exceeds relockTimeoutSec', () => {
    const underThreshold = evaluateAppStateLockTransition({
      nextState: 'active',
      now: 89_999,
      lastBackgroundAt: 30_000,
      lockEnabled: true,
      hasUnlockCredential: true,
      relockTimeoutSec: 60,
      isLocked: false,
      biometricInFlight: false,
    });
    expect(underThreshold.shouldLock).toBe(false);
    expect(underThreshold.nextLastBackgroundAt).toBeNull();

    const atThreshold = evaluateAppStateLockTransition({
      nextState: 'active',
      now: 90_000,
      lastBackgroundAt: 30_000,
      lockEnabled: true,
      hasUnlockCredential: true,
      relockTimeoutSec: 60,
      isLocked: false,
      biometricInFlight: false,
    });
    expect(atThreshold.shouldLock).toBe(true);
    expect(atThreshold.nextLastBackgroundAt).toBeNull();
  });

  it('locks immediately on background resume when relockTimeoutSec is 0', () => {
    const res = evaluateAppStateLockTransition({
      nextState: 'active',
      now: 30_001,
      lastBackgroundAt: 30_000,
      lockEnabled: true,
      hasUnlockCredential: true,
      relockTimeoutSec: 0,
      isLocked: false,
      biometricInFlight: false,
    });
    expect(res.shouldLock).toBe(true);
  });

  it('early-returns without re-locking when already locked or biometricInFlight', () => {
    const whileLocked = evaluateAppStateLockTransition({
      nextState: 'active',
      now: 500_000,
      lastBackgroundAt: 10_000,
      lockEnabled: true,
      hasUnlockCredential: true,
      relockTimeoutSec: 0,
      isLocked: true,
      biometricInFlight: false,
    });
    expect(whileLocked.shouldLock).toBe(false);

    const whileBio = evaluateAppStateLockTransition({
      nextState: 'active',
      now: 500_000,
      lastBackgroundAt: 10_000,
      lockEnabled: true,
      hasUnlockCredential: true,
      relockTimeoutSec: 0,
      isLocked: false,
      biometricInFlight: true,
    });
    expect(whileBio.shouldLock).toBe(false);
  });

  it('does not auto-relock when disabled, missing credential, or launch-only (-1)', () => {
    const launchOnly = evaluateAppStateLockTransition({
      nextState: 'active',
      now: 500_000,
      lastBackgroundAt: 10_000,
      lockEnabled: true,
      hasUnlockCredential: true,
      relockTimeoutSec: -1,
      isLocked: false,
      biometricInFlight: false,
    });
    expect(launchOnly.shouldLock).toBe(false);

    const disabled = evaluateAppStateLockTransition({
      nextState: 'active',
      now: 500_000,
      lastBackgroundAt: 10_000,
      lockEnabled: false,
      hasUnlockCredential: true,
      relockTimeoutSec: 0,
      isLocked: false,
      biometricInFlight: false,
    });
    expect(disabled.shouldLock).toBe(false);
  });
});
