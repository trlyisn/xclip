import { isModalAllowed } from '@/services/security/modalGuard';
import { useSecurityUiStore } from '@/store/useSecurityUiStore';

describe('Universal Modal Guard & Security UI Store', () => {
  beforeEach(() => {
    useSecurityUiStore.setState({
      isLocked: false,
      lockSessionId: 1,
      biometricInFlight: false,
    });
  });

  it('allows modal only when visible, unlocked, and opened in current lockSessionId', () => {
    expect(
      isModalAllowed({
        visible: true,
        isLocked: false,
        openedSession: 1,
        lockSessionId: 1,
      })
    ).toBe(true);

    expect(
      isModalAllowed({
        visible: false,
        isLocked: false,
        openedSession: 1,
        lockSessionId: 1,
      })
    ).toBe(false);

    expect(
      isModalAllowed({
        visible: true,
        isLocked: true,
        openedSession: 1,
        lockSessionId: 1,
      })
    ).toBe(false);

    expect(
      isModalAllowed({
        visible: true,
        isLocked: false,
        openedSession: 1,
        lockSessionId: 2,
      })
    ).toBe(false);
  });

  it('invalidates open modals permanently across lockNow -> unlock cycle', () => {
    const openedSession = useSecurityUiStore.getState().lockSessionId;
    expect(
      isModalAllowed({
        visible: true,
        isLocked: useSecurityUiStore.getState().isLocked,
        openedSession,
        lockSessionId: useSecurityUiStore.getState().lockSessionId,
      })
    ).toBe(true);

    // App locks -> increments lockSessionId
    useSecurityUiStore.getState().lockNow();
    expect(useSecurityUiStore.getState().isLocked).toBe(true);
    expect(useSecurityUiStore.getState().lockSessionId).toBe(openedSession + 1);
    expect(
      isModalAllowed({
        visible: true,
        isLocked: useSecurityUiStore.getState().isLocked,
        openedSession,
        lockSessionId: useSecurityUiStore.getState().lockSessionId,
      })
    ).toBe(false);

    // Even after unlock, stale modal opened before lock stays dismissed
    useSecurityUiStore.getState().unlock();
    expect(useSecurityUiStore.getState().isLocked).toBe(false);
    expect(
      isModalAllowed({
        visible: true,
        isLocked: useSecurityUiStore.getState().isLocked,
        openedSession,
        lockSessionId: useSecurityUiStore.getState().lockSessionId,
      })
    ).toBe(false);
  });
});
