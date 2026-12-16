import { computeIssueMetrics, MetricOptions } from '../src/core/metrics';
import { validatePresetConfig } from '../src/core/presets';
import { clipSegments, describeWindow, resolveTimeWindow, validateTimeWindow, windowDates } from '../src/core/time-window';
import { IssueInput, Segment } from '../src/core/types';

const DAY = 86_400_000;
const at = (iso: string) => Date.parse(iso);
// 2026-12-16 10:00 UTC, a Wednesday
const NOW = at('2026-12-16T10:00:00Z');

describe('time window dates', () => {
  test.each([
    ['last7', '2026-12-10', '2026-12-16'],
    ['last30', '2026-11-17', '2026-12-16'],
    ['last90', '2026-09-18', '2026-12-16'],
    ['thisMonth', '2026-12-01', '2026-12-16'],
    ['lastMonth', '2026-11-01', '2026-11-30'],
    ['thisYear', '2026-01-01', '2026-12-16'],
  ] as const)('%s', (kind, fromDate, toDate) => {
    expect(windowDates({ kind }, NOW, 'UTC')).toEqual({ fromDate, toDate });
  });

  test('all time has no window', () => {
    expect(resolveTimeWindow({ kind: 'all' }, NOW, 'UTC')).toBeNull();
  });

  test('last month in January is December of the year before', () => {
    expect(windowDates({ kind: 'lastMonth' }, at('2027-01-05T12:00:00Z'), 'UTC')).toEqual({ fromDate: '2026-12-01', toDate: '2026-12-31' });
  });

  test('"today" depends on the time zone', () => {
    // 23:30 UTC on the 16th is already the 17th in Vienna
    expect(windowDates({ kind: 'last7' }, at('2026-12-16T23:30:00Z'), 'Europe/Vienna')?.toDate).toBe('2026-12-17');
  });

  test('custom range runs from 00:00 of the first day to 24:00 of the last day in the zone', () => {
    const w = resolveTimeWindow({ kind: 'custom', from: '2026-12-01', to: '2026-12-02' }, NOW, 'Europe/Vienna')!;
    expect(new Date(w.start).toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(new Date(w.end).toISOString()).toBe('2026-12-02T23:00:00.000Z');
  });

  test('validation', () => {
    expect(validateTimeWindow(undefined).value).toEqual({ kind: 'all' });
    expect(validateTimeWindow({ kind: 'nope' }).errors).toEqual(['Unknown time window']);
    expect(validateTimeWindow({ kind: 'custom', from: '2026-12-05', to: '2026-12-01' }).errors.join()).toMatch(/end on or after/);
    expect(validateTimeWindow({ kind: 'custom', from: '2026-02-30', to: '2026-03-01' }).errors.join()).toMatch(/first day/);
    expect(validateTimeWindow({ kind: 'custom', from: '2026-12-01', to: '2026-12-31' }).errors).toEqual([]);
  });

  test('description', () => {
    expect(describeWindow({ kind: 'last30' }, { fromDate: '2026-11-17', toDate: '2026-12-16' })).toBe('Last 30 days (2026-11-17 – 2026-12-16)');
    expect(describeWindow({ kind: 'custom', from: 'a', to: 'b' }, { fromDate: '2026-12-01', toDate: '2026-12-31' })).toBe('2026-12-01 – 2026-12-31');
    expect(describeWindow({ kind: 'all' }, null)).toBe('All time');
  });
});

describe('clipping', () => {
  const seg = (start: string, end: string): Segment => ({ value: '1', label: 'Open', start: at(start), end: at(end), current: false });

  test('cuts segments to the window and drops those outside', () => {
    const win = { start: at('2026-12-01T00:00:00Z'), end: at('2026-12-10T00:00:00Z') };
    const out = clipSegments(
      [seg('2026-11-20T00:00:00Z', '2026-11-25T00:00:00Z'), seg('2026-11-25T00:00:00Z', '2026-12-03T00:00:00Z'), seg('2026-12-03T00:00:00Z', '2026-12-20T00:00:00Z')],
      win,
    );
    expect(out.map((s) => [new Date(s.start).toISOString().slice(0, 10), new Date(s.end).toISOString().slice(0, 10)])).toEqual([
      ['2026-12-01', '2026-12-03'],
      ['2026-12-03', '2026-12-10'],
    ]);
  });

  const issue: IssueInput = {
    id: '1',
    key: 'SG-1',
    summary: 's',
    issueType: 'Task',
    created: at('2026-11-25T00:00:00Z'),
    currentStatus: { id: '3', name: 'Done' },
    currentAssignee: null,
    histories: [
      { created: at('2026-11-28T00:00:00Z'), items: [{ fieldId: 'status', from: '1', fromString: 'Open', to: '2', toString: 'In Progress' }] },
      { created: at('2026-12-10T00:00:00Z'), items: [{ fieldId: 'status', from: '2', fromString: 'In Progress', to: '3', toString: 'Done' }] },
    ],
  };
  const opts = (window: MetricOptions['window']): MetricOptions => ({
    now: NOW,
    calendar: null,
    statusGroups: [],
    cycleStartStatusIds: new Set(['2']),
    doneStatusIds: new Set(['3']),
    window,
  });

  test('only time inside the window counts; lead and cycle time are not cut', () => {
    const win = resolveTimeWindow({ kind: 'custom', from: '2026-12-01', to: '2026-12-31' }, NOW, 'UTC');
    const m = computeIssueMetrics(issue, opts(win));
    const byId = Object.fromEntries(m.byStatus.map((b) => [b.id, b.ms]));
    expect(byId['1']).toBeUndefined(); // Open ended before the window
    expect(byId['2']).toBe(9 * DAY); // 1 Dec – 10 Dec
    expect(byId['3']).toBe(at('2026-12-16T10:00:00Z') - at('2026-12-10T00:00:00Z')); // until now
    expect(m.leadMs).toBe(15 * DAY);
    expect(m.cycleMs).toBe(12 * DAY);
    expect(m.inWindow).toBe(true);
  });

  test('an issue with no time in the window is marked', () => {
    const win = resolveTimeWindow({ kind: 'custom', from: '2026-01-01', to: '2026-01-31' }, NOW, 'UTC');
    const m = computeIssueMetrics(issue, opts(win));
    expect(m.byStatus).toEqual([]);
    expect(m.inWindow).toBe(false);
  });

  test('without a window nothing changes', () => {
    const m = computeIssueMetrics(issue, opts(null));
    expect(m.byStatus.find((b) => b.id === '1')?.ms).toBe(3 * DAY);
    expect(m.inWindow).toBeUndefined();
  });
});

describe('presets', () => {
  const base = { jql: 'x', fieldIds: [], reportType: 'status', statusMode: 'all', statusIds: [], calendarId: '', customHours: null, customZone: 'UTC', timeZone: '', withTotal: true };
  test('old presets without a window mean all time', () => {
    const r = validatePresetConfig(base);
    expect(r.errors).toEqual([]);
    expect(r.value.timeWindow).toEqual({ kind: 'all' });
    expect(r.value.hideEmpty).toBe(false);
  });
  test('keep relative windows relative and check custom ones', () => {
    expect(validatePresetConfig({ ...base, timeWindow: { kind: 'last30' }, hideEmpty: true }).value).toMatchObject({ timeWindow: { kind: 'last30' }, hideEmpty: true });
    expect(validatePresetConfig({ ...base, timeWindow: { kind: 'custom', from: '', to: '' } }).errors.length).toBeGreaterThan(0);
  });
});
