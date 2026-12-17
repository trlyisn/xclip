export type ParsedDeepLink =
  | {
      type: 'capture';
      text: string;
      burnAfterCopy: boolean;
      pinned: boolean;
      title?: string;
    }
  | {
      type: 'copy-latest';
    }
  | {
      type: 'pair-qr';
      rawUri: string;
    }
  | {
      type: 'unknown';
    };

function parseTruthyFlag(value: string | null): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function parseQueryString(query: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!query) return map;
  const trimmed = query.startsWith('?') ? query.slice(1) : query;
  for (const part of trimmed.split('&')) {
    if (!part) continue;
    const eqIndex = part.indexOf('=');
    const rawKey = eqIndex >= 0 ? part.slice(0, eqIndex) : part;
    const rawVal = eqIndex >= 0 ? part.slice(eqIndex + 1) : '';
    try {
      const key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      const val = decodeURIComponent(rawVal.replace(/\+/g, ' '));
      map.set(key, val);
    } catch {
      map.set(rawKey, rawVal);
    }
  }
  return map;
}

/**
 * Parses incoming deep links for Apple Shortcuts and QR pairing:
 * - xclip://capture?text=<encoded>&burn=0|1&pin=0|1&title=<encoded>
 * - xclip://copy-latest
 * - cvpair://v1?u=<serverUrl>&k=<vaultKeyB64>
 * - xclip://pair?u=<serverUrl>&k=<vaultKeyB64>
 */
export function parseIncomingDeepLink(url: string): ParsedDeepLink {
  const trimmed = url.trim();
  if (!trimmed) return { type: 'unknown' };

  if (trimmed.toLowerCase().startsWith('cvpair://')) {
    return { type: 'pair-qr', rawUri: trimmed };
  }

  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(trimmed);
  if (!schemeMatch) return { type: 'unknown' };

  const rest = schemeMatch[2] ?? '';
  const qIndex = rest.indexOf('?');
  const rawRoute = (qIndex >= 0 ? rest.slice(0, qIndex) : rest).replace(/^\/+|\/+$/g, '').toLowerCase();
  const query = qIndex >= 0 ? rest.slice(qIndex + 1) : '';
  const params = parseQueryString(query);

  if (rawRoute === 'capture') {
    const text = params.get('text') ?? '';
    if (!text.length) return { type: 'unknown' };
    const title = params.get('title')?.trim();
    return {
      type: 'capture',
      text,
      burnAfterCopy: parseTruthyFlag(params.get('burn') ?? null),
      pinned: parseTruthyFlag(params.get('pin') ?? null),
      ...(title ? { title } : {}),
    };
  }

  if (rawRoute === 'copy-latest' || rawRoute === 'copylatest') {
    return { type: 'copy-latest' };
  }

  if (rawRoute === 'pair' && params.has('u') && params.has('k')) {
    const u = encodeURIComponent(params.get('u') ?? '');
    const k = encodeURIComponent(params.get('k') ?? '');
    const ci = params.get('ci')?.trim();
    const cs = params.get('cs')?.trim();
    const cfSuffix =
      ci && cs
        ? `&ci=${encodeURIComponent(ci)}&cs=${encodeURIComponent(cs)}`
        : '';
    return { type: 'pair-qr', rawUri: `cvpair://v1?u=${u}&k=${k}${cfSuffix}` };
  }

  return { type: 'unknown' };
}

export function buildCaptureShortcutUrl(scheme: string, burnAfterCopy = false): string {
  return `${scheme}://capture?text=[URL Encoded Clipboard]&burn=${burnAfterCopy ? '1' : '0'}`;
}

export function buildCopyLatestShortcutUrl(scheme: string): string {
  return `${scheme}://copy-latest`;
}
