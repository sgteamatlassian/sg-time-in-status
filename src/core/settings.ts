import { isValidTimeZone, parseHHMM } from './calendar';
import { Settings, StatusInfo, WorkCalendar } from './types';

export const STANDARD_CALENDAR: WorkCalendar = {
  id: 'standard',
  name: 'Standard (Mon–Fri 09:00–17:00, UTC)',
  timezone: 'UTC',
  workingDays: [1, 2, 3, 4, 5],
  dayStart: '09:00',
  dayEnd: '17:00',
  holidays: [],
};

export function defaultSettings(): Settings {
  return {
    calendars: [{ ...STANDARD_CALENDAR, workingDays: [...STANDARD_CALENDAR.workingDays], holidays: [] }],
    defaultCalendarId: null,
    statusGroups: [],
    cycleStartStatusIds: null,
    doneStatusIds: null,
  };
}

/** Fills in missing fields of stored settings (e.g. after an upgrade). */
export function withDefaults(stored: Partial<Settings> | undefined | null): Settings {
  const d = defaultSettings();
  if (!stored) return d;
  return {
    calendars: Array.isArray(stored.calendars) ? stored.calendars : d.calendars,
    defaultCalendarId: stored.defaultCalendarId ?? null,
    statusGroups: Array.isArray(stored.statusGroups) ? stored.statusGroups : [],
    cycleStartStatusIds: Array.isArray(stored.cycleStartStatusIds) ? stored.cycleStartStatusIds : null,
    doneStatusIds: Array.isArray(stored.doneStatusIds) ? stored.doneStatusIds : null,
  };
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

const isDate = (h: string) => /^\d{4}-\d{2}-\d{2}$/.test(h) && !Number.isNaN(Date.parse(h));

/**
 * Validates one calendar (from the admin page, or a report's custom hours). Errors start
 * with `where`. The returned value is normalised (trimmed, sorted, de-duplicated).
 */
export function validateCalendar(input: unknown, where = 'Calendar'): { errors: string[]; value: WorkCalendar } {
  const errors: string[] = [];
  const c = (input && typeof input === 'object' ? input : {}) as Partial<WorkCalendar>;
  if (!input || typeof input !== 'object') errors.push(`${where}: invalid`);
  if (!isStr(c.id) || !c.id.trim()) errors.push(`${where}: id is required`);
  if (!isStr(c.name) || !c.name.trim()) errors.push(`${where}: name is required`);
  if (!isStr(c.timezone) || !isValidTimeZone(c.timezone)) errors.push(`${where}: unknown time zone "${String(c.timezone)}"`);
  if (!Array.isArray(c.workingDays) || !c.workingDays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
    errors.push(`${where}: working days must be numbers 0 (Sunday) to 6 (Saturday)`);
  }
  const checkHours = (start: unknown, end: unknown, label: string) => {
    const s = isStr(start) ? parseHHMM(start) : null;
    const e = isStr(end) ? parseHHMM(end) : null;
    if (s === null || e === null) errors.push(`${where}: ${label} working hours must be in HH:mm format`);
    else if (e <= s) errors.push(`${where}: ${label} working day must end after it starts`);
  };
  checkHours(c.dayStart, c.dayEnd, 'default');
  const dayHours: Record<string, { start: string; end: string }> = {};
  if (c.dayHours !== undefined && c.dayHours !== null) {
    if (typeof c.dayHours !== 'object') errors.push(`${where}: day hours must be an object`);
    else {
      for (const [day, h] of Object.entries(c.dayHours)) {
        if (!/^[0-6]$/.test(day) || !h || typeof h !== 'object') {
          errors.push(`${where}: invalid day hours for "${day}"`);
          continue;
        }
        checkHours(h.start, h.end, DAY_NAMES[Number(day)]);
        dayHours[day] = { start: String(h.start).trim(), end: String(h.end).trim() };
      }
    }
  }
  if (!isStrArray(c.holidays) || !c.holidays.every(isDate)) errors.push(`${where}: holidays must be dates in YYYY-MM-DD format`);

  const value: WorkCalendar = {
    id: String(c.id ?? '').trim(),
    name: String(c.name ?? '').trim(),
    timezone: String(c.timezone ?? ''),
    workingDays: Array.isArray(c.workingDays) ? [...new Set(c.workingDays)].sort((a, b) => a - b) : [],
    dayStart: String(c.dayStart ?? '').trim(),
    dayEnd: String(c.dayEnd ?? '').trim(),
    holidays: isStrArray(c.holidays) ? [...new Set(c.holidays)].sort() : [],
  };
  if (Object.keys(dayHours).length) value.dayHours = dayHours;
  return { errors, value };
}

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Validates settings sent by the admin page. Returns human-readable errors. */
export function validateSettings(input: unknown): { ok: true; value: Settings } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const s = input as Partial<Settings> | null;
  if (!s || typeof s !== 'object') return { ok: false, errors: ['Settings must be an object'] };

  const calendars: WorkCalendar[] = [];
  const calIds = new Set<string>();
  if (!Array.isArray(s.calendars)) errors.push('calendars must be a list');
  for (const [i, c] of (Array.isArray(s.calendars) ? s.calendars : []).entries()) {
    const where = `Calendar ${i + 1}${c && isStr(c.name) && c.name ? ` ("${c.name}")` : ''}`;
    if (!c || typeof c !== 'object') {
      errors.push(`${where}: invalid`);
      continue;
    }
    const checked = validateCalendar(c, where);
    errors.push(...checked.errors);
    if (checked.value.id && calIds.has(checked.value.id)) errors.push(`${where}: duplicate id "${checked.value.id}"`);
    else if (checked.value.id) calIds.add(checked.value.id);
    calendars.push(checked.value);
  }

  if (s.defaultCalendarId !== null && s.defaultCalendarId !== undefined && !calIds.has(s.defaultCalendarId)) {
    errors.push('Default calendar must be one of the calendars, or calendar time');
  }

  const groupIds = new Set<string>();
  if (!Array.isArray(s.statusGroups)) errors.push('statusGroups must be a list');
  for (const [i, g] of (Array.isArray(s.statusGroups) ? s.statusGroups : []).entries()) {
    const where = `Status group ${i + 1}`;
    if (!g || !isStr(g.id) || !g.id) errors.push(`${where}: id is required`);
    else if (groupIds.has(g.id)) errors.push(`${where}: duplicate id`);
    else groupIds.add(g.id);
    if (!g || !isStr(g.name) || !g.name.trim()) errors.push(`${where}: name is required`);
    if (!g || !isStrArray(g.statusIds) || g.statusIds.length === 0) errors.push(`${where}: pick at least one status`);
  }

  for (const key of ['cycleStartStatusIds', 'doneStatusIds'] as const) {
    const v = s[key];
    if (v !== null && v !== undefined && !(isStrArray(v) && v.length > 0)) {
      errors.push(`${key} must be a non-empty list of status ids, or empty for the default`);
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      calendars,
      defaultCalendarId: s.defaultCalendarId ?? null,
      statusGroups: (s.statusGroups ?? []).map((g) => ({ id: g.id, name: g.name.trim(), statusIds: [...g.statusIds] })),
      cycleStartStatusIds: s.cycleStartStatusIds?.length ? [...s.cycleStartStatusIds] : null,
      doneStatusIds: s.doneStatusIds?.length ? [...s.doneStatusIds] : null,
    },
  };
}

/** Cycle-start and done status sets, using status categories when not configured. */
export function resolveStatusSets(settings: Settings, statuses: StatusInfo[]): {
  cycleStartStatusIds: Set<string>;
  doneStatusIds: Set<string>;
} {
  return {
    cycleStartStatusIds: new Set(
      settings.cycleStartStatusIds ?? statuses.filter((s) => s.category === 'indeterminate').map((s) => s.id),
    ),
    doneStatusIds: new Set(settings.doneStatusIds ?? statuses.filter((s) => s.category === 'done').map((s) => s.id)),
  };
}

export function findCalendar(settings: Settings, id: string | null | undefined): WorkCalendar | null {
  if (id === null || id === undefined || id === '') return null;
  return settings.calendars.find((c) => c.id === id) ?? null;
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Short description of a calendar's working week, grouping consecutive days with the same
 * hours: "Mon–Thu 08:00–17:00, Fri 08:00–14:00". Weeks start on Monday.
 */
export function describeHours(cal: Pick<WorkCalendar, 'workingDays' | 'dayStart' | 'dayEnd' | 'dayHours'>): string {
  const order = [1, 2, 3, 4, 5, 6, 0];
  const on = new Set(cal.workingDays);
  const hours = (d: number) => {
    const own = cal.dayHours?.[String(d)];
    return own ? `${own.start}–${own.end}` : `${cal.dayStart}–${cal.dayEnd}`;
  };
  const parts: string[] = [];
  let run: number[] = [];
  const flush = () => {
    if (!run.length) return;
    const label = run.length === 1 ? SHORT_DAYS[run[0]] : `${SHORT_DAYS[run[0]]}–${SHORT_DAYS[run[run.length - 1]]}`;
    parts.push(`${label} ${hours(run[0])}`);
    run = [];
  };
  for (const d of order) {
    if (!on.has(d)) {
      flush();
      continue;
    }
    if (run.length && hours(run[run.length - 1]) !== hours(d)) flush();
    run.push(d);
  }
  flush();
  return parts.length ? parts.join(', ') : 'No working days';
}
