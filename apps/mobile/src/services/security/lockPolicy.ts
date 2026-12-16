export type SimpleAppState = 'active' | 'background' | 'inactive' | 'unknown' | 'extension';

/**
 * Re-lock timeout in seconds after entering 'background'.
 * 0  = Lock immediately upon returning from background
 * -1 = Cold boot only (never auto-relock on background)
 */
export type RelockTimeoutOption = 0 | 30 | 60 | 300 | 900 | -1;

export interface LockTransitionInput {
  nextState: SimpleAppState;
  now: number;
  lastBackgroundAt: number | null;
  lockEnabled: boolean;
  hasUnlockCredential: boolean;
  relockTimeoutSec: RelockTimeoutOption;
  isLocked: boolean;
  biometricInFlight: boolean;
}

export interface LockTransitionDecision {
  nextLastBackgroundAt: number | null;
  shouldLock: boolean;
}

/**
 * Pure anti-loop AppState transition policy (Slate architecture):
 * - Records lastBackgroundAt ONLY on 'background' (NEVER 'inactive' — avoids Face ID / Control Center loops).
 * - Early-returns on 'active' if already locked or biometric prompt is in flight.
 */
export function evaluateAppStateLockTransition(
  input: LockTransitionInput
): LockTransitionDecision {
  const {
    nextState,
    now,
    lastBackgroundAt,
    lockEnabled,
    hasUnlockCredential,
    relockTimeoutSec,
    isLocked,
    biometricInFlight,
  } = input;

  if (nextState === 'background') {
    return {
      nextLastBackgroundAt: lastBackgroundAt ?? now,
      shouldLock: false,
    };
  }

  if (nextState !== 'active') {
    // 'inactive' / 'unknown' / 'extension': preserve background timestamp, never trigger lock.
    return {
      nextLastBackgroundAt: lastBackgroundAt,
      shouldLock: false,
    };
  }

  // Returning to 'active'
  if (isLocked || biometricInFlight) {
    return {
      nextLastBackgroundAt: null,
      shouldLock: false,
    };
  }

  if (!lockEnabled || !hasUnlockCredential || relockTimeoutSec < 0 || lastBackgroundAt === null) {
    return {
      nextLastBackgroundAt: null,
      shouldLock: false,
    };
  }

  const elapsedMs = Math.max(0, now - lastBackgroundAt);
  const thresholdMs = relockTimeoutSec * 1000;

  return {
    nextLastBackgroundAt: null,
    shouldLock: elapsedMs >= thresholdMs,
  };
}

export const RELOCK_TIMEOUT_OPTIONS: readonly { value: RelockTimeoutOption; label: string }[] = [
  { value: 0, label: 'Immediately' },
  { value: 30, label: '30 seconds' },
  { value: 60, label: '1 minute' },
  { value: 300, label: '5 minutes' },
  { value: 900, label: '15 minutes' },
  { value: -1, label: 'On app launch only' },
];
