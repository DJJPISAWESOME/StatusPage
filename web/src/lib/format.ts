// Small display helpers shared by the dashboard and the Board.
export const LABELS: Record<string, string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  outage: 'Outage',
  maintenance: 'Maintenance',
  unknown: 'Unconfirmed'
};
export const RANK: Record<string, number> = {
  outage: 0,
  degraded: 1,
  maintenance: 2,
  unknown: 3,
  operational: 4
};
export const STATUS_ICON: Record<string, string> = {
  outage: '!',
  degraded: '!',
  maintenance: '↻',
  unknown: '?',
  operational: '✓',
  // Network channel tones.
  ok: '✓',
  watch: '!',
  bad: '✕',
  wait: '…'
};

export const num = (value: unknown, suffix = '', digits = 0): string =>
  typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(digits)}${suffix}` : '—';
/** Rounded value with a suffix, or a dash: what the Board shows from across the room. */
export const round = (value: unknown, suffix = ''): string =>
  typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)}${suffix}` : '—';

/** "Just now", "12m ago", "3h ago" (dashboard style). */
export function age(value: unknown, now = Date.now()): string {
  const min = Math.floor((now - Date.parse(String(value))) / 60000);
  return !Number.isFinite(min)
    ? 'Not checked'
    : min < 1
      ? 'Just now'
      : min < 60
        ? `${min}m ago`
        : `${Math.floor(min / 60)}h ago`;
}
/** "just now", "12m ago", "3h ago", "2d ago" for stories; empty when unknown. */
export function storyAge(value: unknown, now = Date.now()): string {
  const min = Math.floor((now - Date.parse(String(value))) / 60000);
  return !Number.isFinite(min)
    ? ''
    : min < 1
      ? 'just now'
      : min < 60
        ? `${min}m ago`
        : min < 1440
          ? `${Math.floor(min / 60)}h ago`
          : `${Math.floor(min / 1440)}d ago`;
}

export const stamp = (t: unknown): string => (t ? new Date(t as string).toLocaleString() : 'Not yet');

export function clockTime(value: number | string | Date, options: Intl.DateTimeFormatOptions = {}): string {
  const date = typeof value === 'number' ? new Date(value * 1000) : new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...options })
    : '—';
}

/** Only https links from upstream data are ever rendered as links. */
export function safeUrl(value: unknown): string | null {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export const plural = (n: number, word: string, many = `${word}s`): string => `${n} ${n === 1 ? word : many}`;

export const sentence = (value?: string | null): string =>
  value ? value[0].toUpperCase() + value.slice(1) : '';

export const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
