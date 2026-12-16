import React, { useEffect, useState } from 'react';
import { Flame, Hash, Pin, Plus, Save, X } from 'lucide-react';

export interface ClipEditorInitial {
  mode: 'create' | 'edit';
  clipId?: string;
  kind?: 'text' | 'image';
  text?: string;
  title?: string;
  tags?: string[];
  pinned?: boolean;
  burnAfterCopy?: boolean;
}

interface ClipEditorModalProps {
  initial: ClipEditorInitial | null;
  onClose: () => void;
  onSubmit: (data: {
    mode: 'create' | 'edit';
    clipId?: string;
    text: string;
    title: string;
    tags: string[];
    pinned: boolean;
    burnAfterCopy: boolean;
  }) => Promise<void>;
}

export const ClipEditorModal: React.FC<ClipEditorModalProps> = ({ initial, onClose, onSubmit }) => {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [pinned, setPinned] = useState(false);
  const [burnAfterCopy, setBurnAfterCopy] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!initial) return;
    setTitle(initial.title ?? '');
    setText(initial.text ?? '');
    setTags(initial.tags ?? []);
    setTagDraft('');
    setPinned(Boolean(initial.pinned));
    setBurnAfterCopy(Boolean(initial.burnAfterCopy));
    setSaving(false);
  }, [initial]);

  if (!initial) return null;

  const isCreate = initial.mode === 'create';
  const isImageEdit = !isCreate && initial.kind === 'image';

  const commitTag = (raw: string) => {
    const clean = raw.replace(/^#+/, '').trim().toLowerCase().replace(/\s+/g, '-');
    if (clean && !tags.includes(clean) && tags.length < 8) {
      setTags((prev) => [...prev, clean]);
    }
    setTagDraft('');
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (isCreate && !text.trim()) return;

    const finalTags = [...tags];
    const pendingTag = tagDraft.replace(/^#+/, '').trim().toLowerCase().replace(/\s+/g, '-');
    if (pendingTag && !finalTags.includes(pendingTag)) {
      finalTags.push(pendingTag);
    }

    setSaving(true);
    try {
      await onSubmit({
        mode: initial.mode,
        clipId: initial.clipId,
        text,
        title: title.trim(),
        tags: finalTags,
        pinned: burnAfterCopy ? false : pinned,
        burnAfterCopy: isCreate ? burnAfterCopy : false,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isCreate ? 'New Encrypted Note' : 'Edit Clip'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSave}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            void handleSave();
          }
        }}
        className="glass-modal w-full max-w-xl rounded-3xl p-6 text-zinc-100"
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-white">
              {isCreate ? 'Compose Encrypted Note' : 'Edit Clip'}
            </h2>
            <p className="text-xs text-zinc-400">
              Press <kbd className="kbd-cap">Ctrl</kbd> + <kbd className="kbd-cap">Enter</kbd> to
              save & encrypt
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor="clip-editor-title" className="mb-1.5 block text-xs font-medium text-zinc-400">
              Title (optional)
            </label>
            <input
              id="clip-editor-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Prod API token, Wi-Fi password, SQL snippet…"
              className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[var(--accent-border)] focus:outline-none"
            />
          </div>

          {!isImageEdit && (
            <div>
              <label htmlFor="clip-editor-body" className="mb-1.5 block text-xs font-medium text-zinc-400">
                Content
              </label>
              <textarea
                id="clip-editor-body"
                autoFocus
                rows={6}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Write or paste encrypted text, code, links, or secrets…"
                className="w-full resize-y rounded-xl border border-white/10 bg-white/[0.04] p-3.5 font-mono text-sm leading-relaxed text-white placeholder-zinc-500 focus:border-[var(--accent-border)] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="clip-editor-tags" className="mb-1.5 block text-xs font-medium text-zinc-400">
              Tags
            </label>
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="accent-badge inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
                >
                  <Hash className="h-3 w-3" />
                  {tag}
                  <button
                    type="button"
                    onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                    aria-label={`Remove tag ${tag}`}
                    className="ml-0.5 rounded-full hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <input
                id="clip-editor-tags"
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
                    e.preventDefault();
                    commitTag(tagDraft);
                  } else if (e.key === 'Backspace' && !tagDraft && tags.length > 0) {
                    setTags((prev) => prev.slice(0, -1));
                  }
                }}
                placeholder={tags.length === 0 ? 'Add #tags (press Enter)…' : 'Add tag…'}
                className="min-w-[110px] flex-1 bg-transparent py-0.5 text-xs text-white placeholder-zinc-500 focus:outline-none"
              />
              {tagDraft.trim() && (
                <button
                  type="button"
                  onClick={() => commitTag(tagDraft)}
                  className="inline-flex items-center gap-0.5 rounded-lg bg-white/10 px-2 py-0.5 text-[11px] text-zinc-200 hover:bg-white/15"
                >
                  <Plus className="h-3 w-3" />
                  Add
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={burnAfterCopy}
              onClick={() => setPinned((p) => !p)}
              aria-pressed={pinned && !burnAfterCopy}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${
                pinned && !burnAfterCopy
                  ? 'accent-badge'
                  : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/20'
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              {pinned && !burnAfterCopy ? 'Pinned in Vault' : 'Pin to Vault'}
            </button>

            {isCreate && (
              <button
                type="button"
                onClick={() => {
                  setBurnAfterCopy((b) => {
                    const next = !b;
                    if (next) setPinned(false);
                    return next;
                  });
                }}
                aria-pressed={burnAfterCopy}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                  burnAfterCopy
                    ? 'border-amber-400/40 bg-amber-500/20 text-amber-200'
                    : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/20'
                }`}
              >
                <Flame className="h-3.5 w-3.5" />
                Burn after paste (15m max)
              </button>
            )}
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-white/10 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.08] hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || (isCreate && !text.trim())}
            className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Encrypting…' : isCreate ? 'Encrypt & Sync' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
};
