import { Millis } from './types';

const MINUTE = 60_000;

/**
 * "2d 3h 15m". `hoursPerDay` defines a day: 24 for calendar time,
 * the working-day length (e.g. 8) when a working calendar is used.
 */
export function formatDuration(ms: Millis | null | undefined, hoursPerDay = 24): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '–';
  if (ms <= 0) return '0m';
  const totalMinutes = Math.round(ms / MINUTE);
  if (totalMinutes === 0) return '<1m';
  const minutesPerDay = Math.round(hoursPerDay * 60);
  const days = minutesPerDay > 0 ? Math.floor(totalMinutes / minutesPerDay) : 0;
  const rest = totalMinutes - days * minutesPerDay;
  const hours = Math.floor(rest / 60);
  const minutes = rest % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  return parts.join(' ');
}

/**
 * "HH:MM:SS" with hours allowed past 24 (e.g. "125:03:12"), rounded to the second.
 * Empty string for null (the issue never had that value).
 */
export function formatHMS(ms: Millis | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '';
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** Decimal hours with two decimals. */
export function toHours(ms: Millis | null | undefined): string {
  if (ms === null || ms === undefined) return '';
  return (ms / 3_600_000).toFixed(2);
}

export function formatDateTime(ms: Millis): string {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}
