import { formatDuration, toHours } from '../src/core/format';
import { computeIssueMetrics } from '../src/core/metrics';
import { defaultSettings, resolveStatusSets, validateSettings, withDefaults } from '../src/core/settings';
import { buildReportTable, median, tableToCsv } from '../src/core/table';
import { H, issueWithPath, STATUS } from './helpers';

describe('formatDuration', () => {
  it('formats calendar durations', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(20_000)).toBe('<1m');
    expect(formatDuration(1.5 * H)).toBe('1h 30m');
    expect(formatDuration(26 * H)).toBe('1d 2h');
    expect(formatDuration(null)).toBe('–');
  });

  it('uses working-day length for days', () => {
    expect(formatDuration(8 * H, 8)).toBe('1d');
    expect(formatDuration(10 * H, 8)).toBe('1d 2h');
  });

  it('formats hours for CSV', () => {
    expect(toHours(1.5 * H)).toBe('1.50');
    expect(toHours(null)).toBe('');
  });
});

describe('report table', () => {
  const opts = {
    now: 100 * H,
    calendar: null,
    statusGroups: [{ id: 'g', name: 'Active', statusIds: ['3'] }],
    cycleStartStatusIds: new Set(['3']),
    doneStatusIds: new Set(['10']),
  };
  const a = computeIssueMetrics(issueWithPath(STATUS.todo, [[10, STATUS.progress], [30, STATUS.done]], { key: 'A-1', id: '1' }), opts);
  const b = computeIssueMetrics(issueWithPath(STATUS.todo, [[40, STATUS.done]], { key: 'A-2', id: '2', summary: 'Has, "quotes"' }), opts);

  it('builds status columns from all issues with empty cells', () => {
    const t = buildReportTable([a, b], 'status');
    expect(t.columns.map((c) => c.label)).toEqual(['To Do', 'In Progress', 'Done']);
    expect(t.rows[1].values).toEqual([40 * H, null, 60 * H]);
    expect(t.mean).toEqual([25 * H, 20 * H, 65 * H]);
  });

  it('treats never-entered groups as empty', () => {
    const t = buildReportTable([a, b], 'group');
    expect(t.rows.map((r) => r.values[0])).toEqual([20 * H, null]);
    expect(t.median).toEqual([20 * H]);
  });

  it('builds lead and cycle columns', () => {
    const t = buildReportTable([a, b], 'leadCycle');
    expect(t.rows.map((r) => r.values)).toEqual([
      [30 * H, 20 * H],
      [40 * H, null],
    ]);
  });

  it('exports CSV with escaping and formula protection', () => {
    const evil = { ...b, key: 'A-3', summary: '=HYPERLINK("x")' };
    const csv = tableToCsv(buildReportTable([a, b, evil], 'leadCycle'));
    const lines = csv.split('\n');
    expect(lines[0]).toBe('Key,Summary,Current status,Lead time,Cycle time');
    expect(lines[1]).toBe('A-1,Test issue,Done,30:00:00,20:00:00');
    expect(lines[2]).toBe('A-2,"Has, ""quotes""",Done,40:00:00,');
    expect(lines[3]).toBe(`A-3,"'=HYPERLINK(""x"")",Done,40:00:00,`);
  });

  it('computes medians', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('settings', () => {
  it('accepts the defaults', () => {
    expect(validateSettings(defaultSettings())).toMatchObject({ ok: true });
  });

  it('reports invalid calendars and groups', () => {
    const s = defaultSettings();
    s.calendars.push({ ...s.calendars[0], name: 'Bad', timezone: 'Nowhere/City', dayStart: '18:00', holidays: ['tomorrow'] });
    s.statusGroups.push({ id: 'g', name: '', statusIds: [] });
    s.defaultCalendarId = 'missing';
    const r = validateSettings(s);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.join('\n')).toMatch(/duplicate id/);
      expect(r.errors.join('\n')).toMatch(/unknown time zone/);
      expect(r.errors.join('\n')).toMatch(/end after it starts/);
      expect(r.errors.join('\n')).toMatch(/YYYY-MM-DD/);
      expect(r.errors.join('\n')).toMatch(/name is required/);
      expect(r.errors.join('\n')).toMatch(/at least one status/);
      expect(r.errors.join('\n')).toMatch(/Default calendar/);
    }
  });

  it('normalises empty status overrides to null', () => {
    const r = validateSettings({ ...defaultSettings(), doneStatusIds: [] as string[] });
    expect(r.ok).toBe(false);
    const ok = validateSettings({ ...defaultSettings(), doneStatusIds: null });
    expect(ok.ok && ok.value.doneStatusIds).toBeNull();
  });

  it('fills missing stored fields', () => {
    expect(withDefaults({ statusGroups: [] }).calendars).toHaveLength(1);
    expect(withDefaults(undefined).defaultCalendarId).toBeNull();
  });

  it('derives status sets from categories by default', () => {
    const statuses = [
      { id: '1', name: 'To Do', category: 'new' },
      { id: '3', name: 'In Progress', category: 'indeterminate' },
      { id: '10', name: 'Done', category: 'done' },
    ];
    const sets = resolveStatusSets(defaultSettings(), statuses);
    expect([...sets.cycleStartStatusIds]).toEqual(['3']);
    expect([...sets.doneStatusIds]).toEqual(['10']);
    const custom = resolveStatusSets({ ...defaultSettings(), doneStatusIds: ['3'] }, statuses);
    expect([...custom.doneStatusIds]).toEqual(['3']);
  });
});
