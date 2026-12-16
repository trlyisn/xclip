import React, { useEffect, useState } from 'react';
import { Copy, Download, Loader2, Maximize2, Minimize2, X } from 'lucide-react';
import { formatBytes } from '../utils/time';

interface ImageLightboxProps {
  open: boolean;
  title?: string;
  imageUrl: string | null;
  loading: boolean;
  width?: number;
  height?: number;
  byteSize?: number | null;
  mimeType?: string;
  onCopyImage: () => void;
  onClose: () => void;
}

/**
 * Pure #000000 fullscreen distraction-free image lightbox.
 * Aurora background is suppressed whenever this overlay is active.
 */
export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  open,
  title,
  imageUrl,
  loading,
  width,
  height,
  byteSize,
  mimeType,
  onCopyImage,
  onClose,
}) => {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!open) setZoomed(false);
  }, [open]);

  if (!open) return null;

  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
  const downloadName = `${(title || 'xclip-image').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase()}.${ext}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fullscreen Image Viewer"
      data-testid="image-lightbox"
      className="fixed inset-0 z-50 flex flex-col bg-black"
    >
      {/* Clear floating top bar over pure black */}
      <div className="flex items-center justify-between gap-4 px-5 py-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-white">{title || 'Encrypted Image'}</p>
          <p className="mt-0.5 font-mono text-xs text-zinc-400">
            {width && height ? `${width} × ${height}` : 'Original resolution'}
            {byteSize ? ` · ${formatBytes(byteSize)}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            aria-label={zoomed ? 'Fit image to screen' : 'Zoom to actual size'}
            className="glass-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-zinc-100"
          >
            {zoomed ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            {zoomed ? 'Fit' : '100%'}
          </button>

          <button
            type="button"
            onClick={onCopyImage}
            className="accent-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy Image
          </button>

          {imageUrl && (
            <a
              href={imageUrl}
              download={downloadName}
              className="glass-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-zinc-100"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close fullscreen image"
            className="glass-pill flex h-8 w-8 items-center justify-center rounded-full text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Pure black image canvas */}
      <div
        className="flex flex-1 items-center justify-center overflow-auto p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {loading || !imageUrl ? (
          <div className="flex flex-col items-center gap-3 text-zinc-400">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: 'var(--accent-primary)' }} />
            <span className="text-xs">Decrypting original image…</span>
          </div>
        ) : (
          <img
            src={imageUrl}
            alt={title || 'Synced clipboard image'}
            onClick={() => setZoomed((z) => !z)}
            className={
              zoomed
                ? 'max-w-none cursor-zoom-out select-none'
                : 'max-h-[calc(100vh-110px)] max-w-full cursor-zoom-in rounded-lg object-contain select-none'
            }
          />
        )}
      </div>
    </div>
  );
};
