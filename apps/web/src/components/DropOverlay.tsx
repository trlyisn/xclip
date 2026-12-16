import React from 'react';
import { ImagePlus, ShieldCheck } from 'lucide-react';

interface DropOverlayProps {
  visible: boolean;
}

export const DropOverlay: React.FC<DropOverlayProps> = ({ visible }) => {
  if (!visible) return null;

  return (
    <div
      data-testid="drop-overlay"
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xl transition-opacity"
    >
      <div
        className="glass-modal flex w-full max-w-md flex-col items-center rounded-3xl px-10 py-12 text-center"
        style={{
          borderColor: 'var(--accent-border)',
          boxShadow: '0 0 80px -12px var(--accent-glow), inset 0 1px 0 rgba(255,255,255,0.14)',
        }}
      >
        <div
          className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border"
          style={{
            background: 'var(--accent-surface)',
            borderColor: 'var(--accent-border)',
            color: 'var(--accent-text)',
          }}
        >
          <ImagePlus className="h-8 w-8" strokeWidth={1.75} />
        </div>
        <h2 className="text-xl font-semibold tracking-tight text-white">
          Drop image to encrypt & sync
        </h2>
        <p className="mt-2 text-sm text-zinc-400">
          PNG, JPEG, or WebP up to 10 MB. Encrypted locally with AES-256-GCM before upload.
        </p>
        <div className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-zinc-300">
          <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
          End-to-end encrypted in your browser
        </div>
      </div>
    </div>
  );
};
