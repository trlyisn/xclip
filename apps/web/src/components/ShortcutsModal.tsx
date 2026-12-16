import React from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: ReadonlyArray<{
  title: string;
  items: ReadonlyArray<{ keys: string[]; label: string }>;
}> = [
  {
    title: 'Capture & Search',
    items: [
      { keys: ['Ctrl', 'V'], label: 'Instant paste text or image anywhere' },
      { keys: ['N'], label: 'Compose new note or burn clip' },
      { keys: ['/'], label: 'Focus instant local search' },
      { keys: ['Ctrl', 'K'], label: 'Focus search from anywhere' },
      { keys: ['Esc'], label: 'Clear search or close overlay' },
    ],
  },
  {
    title: 'Clipboard Stream',
    items: [
      { keys: ['1', '–', '9'], label: 'Copy Nth visible clip (or OTP code)' },
      { keys: ['↑', '↓'], label: 'Move focused card selection' },
      { keys: ['Enter'], label: 'Copy focused clip' },
      { keys: ['P'], label: 'Pin or unpin focused clip' },
      { keys: ['E'], label: 'Edit title, text, and #tags' },
      { keys: ['Del'], label: 'Delete clip (with 5-second Undo)' },
      { keys: ['?'], label: 'Toggle this shortcuts sheet' },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass-modal w-full max-w-xl rounded-3xl p-6 text-zinc-100">
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 items-center justify-center rounded-xl border"
              style={{
                background: 'var(--accent-surface)',
                borderColor: 'var(--accent-border)',
                color: 'var(--accent-text)',
              }}
            >
              <Keyboard className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-white">
                Keyboard Shortcuts
              </h2>
              <p className="text-xs text-zinc-400">Built for effortless desktop speed</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 grid gap-6 sm:grid-cols-2">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className="mb-3 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                {group.title}
              </h3>
              <ul className="space-y-2.5">
                {group.items.map((item) => (
                  <li key={item.label} className="flex items-center justify-between gap-3 text-xs">
                    <span className="text-zinc-300">{item.label}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {item.keys.map((k, idx) =>
                        k === '–' ? (
                          <span key={idx} className="text-zinc-500">
                            –
                          </span>
                        ) : (
                          <kbd key={idx} className="kbd-cap">
                            {k}
                          </kbd>
                        ),
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
