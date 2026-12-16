import React, { useRef, useState } from 'react';
import { Flame, ImagePlus, SendHorizontal } from 'lucide-react';

interface QuickCaptureBarProps {
  onSendText: (text: string, options: { burnAfterCopy: boolean }) => Promise<void>;
  onUploadImage: (file: File) => Promise<void>;
  busy?: boolean;
}

export const QuickCaptureBar: React.FC<QuickCaptureBarProps> = ({
  onSendText,
  onUploadImage,
  busy = false,
}) => {
  const [draft, setDraft] = useState('');
  const [burnAfterCopy, setBurnAfterCopy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || busy) return;
    setDraft('');
    const burn = burnAfterCopy;
    setBurnAfterCopy(false);
    await onSendText(trimmed, { burnAfterCopy: burn });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onUploadImage(file);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="glass-bar flex items-center gap-2 rounded-2xl p-2 transition-all focus-within:border-[var(--accent-border)]"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Upload image file"
      />

      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        title="Encrypt and upload an image (or press Ctrl+V / drag & drop)"
        aria-label="Upload image"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:border-white/20 hover:bg-white/[0.09] hover:text-white"
      >
        <ImagePlus className="h-4 w-4" />
      </button>

      <input
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={
          burnAfterCopy
            ? 'Type a one-time secret (sealed & burned after paste)…'
            : 'Paste anywhere with Ctrl+V, drop an image, or type a quick clip…'
        }
        aria-label="Quick capture text"
        className="min-w-0 flex-1 bg-transparent px-1.5 text-sm text-white placeholder-zinc-500 focus:outline-none"
      />

      <button
        type="button"
        onClick={() => setBurnAfterCopy((b) => !b)}
        aria-pressed={burnAfterCopy}
        title="Seal as burn-after-paste (vanishes on all devices after a single copy)"
        className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
          burnAfterCopy
            ? 'border-amber-400/40 bg-amber-500/20 text-amber-200'
            : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/20 hover:text-zinc-200'
        }`}
      >
        <Flame className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Burn</span>
      </button>

      <button
        type="submit"
        disabled={!draft.trim() || busy}
        aria-label="Send encrypted clip"
        className="accent-btn inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-35"
      >
        <SendHorizontal className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Send</span>
      </button>
    </form>
  );
};
