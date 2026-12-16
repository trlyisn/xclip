import { create } from 'zustand';

export interface SecurityUiState {
  isLocked: boolean;
  lockSessionId: number;
  biometricInFlight: boolean;
  lockNow: () => void;
  unlock: () => void;
  setBiometricInFlight: (inFlight: boolean) => void;
  resetSecurityUi: () => void;
}

export const useSecurityUiStore = create<SecurityUiState>((set) => ({
  isLocked: false,
  lockSessionId: 1,
  biometricInFlight: false,
  lockNow: () =>
    set((state) => ({
      isLocked: true,
      lockSessionId: state.lockSessionId + 1,
      biometricInFlight: false,
    })),
  unlock: () =>
    set({
      isLocked: false,
      biometricInFlight: false,
    }),
  setBiometricInFlight: (inFlight) =>
    set({
      biometricInFlight: inFlight,
    }),
  resetSecurityUi: () =>
    set((state) => ({
      isLocked: false,
      lockSessionId: state.lockSessionId + 1,
      biometricInFlight: false,
    })),
}));
