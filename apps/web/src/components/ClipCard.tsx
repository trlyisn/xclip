import React, { useEffect, useMemo, useState } from 'react';
import type { LocalClip } from '@xclip/shared';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Flame,
  Globe,
  Hash,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Maximize2,
  Palette,
  Pencil,
  Pin,
  Trash2,
} from 'lucide-react';
import { formatLanguageLabel, tokenizeCode } from '../utils/syntax';
import { formatBytes, formatOtpDisplay, formatRelativeTime, formatTimeRemaining } from '../utils/time';

interface ClipCardProps {
  clip: LocalClip;
  index: number;
  focused: boolean;
  recentlyCopied: boolean;
  selectionMode?: boolean;
  selected?: boolean;
  thumbUrl?: string | null;
  onRequestThumb?: (clip: LocalClip) => void;
  onToggleSelect?: (clip: LocalClip, shiftKey: boolean) => void;
  onCopy: (clip: LocalClip) => void;
  onCopyFullText?: (clip: LocalClip) => void;
  onDownloadImage?: (clip: LocalClip) => void;
  onConsumeBurn: (clip: LocalClip) => void;
  onTogglePin: (clip: LocalClip) => void;
  onEdit: (clip: LocalClip) => void;
  onDelete: (clip: LocalClip) => void;
  onOpenLightbox: (clip: LocalClip) => void;
  onSelectTag: (tag: string) => void;
  onFocus: () => void;
}

export const ClipCard: React.FC<ClipCardProps> = ({
  clip,
  index,
  focused,
  recentlyCopied,
  selectionMode = false,
  selected = false,
  thumbUrl,
  onRequestThumb,
  onToggleSelect,
  onCopy,
  onCopyFullText,
  onDownloadImage,
  onConsumeBurn,
  onTogglePin,
  onEdit,
  onDelete,
  onOpenLightbox,
  onSelectTag,
  onFocus,
}) => {
  const [expanded, setExpanded] = useState(false);

  const payload = clip.payload;
  const isSealedBurn = clip.sealed || clip.burnAfterCopy;
  const smartType = payload?.smartType ?? 'text';
  const smartMeta = payload?.smartMeta;
  const text = payload?.text ?? '';
  const title = payload?.title;
  const tags = payload?.tags ?? [];

  useEffect(() => {
    if (clip.kind === 'image' && clip.blobReady && !thumbUrl && onRequestThumb) {
      onRequestThumb(clip);
    }
  }, [clip, thumbUrl, onRequestThumb]);

  const codeLines = useMemo(() => {
    if (smartType !== 'code') return [];
    return text.split('\n');
  }, [smartType, text]);

  const displayedCode = useMemo(() => {
    if (smartType !== 'code') return '';
    if (expanded || codeLines.length <= 7) return text;
    return codeLines.slice(0, 7).join('\n');
  }, [smartType, expanded, codeLines, text]);

  const codeTokens = useMemo(() => {
    if (smartType !== 'code') return [];
    return tokenizeCode(displayedCode, smartMeta?.codeLang);
  }, [smartType, displayedCode, smartMeta?.codeLang]);

  const shortcutNumber = index < 9 ? index + 1 : null;
  const expiresLabel = !clip.pinned ? formatTimeRemaining(clip.expiresAt) : null;
  const isLongPlainText = smartType === 'text' && (text.length > 340 || text.split('\n').length > 6);

  return (
    <article
      data-testid={`clip-card-${clip.id}`}
      data-focused={focused ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      onClick={(e) => {
        if (selectionMode && onToggleSelect) {
          onToggleSelect(clip, e.shiftKey);
        } else {
          onFocus();
        }
      }}
      className={`clip-card group relative rounded-2xl p-4 ${selectionMode ? 'cursor-pointer select-none' : ''} ${
        recentlyCopied ? 'clip-copied-flash' : ''
      }`}
    >
      {/* Card Header Row: Checkbox/Shortcut + Badge/Title + Quick Actions */}
      <div className="mb-2.5 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {selectionMode ? (
            <button
              type="button"
              role="checkbox"
              aria-checked={selected}
              aria-label={`Select clip ${title || clip.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect?.(clip, e.shiftKey);
              }}
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                selected
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                  : 'border-white/25 bg-white/[0.04] text-transparent hover:border-white/40'
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={3} />
            </button>
          ) : (
            shortcutNumber !== null && (
              <kbd
                title={`Press ${shortcutNumber} to copy`}
                className="kbd-cap shrink-0 text-[10px] opacity-75 group-hover:opacity-100"
              >
                {shortcutNumber}
              </kbd>
            )
          )}

          {clip.pinned && (
            <span className="accent-badge inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium">
              <Pin className="h-3 w-3" />
              Pinned
            </span>
          )}

          {isSealedBurn && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
              <Flame className="h-3 w-3" />
              Sealed · Burn after paste
            </span>
          )}

          {!isSealedBurn && clip.kind === 'image' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-zinc-300">
              <ImageIcon className="h-3 w-3" />
              Image
            </span>
          )}

          {!isSealedBurn && clip.kind === 'text' && smartType === 'otp' && (
            <span className="accent-badge inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium">
              <KeyRound className="h-3 w-3" />
              2FA Code
            </span>
          )}

          {!isSealedBurn && clip.kind === 'text' && smartType === 'url' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/25 bg-sky-500/12 px-2 py-0.5 text-[11px] font-medium text-sky-200">
              <Globe className="h-3 w-3" />
              {smartMeta?.urlHost || 'Link'}
            </span>
          )}

          {!isSealedBurn && clip.kind === 'text' && smartType === 'color' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-zinc-200">
              <Palette className="h-3 w-3" />
              Color
            </span>
          )}

          {!isSealedBurn && clip.kind === 'text' && smartType === 'code' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-200">
              <Code2 className="h-3 w-3" />
              {formatLanguageLabel(smartMeta?.codeLang)}
            </span>
          )}

          {title && <h3 className="truncate text-sm font-semibold text-white">{title}</h3>}
        </div>

        {/* Action Strip */}
        {!selectionMode && (
          <div className="flex shrink-0 items-center gap-1">
            {!isSealedBurn && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePin(clip);
                  }}
                  aria-label={clip.pinned ? 'Unpin clip' : 'Pin clip'}
                  title={clip.pinned ? 'Unpin (P)' : 'Pin to Vault (P)'}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                    clip.pinned
                      ? 'text-[var(--accent-text)] hover:bg-white/10'
                      : 'text-zinc-500 hover:bg-white/10 hover:text-zinc-200'
                  }`}
                >
                  <Pin className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit(clip);
                  }}
                  aria-label="Edit clip"
                  title="Edit clip (E)"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-white/10 hover:text-zinc-200"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(clip);
              }}
              aria-label="Delete clip"
              title="Delete (Del)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Smart Content Body */}
      {isSealedBurn ? (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-400/20 bg-amber-500/[0.07] p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-amber-100">One-time encrypted secret</p>
            <p className="mt-0.5 text-xs text-amber-200/75">
              Hidden until consumed. Copying decrypts it once and permanently burns it on all devices.
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onConsumeBurn(clip);
            }}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-amber-300/35 bg-amber-500/25 px-3.5 py-2 text-xs font-semibold text-amber-50 transition-colors hover:bg-amber-500/35"
          >
            <Flame className="h-3.5 w-3.5" />
            Copy &amp; Burn
          </button>
        </div>
      ) : clip.decryptError ? (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          Unable to decrypt this clip with the current vault key.
        </div>
      ) : clip.kind === 'image' ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <button
            type="button"
            onClick={(e) => {
              if (selectionMode && onToggleSelect) return;
              e.stopPropagation();
              onOpenLightbox(clip);
            }}
            aria-label="Open fullscreen image preview"
            className="group/img relative flex h-36 w-full shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black sm:w-52"
          >
            {thumbUrl ? (
              <>
                <img
                  src={thumbUrl}
                  alt={title || payload?.image?.fileName || 'Synced clipboard image'}
                  className="h-full w-full object-cover transition-transform duration-200 group-hover/img:scale-[1.02]"
                />
                <span className="absolute right-2 bottom-2 flex h-7 w-7 items-center justify-center rounded-lg bg-black/70 text-white opacity-0 backdrop-blur-md transition-opacity group-hover/img:opacity-100">
                  <Maximize2 className="h-3.5 w-3.5" />
                </span>
              </>
            ) : (
              <div className="thumb-shimmer flex h-full w-full flex-col items-center justify-center gap-1.5 text-[11px] font-medium text-zinc-400">
                <ImageIcon className="h-5 w-5 opacity-45" />
                <span>{clip.blobReady ? 'Decrypting preview…' : 'Encrypting & uploading…'}</span>
              </div>
            )}
          </button>

          <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
            <div className="space-y-1">
              {payload?.image?.fileName && !title && (
                <p className="truncate text-sm font-medium text-zinc-100">
                  {payload.image.fileName}
                </p>
              )}
              <p className="font-mono text-xs text-zinc-400">
                {payload?.image?.width && payload?.image?.height
                  ? `${payload.image.width} × ${payload.image.height}`
                  : 'Image'}
                {' · '}
                {formatBytes(clip.blobSize ?? payload?.image?.byteSize)}
                {payload?.image?.mimeType ? ` · ${payload.image.mimeType.replace('image/', '').toUpperCase()}` : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!clip.blobReady}
                onClick={(e) => {
                  e.stopPropagation();
                  onCopy(clip);
                }}
                className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45"
              >
                {recentlyCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {recentlyCopied ? 'Copied PNG' : 'Copy Image'}
              </button>

              {onDownloadImage && (
                <button
                  type="button"
                  disabled={!clip.blobReady}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDownloadImage(clip);
                  }}
                  aria-label="Download image"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.1] disabled:opacity-45"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </button>
              )}

              <button
                type="button"
                disabled={!clip.blobReady}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLightbox(clip);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.1] disabled:opacity-45"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Fullscreen
              </button>
            </div>
          </div>
        </div>
      ) : smartType === 'otp' && smartMeta?.otpCode ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/55 px-4 py-3">
            <div className="flex items-center gap-3">
              <span
                data-testid="otp-code-pill"
                className="font-mono text-2xl font-semibold tracking-[0.16em] text-white tabular-nums"
              >
                {formatOtpDisplay(smartMeta.otpCode)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCopy(clip);
                }}
                className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
              >
                {recentlyCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {recentlyCopied ? 'Copied' : 'Copy Code'}
              </button>
              {onCopyFullText && text.trim() !== smartMeta.otpCode && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCopyFullText(clip);
                  }}
                  className="rounded-xl border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-white/10 hover:text-white"
                >
                  Full text
                </button>
              )}
            </div>
          </div>
          {text.trim() !== smartMeta.otpCode && (
            <p className="line-clamp-2 text-xs leading-relaxed text-zinc-400">{text}</p>
          )}
        </div>
      ) : smartType === 'url' ? (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <a
            href={smartMeta?.urlHref || text.trim()}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="min-w-0 flex-1 truncate font-mono text-xs text-sky-300 underline-offset-4 hover:underline sm:text-[13px]"
          >
            {text.trim()}
          </a>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={smartMeta?.urlHref || text.trim()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-white/20 hover:bg-white/[0.12]"
            >
              Open
              <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCopy(clip);
              }}
              className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              {recentlyCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {recentlyCopied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      ) : smartType === 'color' && smartMeta?.colorHex ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div
              data-testid="color-swatch"
              className="h-11 w-11 shrink-0 rounded-xl border border-white/20 shadow-inner"
              style={{ backgroundColor: smartMeta.colorHex }}
            />
            <div>
              <p className="font-mono text-base font-semibold tracking-tight text-white">
                {smartMeta.colorHex.toUpperCase()}
              </p>
              {text.trim().toLowerCase() !== smartMeta.colorHex.toLowerCase() && (
                <p className="font-mono text-xs text-zinc-400">{text.trim()}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCopy(clip);
            }}
            className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
          >
            {recentlyCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {recentlyCopied ? 'Copied' : 'Copy Color'}
          </button>
        </div>
      ) : smartType === 'code' ? (
        <div className="space-y-2">
          <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#06070c]">
            <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed">
              <code>
                {codeTokens.map((tok, i) => (
                  <span key={i} className={`tok-${tok.kind}`}>
                    {tok.text}
                  </span>
                ))}
              </code>
            </pre>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCopy(clip);
              }}
              className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-lg border border-white/12 bg-black/75 px-2.5 py-1 text-[11px] font-medium text-zinc-200 backdrop-blur-md transition-colors hover:border-white/25 hover:text-white"
            >
              {recentlyCopied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              {recentlyCopied ? 'Copied' : 'Copy'}
            </button>
          </div>
          {codeLines.length > 7 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpanded((v) => !v);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-zinc-200"
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" /> Show less
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" /> Show all {codeLines.length} lines
                </>
              )}
            </button>
          )}
        </div>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p
              className={`text-[14px] leading-relaxed whitespace-pre-wrap break-words text-zinc-100 ${
                !expanded && isLongPlainText ? 'line-clamp-6' : ''
              }`}
            >
              {text}
            </p>
            {isLongPlainText && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded((v) => !v);
                }}
                className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-zinc-200"
              >
                {expanded ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" /> Collapse
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" /> Expand
                  </>
                )}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCopy(clip);
            }}
            aria-label="Copy clip text"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-white/20 hover:bg-white/[0.12]"
          >
            {recentlyCopied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{recentlyCopied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      )}

      {/* Footer Meta Row: Tags + Timestamps + Pending Sync */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-[11px] text-zinc-500">
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectTag(tag);
              }}
              className="inline-flex items-center gap-0.5 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[11px] text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-white"
            >
              <Hash className="h-2.5 w-2.5 opacity-70" />
              {tag}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          {clip.pendingSync && (
            <span className="inline-flex items-center gap-1 text-amber-300/90">
              <Loader2 className="h-3 w-3 animate-spin" />
              Queued
            </span>
          )}
          {expiresLabel && (
            <span className="inline-flex items-center gap-1" title="Auto-expires from vault">
              <Clock className="h-3 w-3" />
              {expiresLabel}
            </span>
          )}
          <span>{formatRelativeTime(clip.updatedAt)}</span>
        </div>
      </div>
    </article>
  );
};
