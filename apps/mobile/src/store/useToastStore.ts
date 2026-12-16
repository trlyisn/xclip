import { create } from 'zustand';
import type { ToastAction, ToastMessage } from '@/components/ToastBanner';

interface ToastState {
  current: ToastMessage | null;
  show: (
    text: string,
    options?: {
      tone?: ToastMessage['tone'];
      action?: ToastAction;
      durationMs?: number;
    }
  ) => void;
  dismiss: () => void;
}

let nextToastId = 1;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;

export const useToastStore = create<ToastState>((set) => ({
  current: null,
  show: (text, options) => {
    if (dismissTimer) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
    const id = nextToastId++;
    const duration = options?.durationMs ?? (options?.action ? 5000 : 2400);
    set({
      current: {
        id,
        text,
        tone: options?.tone ?? 'default',
        action: options?.action,
      },
    });
    dismissTimer = setTimeout(() => {
      dismissTimer = null;
      set((state) => (state.current?.id === id ? { current: null } : state));
    }, duration);
  },
  dismiss: () => {
    if (dismissTimer) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
    set({ current: null });
  },
}));
