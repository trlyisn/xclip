import React from 'react';
import {
  CheckSquare,
  Copy,
  Download,
  Loader2,
  Pin,
  Square,
  Trash2,
  X,
} from 'lucide-react';

interface BatchToolbarProps {
  visibleCount: number;
  copyableTextCount: number;
  readyImageCount: number;
  selectionMode: boolean;
  selectedCount: number;
  selectedTextCount: number;
  selectedImageCount: number;
  allSelected: boolean;
  zipBusy: boolean;
  zipProgress?: string | null;
  onToggleSelectionMode: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onCopyAll: () => void;
  onDownloadAllImages: () => void;
  onBatchPin: () => void;
  onBatchDelete: () => void;
}

export const BatchToolbar: React.FC<BatchToolbarProps> = ({
  visibleCount,
  copyableTextCount,
  readyImageCount,
  selectionMode,
  selectedCount,
  selectedTextCount,
  selectedImageCount,
  allSelected,
  zipBusy,
  zipProgress,
  onToggleSelectionMode,
  onSelectAll,
  onClearSelection,
  onCopyAll,
  onDownloadAllImages,
  onBatchPin,
  onBatchDelete,
}) => {
  if (visibleCount === 0) return null;

  if (selectionMode) {
    const hasSelection = selectedCount > 0;
    return (
      <div
        data-testid="batch-toolbar-selecting"
        className="glass-bar flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2"
        style={{ borderColor: 'var(--accent-border)' }}
      >
        <div className="flex items-center gap-2">
          <span className="accent-badge rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums">
            {selectedCount} selected
          </span>
          <button
            type="button"
            onClick={allSelected ? onClearSelection : onSelectAll}
            className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-white/20 hover:bg-white/[0.09]"
          >
            {allSelected ? <Square className="h-3.5 w-3.5" /> : <CheckSquare className="h-3.5 w-3.5" />}
            {allSelected ? 'Clear' : 'Select All'}
          </button>
          <span className="hidden text-[11px] text-zinc-500 md:inline">
            Shift+Click for range
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {selectedTextCount > 0 && (
            <button
              type="button"
              onClick={onCopyAll}
              className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Selected ({selectedTextCount})
            </button>
          )}

          {selectedImageCount > 0 && (
            <button
              type="button"
              disabled={zipBusy}
              onClick={onDownloadAllImages}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.07] px-3 py-1.5 text-xs font-medium text-white hover:border-white/25 hover:bg-white/[0.12] disabled:opacity-50"
            >
              {zipBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {zipBusy && zipProgress
                ? zipProgress
                : `Download .zip (${selectedImageCount})`}
            </button>
          )}

          <button
            type="button"
            disabled={!hasSelection}
            onClick={onBatchPin}
            className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.1] disabled:opacity-35"
          >
            <Pin className="h-3.5 w-3.5" />
            Pin
          </button>

          <button
            type="button"
            disabled={!hasSelection}
            onClick={onBatchDelete}
            className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/12 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>

          <button
            type="button"
            onClick={onToggleSelectionMode}
            aria-label="Exit selection mode"
            className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="batch-toolbar"
      className="flex flex-wrap items-center justify-between gap-2 px-1"
    >
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-zinc-400 tabular-nums">
          {visibleCount} {visibleCount === 1 ? 'clip' : 'clips'}
        </span>
        <button
          type="button"
          onClick={onToggleSelectionMode}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-white/20 hover:bg-white/[0.09] hover:text-white"
        >
          <CheckSquare className="h-3.5 w-3.5 opacity-80" />
          Select
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {copyableTextCount > 0 && (
          <button
            type="button"
            onClick={onCopyAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.1] hover:text-white"
          >
            <Copy className="h-3.5 w-3.5 opacity-80" />
            Copy All{copyableTextCount > 1 ? ` (${copyableTextCount})` : ''}
          </button>
        )}

        {readyImageCount > 0 && (
          <button
            type="button"
            disabled={zipBusy}
            onClick={onDownloadAllImages}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-white/22 hover:bg-white/[0.12] disabled:opacity-50"
          >
            {zipBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5 opacity-85" />
            )}
            {zipBusy && zipProgress
              ? zipProgress
              : `Download All (${readyImageCount})`}
          </button>
        )}
      </div>
    </div>
  );
};
