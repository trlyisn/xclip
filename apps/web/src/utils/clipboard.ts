export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback below when document focus or insecure context blocks writeText
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error('Clipboard write was blocked by the browser');
  }
}

/**
 * CRITICAL FOR WINDOWS CHROME / EDGE:
 * Calls `navigator.clipboard.write([new ClipboardItem({ 'image/png': pngPromise })])`
 * SYNCHRONOUSLY inside the user click/keydown gesture BEFORE any `await`,
 * passing an async `Promise<Blob>` so Chromium preserves transient user activation
 * while fetching from R2, decrypting via WebCrypto, and transcoding to PNG.
 */
export function copyImageToClipboard(pngBlobPromiseFactory: () => Promise<Blob>): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return Promise.reject(new Error('Image clipboard copy is not supported in this browser'));
  }

  const pngPromise = pngBlobPromiseFactory();
  const item = new ClipboardItem({ 'image/png': pngPromise });
  return navigator.clipboard.write([item]);
}

export function detectDesktopDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Desktop · Web';
  const ua = navigator.userAgent || '';

  let os = 'Desktop';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  return `${os} · ${browser}`;
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}
