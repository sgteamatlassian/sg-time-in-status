import { Millis, WorkCalendar } from './types';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export interface LocalParts {
  y: number;
  m: number; // 1-12
  d: number;
  h: number;
  mi: number;
  s: number;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock parts of `instant` in `timeZone`. */
export function localParts(instant: Millis, timeZone: string): LocalParts {
  const out: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(instant))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return { y: out.year, m: out.month, d: out.day, h: out.hour % 24, mi: out.minute, s: out.second };
}

/** Offset of `timeZone` from UTC at `instant`, in ms (e.g. +3_600_000 for CET). */
export function tzOffset(instant: Millis, timeZone: string): number {
  const p = localParts(instant, timeZone);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** UTC instant of a local wall-clock time in `timeZone` (DST-aware). */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, timeZone: string): Millis {
  const naive = Date.UTC(y, m - 1, d, h, mi);
  const off1 = tzOffset(naive, timeZone);
  let t = naive - off1;
  const off2 = tzOffset(t, timeZone);
  if (off2 !== off1) t = naive - off2;
  return t;
}

/** "HH:mm" -> minutes after midnight, or null if invalid. */
export function parseHHMM(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const mi = Number(match[2]);
  if (h > 24 || mi > 59 || (h === 24 && mi !== 0)) return null;
  return h * 60 + mi;
}

/** Working hours of one weekday (0 = Sunday): its own hours if set, else the calendar's default. */
export function hoursForDay(cal: WorkCalendar, weekday: number): { start: string; end: string } {
  const own = cal.dayHours?.[String(weekday)];
  return own ? { start: own.start, end: own.end } : { start: cal.dayStart, end: cal.dayEnd };
}

/**
 * Length of a working day in hours (used to display "1d" as one working day):
 * the average over the working days, rounded to a quarter hour.
 */
export function hoursPerDay(cal: WorkCalendar): number {
  const days = cal.workingDays.length ? cal.workingDays : [1];
  const total = days.reduce((sum, d) => {
    const h = hoursForDay(cal, d);
    const start = parseHHMM(h.start) ?? 0;
    const end = parseHHMM(h.end) ?? 24 * 60;
    return sum + Math.max(0, end - start);
  }, 0);
  return Math.round(total / days.length / 15) / 4;
}

interface DayWindow {
  midnight: Millis;
  from: Millis | null;
  to: Millis | null;
}

interface CompiledCalendar {
  holidays: Set<string>;
  days: Set<number>;
  /** Working minutes per weekday (index 0 = Sunday). */
  minutes: { startMin: number; endMin: number }[];
  windows: Map<string, DayWindow>;
}

const compiled = new WeakMap<WorkCalendar, CompiledCalendar>();

function compile(cal: WorkCalendar): CompiledCalendar {
  let c = compiled.get(cal);
  if (!c) {
    const minutes = [0, 1, 2, 3, 4, 5, 6].map((weekday) => {
      const h = hoursForDay(cal, weekday);
      const startMin = parseHHMM(h.start);
      const endMin = parseHHMM(h.end);
      if (startMin === null || endMin === null || endMin <= startMin) {
        throw new Error(`Calendar "${cal.name}": working hours must be HH:mm with end after start`);
      }
      return { startMin, endMin };
    });
    if (!isValidTimeZone(cal.timezone)) {
      throw new Error(`Calendar "${cal.name}": unknown time zone "${cal.timezone}"`);
    }
    c = { holidays: new Set(cal.holidays), days: new Set(cal.workingDays), minutes, windows: new Map() };
    compiled.set(cal, c);
  }
  return c;
}

const pad = (n: number) => String(n).padStart(2, '0');

function dayWindow(cal: WorkCalendar, c: CompiledCalendar, y: number, m: number, d: number): DayWindow {
  const key = `${y}-${pad(m)}-${pad(d)}`;
  let w = c.windows.get(key);
  if (!w) {
    const midnight = zonedToUtc(y, m, d, 0, 0, cal.timezone);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (!c.days.has(weekday) || c.holidays.has(key)) {
      w = { midnight, from: null, to: null };
    } else {
      const { startMin, endMin } = c.minutes[weekday];
      w = {
        midnight,
        from: zonedToUtc(y, m, d, Math.floor(startMin / 60), startMin % 60, cal.timezone),
        to: zonedToUtc(y, m, d, Math.floor(endMin / 60), endMin % 60, cal.timezone),
      };
    }
    c.windows.set(key, w);
  }
  return w;
}

/** Milliseconds of working time between `start` and `end` according to `cal`. */
export function workingMillis(start: Millis, end: Millis, cal: WorkCalendar): Millis {
  if (!(end > start)) return 0;
  const c = compile(cal);
  if (c.days.size === 0) return 0;

  const p = localParts(start, cal.timezone);
  const cursor = new Date(Date.UTC(p.y, p.m - 1, p.d));
  let total = 0;

  // Hard stop after ~100 years of days as a guard against bad input.
  for (let i = 0; i < 36_600; i++) {
    const y = cursor.getUTCFullYear();
    const m = cursor.getUTCMonth() + 1;
    const d = cursor.getUTCDate();
    const w = dayWindow(cal, c, y, m, d);
    if (w.midnight >= end) break;
    if (w.from !== null && w.to !== null) {
      const a = Math.max(start, w.from);
      const b = Math.min(end, w.to);
      if (b > a) total += b - a;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return total;
}

/** Duration between two instants: working time if a calendar is given, else elapsed time. */
export function duration(start: Millis, end: Millis, cal: WorkCalendar | null): Millis {
  if (cal) return workingMillis(start, end, cal);
  return Math.max(0, end - start);
}

export { HOUR, MINUTE };
