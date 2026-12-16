// Pure helpers for the Hours popup (no Forge bridge, so tests can import them).

import { WorkCalendar } from '../../../src/core/types';

/** Working days and hours set in the popup, sent with the report (timezone comes from the report). */
export type CustomHours = Pick<WorkCalendar, 'workingDays' | 'dayStart' | 'dayEnd' | 'dayHours' | 'holidays'>;

export interface DayRow {
  day: number;
  on: boolean;
  start: string;
  end: string;
}

export const DAYS: [number, string][] = [
  [1, 'Monday'],
  [2, 'Tuesday'],
  [3, 'Wednesday'],
  [4, 'Thursday'],
  [5, 'Friday'],
  [6, 'Saturday'],
  [0, 'Sunday'],
];

export const STANDARD_HOURS: CustomHours = { workingDays: [1, 2, 3, 4, 5], dayStart: '09:00', dayEnd: '17:00', holidays: [] };

export function toRows(h: CustomHours): DayRow[] {
  return DAYS.map(([day]) => {
    const own = h.dayHours?.[String(day)];
    return { day, on: h.workingDays.includes(day), start: own?.start ?? h.dayStart, end: own?.end ?? h.dayEnd };
  });
}

/** Rows -> calendar hours: the most common hours become the default, other days get their own. */
export function rowsToHours(rows: DayRow[], holidays: string[]): CustomHours {
  const on = rows.filter((r) => r.on);
  const counts = new Map<string, number>();
  for (const r of on) counts.set(`${r.start}-${r.end}`, (counts.get(`${r.start}-${r.end}`) ?? 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '09:00-17:00';
  const [dayStart, dayEnd] = common.split('-');
  const dayHours: Record<string, { start: string; end: string }> = {};
  for (const r of on) if (r.start !== dayStart || r.end !== dayEnd) dayHours[String(r.day)] = { start: r.start, end: r.end };
  return {
    workingDays: on.map((r) => r.day).sort((a, b) => a - b),
    dayStart,
    dayEnd,
    ...(Object.keys(dayHours).length ? { dayHours } : {}),
    holidays,
  };
}

export const minutes = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
