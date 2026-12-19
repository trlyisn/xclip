export function formatRelativeTime(timestampMs: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 12) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(timestampMs).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function formatTimeRemaining(expiresAtMs: number | null, nowMs: number = Date.now()): string | null {
  if (!expiresAtMs) return null;
  const remainingSec = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
  if (remainingSec <= 0) return 'Expiring';
  if (remainingSec < 60) return `${remainingSec}s`;
  const mins = Math.floor(remainingSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.ceil(hrs / 24);
  return `${days}d`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes < 100 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function formatOtpDisplay(code: string): string {
  const clean = code.replace(/\s+/g, '');
  if (clean.length === 6) return `${clean.slice(0, 3)} ${clean.slice(3)}`;
  if (clean.length === 8) return `${clean.slice(0, 4)} ${clean.slice(4)}`;
  return clean;
}

export function formatPlatformLabel(platform?: string | null): string {
  switch ((platform ?? '').toLowerCase()) {
    case 'ios':
      return 'iOS';
    case 'windows':
      return 'Windows';
    case 'macos':
      return 'macOS';
    case 'linux':
      return 'Linux';
    case 'web':
      return 'Web';
    default:
      return 'Device';
  }
}

export const TTL_PRESETS: ReadonlyArray<{ label: string; value: number | null; description: string }> = [
  { label: '1 hour', value: 60 * 60 * 1000, description: 'Fast ephemeral stream' },
  { label: '24 hours', value: 24 * 60 * 60 * 1000, description: 'Daily cleanup' },
  { label: '7 days', value: 7 * 24 * 60 * 60 * 1000, description: 'Recommended default' },
  { label: '30 days', value: 30 * 24 * 60 * 60 * 1000, description: 'Extended history' },
  { label: 'Never', value: null, description: 'Keep until 200-clip cap or deleted' },
];
