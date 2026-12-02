import { hoursPerDay, parseHHMM, workingMillis, zonedToUtc } from '../src/core/calendar';
import { WorkCalendar } from '../src/core/types';
import { H } from './helpers';

const utc = (s: string) => Date.parse(s);

const officeUtc: WorkCalendar = {
  id: 'utc',
  name: 'UTC office',
  timezone: 'UTC',
  workingDays: [1, 2, 3, 4, 5],
  dayStart: '09:00',
  dayEnd: '17:00',
  holidays: [],
};

describe('workingMillis', () => {
  // 2024-01-01 is a Monday.
  it('counts only working hours within a day', () => {
    expect(workingMillis(utc('2024-01-01T08:00:00Z'), utc('2024-01-01T18:00:00Z'), officeUtc)).toBe(8 * H);
    expect(workingMillis(utc('2024-01-01T10:00:00Z'), utc('2024-01-01T11:30:00Z'), officeUtc)).toBe(1.5 * H);
  });

  it('skips weekends', () => {
    // Fri 16:00 -> Mon 10:00 = 1h Friday + 1h Monday
    expect(workingMillis(utc('2024-01-05T16:00:00Z'), utc('2024-01-08T10:00:00Z'), officeUtc)).toBe(2 * H);
    expect(workingMillis(utc('2024-01-06T00:00:00Z'), utc('2024-01-08T00:00:00Z'), officeUtc)).toBe(0);
  });

  it('counts full weeks', () => {
    expect(workingMillis(utc('2024-01-01T00:00:00Z'), utc('2024-01-15T00:00:00Z'), officeUtc)).toBe(80 * H);
  });

  it('skips holidays', () => {
    const cal = { ...officeUtc, holidays: ['2024-01-01'] };
    expect(workingMillis(utc('2024-01-01T09:00:00Z'), utc('2024-01-02T17:00:00Z'), cal)).toBe(8 * H);
  });

  it('returns 0 for empty or reversed ranges', () => {
    expect(workingMillis(utc('2024-01-01T10:00:00Z'), utc('2024-01-01T10:00:00Z'), officeUtc)).toBe(0);
    expect(workingMillis(utc('2024-01-02T10:00:00Z'), utc('2024-01-01T10:00:00Z'), officeUtc)).toBe(0);
  });

  it('applies the calendar time zone', () => {
    const berlin = { ...officeUtc, timezone: 'Europe/Berlin' };
    // January: CET (UTC+1) -> working day is 08:00-16:00 UTC
    expect(workingMillis(utc('2024-01-01T07:00:00Z'), utc('2024-01-01T12:00:00Z'), berlin)).toBe(4 * H);
    expect(workingMillis(utc('2024-01-01T15:00:00Z'), utc('2024-01-01T20:00:00Z'), berlin)).toBe(1 * H);
  });

  it('handles daylight saving time changes', () => {
    const berlin = { ...officeUtc, timezone: 'Europe/Berlin' };
    // Clocks go forward on Sun 2024-03-31. Fri (CET) 08-16Z, Mon (CEST) 07-15Z.
    expect(workingMillis(utc('2024-03-29T00:00:00Z'), utc('2024-04-02T00:00:00Z'), berlin)).toBe(16 * H);
    expect(workingMillis(utc('2024-04-01T06:00:00Z'), utc('2024-04-01T07:30:00Z'), berlin)).toBe(0.5 * H);
  });

  it('handles a time zone behind UTC across midnight UTC', () => {
    const ny = { ...officeUtc, timezone: 'America/New_York' };
    // Mon 2024-01-01 09:00-17:00 EST = 14:00-22:00 UTC
    expect(workingMillis(utc('2024-01-01T20:00:00Z'), utc('2024-01-02T15:00:00Z'), ny)).toBe(3 * H);
  });

  it('returns 0 for a calendar without working days', () => {
    expect(workingMillis(0, 100 * H, { ...officeUtc, workingDays: [] })).toBe(0);
  });

  it('rejects invalid calendars', () => {
    expect(() => workingMillis(0, H, { ...officeUtc, dayEnd: '08:00' })).toThrow(/end after start/);
    expect(() => workingMillis(0, H, { ...officeUtc, timezone: 'Mars/Base' })).toThrow(/time zone/);
  });

  it('handles long spans quickly', () => {
    const t = Date.now();
    const ms = workingMillis(utc('2020-01-01T00:00:00Z'), utc('2025-01-01T00:00:00Z'), { ...officeUtc, timezone: 'Europe/Berlin' });
    expect(ms).toBeGreaterThan(0);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe('helpers', () => {
  it('converts local wall-clock time to UTC', () => {
    expect(zonedToUtc(2024, 7, 1, 9, 0, 'America/New_York')).toBe(utc('2024-07-01T13:00:00Z'));
    expect(zonedToUtc(2024, 1, 1, 9, 0, 'Asia/Kolkata')).toBe(utc('2024-01-01T03:30:00Z'));
  });

  it('parses HH:mm', () => {
    expect(parseHHMM('09:30')).toBe(570);
    expect(parseHHMM('24:00')).toBe(1440);
    expect(parseHHMM('25:00')).toBeNull();
    expect(parseHHMM('9am')).toBeNull();
  });

  it('computes the working-day length', () => {
    expect(hoursPerDay(officeUtc)).toBe(8);
  });
});
