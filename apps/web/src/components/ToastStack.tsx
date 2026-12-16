import React from 'react';
import { AlertCircle, Check, Flame, RotateCcw, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  message: string;
  tone: 'default' | 'success' | 'warning' | 'error';
  undoClipId?: string;
  createdAt: number;
  durationMs: number;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onUndoDelete: (clipId: string, toastId: string) => void;
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss, onUndoDelete }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.tone === 'error' ? 'alert' : 'status'}
          className="glass-modal pointer-events-auto relative flex max-w-md items-center gap-3 overflow-hidden rounded-2xl px-4 py-2.5 text-sm text-zinc-100"
        >
          {toast.tone === 'success' && (
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
              style={{ background: 'var(--accent-surface)', color: 'var(--accent-text)' }}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
            </span>
          )}
          {toast.tone === 'warning' && (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-amber-300">
              <Flame className="h-3.5 w-3.5" />
            </span>
          )}
          {toast.tone === 'error' && (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-500/20 text-rose-300">
              <AlertCircle className="h-3.5 w-3.5" />
            </span>
          )}

          <span className="leading-snug font-medium">{toast.message}</span>

          {toast.undoClipId && (
            <button
              type="button"
              onClick={() => onUndoDelete(toast.undoClipId!, toast.id)}
              className="ml-1 inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold transition-colors hover:brightness-110"
              style={{
                background: 'var(--accent-surface)',
                borderColor: 'var(--accent-border)',
                color: 'var(--accent-text)',
              }}
            >
              <RotateCcw className="h-3 w-3" />
              Undo
            </button>
          )}

          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
