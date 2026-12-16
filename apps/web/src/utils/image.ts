export type ImageQualityPreset = 'balanced' | 'high';

export interface PreparedImage {
  fullBytes: Uint8Array;
  thumbBytes: Uint8Array;
  width: number;
  height: number;
  mimeType: string;
  byteSize: number;
  thumbByteSize: number;
  downscaled: boolean;
}

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB hard worker cap (leave margin for 29B crypto envelope)
const SAFE_MAX_PAYLOAD_BYTES = MAX_IMAGE_BYTES - 1024;
const THUMB_MAX_DIMENSION = 320;

interface DecodedSurface {
  width: number;
  height: number;
  drawTo: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}

async function decodeImageBlob(blob: Blob): Promise<DecodedSurface> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawTo: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement decoding
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image'));
      el.src = url;
    });

    return {
      width: img.naturalWidth || img.width || 1,
      height: img.naturalHeight || img.height || 1,
      drawTo: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

async function renderScaledCanvas(
  surface: DecodedSurface,
  targetWidth: number,
  targetHeight: number,
  mimeType: string,
  quality?: number,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(targetWidth));
  canvas.height = Math.max(1, Math.round(targetHeight));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  if (mimeType === 'image/jpeg') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  surface.drawTo(ctx, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), mimeType, quality),
  );
  if (!blob) {
    throw new Error(`Failed to encode image as ${mimeType}`);
  }
  return blob;
}

function fitDimensions(width: number, height: number, maxDim: number): { w: number; h: number; scaled: boolean } {
  const longest = Math.max(width, height);
  if (longest <= maxDim) {
    return { w: width, h: height, scaled: false };
  }
  const ratio = maxDim / longest;
  return {
    w: Math.max(1, Math.round(width * ratio)),
    h: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  };
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    try {
      const buf = await blob.arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // Fall back to FileReader when Blob.arrayBuffer is unsupported/broken in environment
    }
  }

  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Failed to read image bytes'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image bytes'));
    reader.readAsArrayBuffer(blob);
  });
}

function hasWorkingCanvas2D(): boolean {
  if (typeof document === 'undefined' || typeof HTMLCanvasElement === 'undefined') {
    return false;
  }
  try {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    return probe.getContext('2d') !== null;
  } catch {
    return false;
  }
}

export async function prepareImageForUpload(
  input: Blob,
  preset: ImageQualityPreset = 'balanced',
): Promise<PreparedImage> {
  const maxDimension = preset === 'high' ? 2560 : 1920;
  const jpegQuality = preset === 'high' ? 0.9 : 0.84;

  // Test/non-DOM fallback when Canvas 2D isn't implemented (e.g. jsdom)
  const canRenderCanvas = hasWorkingCanvas2D();

  let surface: DecodedSurface | null = null;
  if (canRenderCanvas) {
    try {
      surface = await decodeImageBlob(input);
    } catch {
      surface = null;
    }
  }

  if (!surface) {
    const raw = await readBlobBytes(input);
    if (raw.byteLength > SAFE_MAX_PAYLOAD_BYTES) {
      throw new Error('Image exceeds 10 MB limit');
    }
    return {
      fullBytes: raw,
      thumbBytes: raw,
      width: 0,
      height: 0,
      mimeType: input.type || 'image/png',
      byteSize: raw.byteLength,
      thumbByteSize: raw.byteLength,
      downscaled: false,
    };
  }

  try {
    const origW = surface.width;
    const origH = surface.height;

    // Generate 320px thumbnail
    const thumbFit = fitDimensions(origW, origH, THUMB_MAX_DIMENSION);
    const thumbBlob = await renderScaledCanvas(surface, thumbFit.w, thumbFit.h, 'image/jpeg', 0.78);
    const thumbBytes = await readBlobBytes(thumbBlob);

    // Decide full output encoding
    const preferredFit = fitDimensions(origW, origH, maxDimension);
    let outW = preferredFit.w;
    let outH = preferredFit.h;
    let downscaled = preferredFit.scaled;

    const isPng = input.type === 'image/png';
    const isWebp = input.type === 'image/webp';
    let fullBlob: Blob;
    let outMime: string;

    if (!downscaled && input.size <= SAFE_MAX_PAYLOAD_BYTES && (isPng || isWebp || input.type === 'image/jpeg')) {
      // Original already fits constraints cleanly — preserve exact pixels & quality!
      fullBlob = input;
      outMime = input.type;
    } else if (isPng) {
      fullBlob = await renderScaledCanvas(surface, outW, outH, 'image/png');
      outMime = 'image/png';
      if (fullBlob.size > SAFE_MAX_PAYLOAD_BYTES) {
        fullBlob = await renderScaledCanvas(surface, outW, outH, 'image/jpeg', jpegQuality);
        outMime = 'image/jpeg';
      }
    } else {
      fullBlob = await renderScaledCanvas(surface, outW, outH, 'image/jpeg', jpegQuality);
      outMime = 'image/jpeg';
    }

    // Iteratively compress/downscale if still above 10 MB limit
    let currentQuality = jpegQuality;
    let attempts = 0;
    while (fullBlob.size > SAFE_MAX_PAYLOAD_BYTES && attempts < 6) {
      attempts += 1;
      downscaled = true;
      outMime = 'image/jpeg';
      if (currentQuality > 0.65) {
        currentQuality -= 0.12;
      } else {
        outW = Math.max(320, Math.round(outW * 0.78));
        outH = Math.max(320, Math.round(outH * 0.78));
      }
      fullBlob = await renderScaledCanvas(surface, outW, outH, 'image/jpeg', currentQuality);
    }

    if (fullBlob.size > SAFE_MAX_PAYLOAD_BYTES) {
      throw new Error('Image is still larger than 10 MB after compression');
    }

    const fullBytes = await readBlobBytes(fullBlob);
    return {
      fullBytes,
      thumbBytes,
      width: outW,
      height: outH,
      mimeType: outMime,
      byteSize: fullBytes.byteLength,
      thumbByteSize: thumbBytes.byteLength,
      downscaled,
    };
  } finally {
    surface.cleanup();
  }
}

/**
 * Transcodes any decrypted image Blob (JPEG, WebP, PNG) into a `image/png` Blob
 * so Windows Chrome/Edge `navigator.clipboard.write([new ClipboardItem({ 'image/png': ... })])`
 * succeeds reliably without `NotSupportedError`.
 */
export async function transcodeBlobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') {
    return blob;
  }

  const surface = await decodeImageBlob(blob);
  try {
    return await renderScaledCanvas(surface, surface.width, surface.height, 'image/png');
  } finally {
    surface.cleanup();
  }
}
