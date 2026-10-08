import { getLocale, t } from '@/i18n';

const relativeFormatter = new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' });

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

/** "3 hours ago", "yesterday", "just now". */
export function formatRelativeTime(iso: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  for (const [unit, unitSeconds] of UNITS) {
    if (Math.abs(seconds) >= unitSeconds) return relativeFormatter.format(Math.round(seconds / unitSeconds), unit);
  }
  return t('just now');
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

/** 850 ms, 12.4 s, 3 min 5 s, 2 h 10 min (sn, dk, sa in Turkish). */
export function formatDuration(ms: number): string {
  const tr = getLocale() === 'tr-TR';
  const [s, min, h] = tr ? ['sn', 'dk', 'sa'] : ['s', 'min', 'h'];
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toLocaleString(getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${s}`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} ${min} ${Math.round(seconds % 60)} ${s}`;
  return `${Math.floor(minutes / 60)} ${h} ${minutes % 60} ${min}`;
}
/** "v3" for a run of a public version; "Local" (with the version it was based on) for a run of a local copy. */
export function versionLabel(execution: { versionNumber: number | null; local: boolean }): string {
  if (!execution.local) return `v${execution.versionNumber ?? '?'}`;
  return execution.versionNumber ? t('Local copy of v{version}', { version: execution.versionNumber }) : t('Local copy');
}
