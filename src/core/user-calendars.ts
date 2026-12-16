// Calendars that users define themselves (in the report's Hours popup), shared like presets.
// Pure logic; storage lives in src/backend/presets.ts. Admin calendars (settings) are separate.

import { isValidTimeZone } from './calendar';
import { applySharedSave, PresetHours, SharedBase, SharedSaveInput, SharedSummary, visibleShared } from './presets';
import { validateCalendar } from './settings';
import { WorkCalendar } from './types';

/** "Count time as" value of a user calendar: `user:<id>`. */
export const USER_CALENDAR_PREFIX = 'user:';
export const MAX_CALENDARS_PER_OWNER = 100;

export interface CalendarBody extends PresetHours {
  timezone: string;
}

export interface UserCalendar extends SharedBase {
  calendar: CalendarBody;
}

export type CalendarSummary = SharedSummary<'calendar', CalendarBody>;

export function validateCalendarBody(input: unknown): { errors: string[]; value: CalendarBody } {
  const o = (input ?? {}) as Record<string, unknown>;
  const timezone = String(o.timezone || 'UTC');
  const checked = validateCalendar({ ...o, id: 'user', name: 'Calendar', timezone }, 'Hours');
  const errors = [...checked.errors];
  if (!isValidTimeZone(timezone) && !errors.some((e) => e.includes('time zone'))) errors.push(`Unknown time zone "${timezone}"`);
  const { workingDays, dayStart, dayEnd, dayHours, holidays } = checked.value;
  return { errors, value: { workingDays, dayStart, dayEnd, holidays, ...(dayHours ? { dayHours } : {}), timezone } };
}

export interface CalendarSaveInput {
  name?: unknown;
  calendar?: unknown;
  view?: unknown;
  edit?: unknown;
  expectedUpdatedAt?: unknown;
}

/** Decides a calendar save (same rules as presets: editors change name and hours, the owner sharing). */
export function applyCalendarSave(
  existing: UserCalendar | null,
  input: CalendarSaveInput,
  accountId: string,
  now: number,
  newId: string,
): { error: string } | { calendar: UserCalendar } {
  const { calendar, ...rest } = input;
  const r = applySharedSave<'calendar', CalendarBody>('calendar', 'calendar', validateCalendarBody, existing, { ...(rest as SharedSaveInput), body: calendar }, accountId, now, newId);
  return 'error' in r ? r : { calendar: r.item };
}

export function visibleCalendars(all: UserCalendar[], accountId: string): CalendarSummary[] {
  return visibleShared<'calendar', CalendarBody>(all, 'calendar', accountId);
}

/** A user calendar as a WorkCalendar for the report (id `user:<id>`). */
export function toWorkCalendar(c: Pick<CalendarSummary, 'id' | 'name' | 'calendar'>): WorkCalendar {
  return { id: `${USER_CALENDAR_PREFIX}${c.id}`, name: c.name, ...c.calendar };
}
