// The report's time window: which stretch of time counts for time in status (REQ-03.1).
// Status (and assignee) visits are cut to the window; only the part inside it counts.

import { localParts, zonedToUtc } from './calendar';
import { Millis, Segment } from './types';

export type WindowKind = 'all' | 'last7' | 'last30' | 'last90' | 'thisMonth' | 'lastMonth' | 'thisYear' | 'custom';

/** As set on the report page and stored in presets. Relative kinds stay relative. */
export interface TimeWindow {
  kind: WindowKind;
  /** Custom range only: first and last day (YYYY-MM-DD, both included). */
  from?: string;
  to?: string;
}

/** A window turned into instants: from 00:00 of the first day to 24:00 of the last day, in the report's zone. */
export interface ResolvedWindow {
  start: Millis;
  end: Millis;
  fromDate: string;
  toDate: string;
}

export const ALL_TIME: TimeWindow = { kind: 'all' };

export const WINDOW_OPTIONS: [WindowKind, string][] = [
  ['all', 'All time'],
  ['last7', 'Last 7 days'],
  ['last30', 'Last 30 days'],
  ['last90', 'Last 90 days'],
  ['thisMonth', 'This month'],
  ['lastMonth', 'Last month'],
  ['thisYear', 'This year'],
  ['custom', 'Custom range'],
];

const KINDS = new Set(WINDOW_OPTIONS.map(([k]) => k));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isDate(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Checks a window from the page or a preset; missing or empty means all time. */
export function validateTimeWindow(input: unknown): { errors: string[]; value: TimeWindow } {
  const o = (input ?? {}) as Record<string, unknown>;
  const kind = (o.kind ?? 'all') as WindowKind;
  if (!KINDS.has(kind)) return { errors: ['Unknown time window'], value: ALL_TIME };
  if (kind !== 'custom') return { errors: [], value: { kind } };
  const errors: string[] = [];
  if (!isDate(o.from)) errors.push('Enter the first day of the time window');
  if (!isDate(o.to)) errors.push('Enter the last day of the time window');
  if (!errors.length && String(o.from) > String(o.to)) errors.push('The time window must end on or after its first day');
  return { errors, value: { kind, from: String(o.from ?? ''), to: String(o.to ?? '') } };
}

const ymd = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
};

/** First and last day (inclusive) of the window, relative to today in `timeZone`; null for all time. */
export function windowDates(w: TimeWindow, now: Millis, timeZone: string): { fromDate: string; toDate: string } | null {
  const t = localParts(now, timeZone);
  const today = ymd(t.y, t.m, t.d);
  switch (w.kind) {
    case 'last7':
      return { fromDate: ymd(t.y, t.m, t.d - 6), toDate: today };
    case 'last30':
      return { fromDate: ymd(t.y, t.m, t.d - 29), toDate: today };
    case 'last90':
      return { fromDate: ymd(t.y, t.m, t.d - 89), toDate: today };
    case 'thisMonth':
      return { fromDate: ymd(t.y, t.m, 1), toDate: today };
    case 'lastMonth':
      return { fromDate: ymd(t.y, t.m - 1, 1), toDate: ymd(t.y, t.m, 0) };
    case 'thisYear':
      return { fromDate: ymd(t.y, 1, 1), toDate: today };
    case 'custom':
      return w.from && w.to ? { fromDate: w.from, toDate: w.to } : null;
    default:
      return null;
  }
}

export function resolveTimeWindow(w: TimeWindow, now: Millis, timeZone: string): ResolvedWindow | null {
  const dates = windowDates(w, now, timeZone);
  if (!dates) return null;
  const [fy, fm, fd] = dates.fromDate.split('-').map(Number);
  const [ty, tm, td] = dates.toDate.split('-').map(Number);
  return { ...dates, start: zonedToUtc(fy, fm, fd, 0, 0, timeZone), end: zonedToUtc(ty, tm, td + 1, 0, 0, timeZone) };
}

/** E.g. "Last 30 days (2026-11-17 – 2026-12-16)" or "All time". */
export function describeWindow(w: TimeWindow, resolved: Pick<ResolvedWindow, 'fromDate' | 'toDate'> | null): string {
  if (!resolved) return 'All time';
  const range = `${resolved.fromDate} – ${resolved.toDate}`;
  return w.kind === 'custom' ? range : `${WINDOW_OPTIONS.find(([k]) => k === w.kind)?.[1] ?? w.kind} (${range})`;
}

/** Cuts segments to the window; segments entirely outside it are dropped. */
export function clipSegments(segments: Segment[], win: Pick<ResolvedWindow, 'start' | 'end'> | null): Segment[] {
  if (!win) return segments;
  const out: Segment[] = [];
  for (const s of segments) {
    const start = Math.max(s.start, win.start);
    const end = Math.min(s.end, win.end);
    if (end > start) out.push({ ...s, start, end });
  }
  return out;
}
