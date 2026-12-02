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
    if (!isStr(c.id) || !c.id.trim()) errors.push(`${where}: id is required`);
    else if (calIds.has(c.id)) errors.push(`${where}: duplicate id "${c.id}"`);
    else calIds.add(c.id);
    if (!isStr(c.name) || !c.name.trim()) errors.push(`${where}: name is required`);
    if (!isStr(c.timezone) || !isValidTimeZone(c.timezone)) errors.push(`${where}: unknown time zone "${String(c.timezone)}"`);
    if (!Array.isArray(c.workingDays) || !c.workingDays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
      errors.push(`${where}: working days must be numbers 0 (Sunday) to 6 (Saturday)`);
    }
    const start = isStr(c.dayStart) ? parseHHMM(c.dayStart) : null;
    const end = isStr(c.dayEnd) ? parseHHMM(c.dayEnd) : null;
    if (start === null || end === null) errors.push(`${where}: working hours must be in HH:mm format`);
    else if (end <= start) errors.push(`${where}: working day must end after it starts`);
    if (!isStrArray(c.holidays) || !c.holidays.every((h) => /^\d{4}-\d{2}-\d{2}$/.test(h) && !Number.isNaN(Date.parse(h)))) {
      errors.push(`${where}: holidays must be dates in YYYY-MM-DD format`);
    }
    calendars.push({
      id: String(c.id).trim(),
      name: String(c.name).trim(),
      timezone: String(c.timezone),
      workingDays: Array.isArray(c.workingDays) ? [...new Set(c.workingDays)].sort() : [],
      dayStart: String(c.dayStart).trim(),
      dayEnd: String(c.dayEnd).trim(),
      holidays: isStrArray(c.holidays) ? [...new Set(c.holidays)].sort() : [],
    });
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
