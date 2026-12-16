import { validatePresetConfig } from '../src/core/presets';
import { applyCalendarSave, toWorkCalendar, UserCalendar, validateCalendarBody, visibleCalendars } from '../src/core/user-calendars';

const hours = { workingDays: [1, 2, 3, 4], dayStart: '08:00', dayEnd: '16:00', holidays: ['2026-12-24'], timezone: 'Europe/Vienna' };
const ID = '00000000-0000-4000-8000-0000000000aa';

function cal(over: Partial<UserCalendar> = {}): UserCalendar {
  return {
    id: ID,
    name: 'Vienna team',
    ownerId: 'owner',
    view: { audience: 'private', accountIds: [] },
    edit: { audience: 'private', accountIds: [] },
    calendar: hours,
    createdAt: 1,
    updatedAt: 100,
    updatedBy: 'owner',
    ...over,
  };
}

describe('user calendars', () => {
  test('validates hours and time zone', () => {
    expect(validateCalendarBody(hours).errors).toEqual([]);
    expect(validateCalendarBody({ ...hours, timezone: 'Mars/Base' }).errors.join()).toMatch(/time zone/);
    expect(validateCalendarBody({ ...hours, dayStart: '17:00', dayEnd: '09:00' }).errors.length).toBeGreaterThan(0);
  });

  test('a new calendar is private and owned by its creator', () => {
    const r = applyCalendarSave(null, { name: ' Vienna ', calendar: hours, view: { audience: 'everyone' } }, 'me', 5, ID);
    if ('error' in r) throw new Error(r.error);
    expect(r.calendar.ownerId).toBe('me');
    expect(r.calendar.name).toBe('Vienna');
    expect(r.calendar.calendar.timezone).toBe('Europe/Vienna');
  });

  test('needs a name', () => {
    const r = applyCalendarSave(null, { name: '', calendar: hours }, 'me', 5, ID);
    expect('error' in r && r.error).toMatch(/name for the calendar/);
  });

  test('editors change hours, keep name and sharing; viewers cannot save', () => {
    const shared = cal({ view: { audience: 'everyone', accountIds: [] }, edit: { audience: 'users', accountIds: ['ed'] } });
    const r = applyCalendarSave(shared, { calendar: { ...hours, dayEnd: '18:00' }, expectedUpdatedAt: 100 }, 'ed', 200, 'x');
    if ('error' in r) throw new Error(r.error);
    expect(r.calendar.calendar.dayEnd).toBe('18:00');
    expect(r.calendar.name).toBe('Vienna team');
    expect(r.calendar.edit.accountIds).toEqual(['ed']);
    expect('error' in applyCalendarSave(shared, { calendar: hours, expectedUpdatedAt: 100 }, 'viewer', 200, 'x')).toBe(true);
  });

  test('a stale save is refused', () => {
    const r = applyCalendarSave(cal(), { calendar: hours, expectedUpdatedAt: 99 }, 'owner', 200, 'x');
    expect('error' in r).toBe(true);
  });

  test('lists only visible calendars, own first', () => {
    const all = [cal({ id: 'a', name: 'Z mine', ownerId: 'me' }), cal({ id: 'b', name: 'Hidden' }), cal({ id: 'c', name: 'A shared', view: { audience: 'everyone', accountIds: [] } })];
    expect(visibleCalendars(all, 'me').map((c) => [c.name, c.mine])).toEqual([
      ['Z mine', true],
      ['A shared', false],
    ]);
  });

  test('becomes a work calendar with a user: id', () => {
    expect(toWorkCalendar(cal())).toMatchObject({ id: `user:${ID}`, name: 'Vienna team', timezone: 'Europe/Vienna', dayStart: '08:00' });
  });

  test('a preset on an own calendar needs the copy of its hours', () => {
    const base = { jql: 'x', fieldIds: [], reportType: 'status', statusMode: 'all', statusIds: [], calendarId: `user:${ID}`, customZone: 'UTC', timeZone: '', withTotal: true };
    expect(validatePresetConfig({ ...base, customHours: null }).errors.join()).toMatch(/hours of the chosen calendar/);
    const { timezone, ...h } = hours;
    expect(validatePresetConfig({ ...base, customHours: h, customZone: timezone }).errors).toEqual([]);
  });
});
