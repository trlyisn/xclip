export interface ModalGuardInput {
  visible: boolean;
  isLocked: boolean;
  openedSession: number;
  lockSessionId: number;
}

/**
 * Universal Modal Guard:
 * Every <Modal> must hide immediately when the app locks or when its
 * opening lockSessionId is invalidated by a subsequent lockNow() call.
 */
export function isModalAllowed(input: ModalGuardInput): boolean {
  return (
    input.visible &&
    !input.isLocked &&
    input.openedSession === input.lockSessionId
  );
}

/**
 * Delay (ms) before opening a replacement iOS modal after closing an existing modal.
 * Prevents iOS UIKit nested-modal presentation deadlocks.
 */
export const SHEET_TRANSITION_DELAY_MS = 240;
