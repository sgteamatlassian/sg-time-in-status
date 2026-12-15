import { ASSET_FIELD_TYPE, ASSET_NAME_MISSING, adfToText, assetIds, fieldValueToText, FieldMeta, selectReportFields } from '../src/core/fields';
import { formatHMS } from '../src/core/format';
import { computeIssueMetrics } from '../src/core/metrics';
import { buildReportTable, tableToCsv, TOTAL_COLUMN_ID } from '../src/core/table';
import { H, issueWithPath, STATUS } from './helpers';

describe('formatHMS', () => {
  it('formats durations as HH:MM:SS with hours past 24', () => {
    expect(formatHMS(0)).toBe('00:00:00');
    expect(formatHMS(3_723_000)).toBe('01:02:03');
    expect(formatHMS(125 * H + 3 * 60_000 + 12_000)).toBe('125:03:12');
    expect(formatHMS(1_499)).toBe('00:00:01');
    expect(formatHMS(null)).toBe('');
  });
});

describe('status selection and total', () => {
  const opts = {
    now: 100 * H,
    calendar: null,
    statusGroups: [],
    cycleStartStatusIds: new Set(['3']),
    doneStatusIds: new Set(['10']),
  };
  // To Do 10h, In Progress 10h + 5h (revisit), Review 5h, Done 70h
  const m = computeIssueMetrics(
    issueWithPath(STATUS.todo, [
      [10, STATUS.progress],
      [20, STATUS.review],
      [25, STATUS.progress],
      [30, STATUS.done],
    ]),
    opts,
  );

  it('sums repeat visits in one status column', () => {
    const t = buildReportTable([m], 'status');
    expect(t.columns.map((c) => c.label)).toEqual(['To Do', 'In Progress', 'Review', 'Done']);
    expect(t.rows[0].values[1]).toBe(15 * H);
  });

  it('labels status columns with the current status name, not the one in the changelog', () => {
    const t = buildReportTable([m], 'status', {
      statuses: [
        { id: STATUS.todo.id, name: 'To Do', category: 'new' },
        { id: STATUS.progress.id, name: 'Work in progress', category: 'indeterminate' },
      ],
    });
    expect(t.columns.map((c) => c.label)).toEqual(['To Do', 'Work in progress', 'Review', 'Done']);
  });

  it('includes only chosen statuses, in the chosen order, with a total', () => {
    const t = buildReportTable([m], 'status', {
      statusSelection: { mode: 'include', statusIds: ['4', '3', '99'] },
      statusNames: new Map([['99', 'Waiting']]),
      total: true,
    });
    expect(t.columns.map((c) => c.label)).toEqual(['Review', 'In Progress', 'Waiting', 'Total']);
    expect(t.columns[3].id).toBe(TOTAL_COLUMN_ID);
    expect(t.rows[0].values).toEqual([5 * H, 15 * H, null, 20 * H]);
  });

  it('excludes chosen statuses', () => {
    const t = buildReportTable([m], 'status', { statusSelection: { mode: 'exclude', statusIds: ['10', '1'] } });
    expect(t.columns.map((c) => c.label)).toEqual(['In Progress', 'Review']);
  });

  it('exports field columns, links and HH:MM:SS', () => {
    const withFields = { ...m, fields: { priority: 'Major', 'customfield_1': 'Prod A; Prod B' } };
    const t = buildReportTable([withFields], 'status', {
      statusSelection: { mode: 'include', statusIds: ['3'] },
      fieldColumns: [
        { id: 'priority', label: 'Priority' },
        { id: 'customfield_1', label: 'Product' },
      ],
    });
    const csv = tableToCsv(t, { issueUrl: (k) => `https://x.atlassian.net/browse/${k}` });
    expect(csv.split('\n')).toEqual([
      'Key,Link,Priority,Product,In Progress',
      'TEST-1,https://x.atlassian.net/browse/TEST-1,Major,"Prod A; Prod B",15:00:00',
    ]);
  });
});

describe('fieldValueToText', () => {
  const meta = (m: Partial<FieldMeta>): FieldMeta => ({ id: 'f', name: 'F', ...m });

  it('handles simple values', () => {
    expect(fieldValueToText('hello', meta({ type: 'string' }))).toBe('hello');
    expect(fieldValueToText(3.5, meta({ type: 'number' }))).toBe('3.5');
    expect(fieldValueToText(null, meta({}))).toBe('');
    expect(fieldValueToText('2024-03-01', meta({ type: 'date' }))).toBe('2024-03-01');
  });

  it('formats date-times in the report time zone', () => {
    const v = '2024-01-05T10:20:30.000+0000';
    expect(fieldValueToText(v, meta({ type: 'datetime' }))).toBe('2024-01-05 10:20');
    expect(fieldValueToText(v, meta({ type: 'datetime' }), { timeZone: 'Europe/Berlin' })).toBe('2024-01-05 11:20');
  });

  it('uses names of options, users, priority, versions', () => {
    expect(fieldValueToText({ name: 'Major', id: '3' }, meta({ type: 'priority' }))).toBe('Major');
    expect(fieldValueToText({ value: 'Yes', id: '1' }, meta({ type: 'option' }))).toBe('Yes');
    expect(fieldValueToText({ accountId: 'a', displayName: 'Ann Lee' }, meta({ type: 'user' }))).toBe('Ann Lee');
  });

  it('joins multiple values in one cell', () => {
    const v = [{ name: '1.0' }, { name: '1.1' }];
    expect(fieldValueToText(v, meta({ type: 'array', items: 'version' }))).toBe('1.0; 1.1');
    expect(fieldValueToText(['a', 'b'], meta({ type: 'array', items: 'string' }), { separator: ' | ' })).toBe('a | b');
  });

  it('shows cascading selects, links, time tracking and rich text', () => {
    expect(fieldValueToText({ value: 'EU', child: { value: 'Berlin' } }, meta({ type: 'option-with-child' }))).toBe('EU › Berlin');
    expect(
      fieldValueToText([{ type: { inward: 'is blocked by', outward: 'blocks' }, outwardIssue: { key: 'A-2' } }], meta({ type: 'array' })),
    ).toBe('blocks A-2');
    expect(fieldValueToText({ originalEstimate: '2h', timeSpent: '1h' }, meta({ type: 'timetracking' }))).toBe('Original 2h, Spent 1h');
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Line one' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Line two' }] },
      ],
    };
    expect(fieldValueToText(doc, meta({ type: 'string' }))).toBe('Line one\nLine two');
    expect(adfToText({})).toBe('');
  });

  it('checks requested report fields against the field list', () => {
    const all = [meta({ id: 'priority' }), meta({ id: 'customfield_1', custom: ASSET_FIELD_TYPE }), meta({ id: 'labels' })];
    const r = selectReportFields(['customfield_1', 'priority', 'priority', 'nope'], all);
    expect(r.fields.map((f) => f.id)).toEqual(['customfield_1', 'priority']);
    expect(r.unknown).toEqual(['nope']);
    expect(selectReportFields(['priority', 'labels'], all, 1).fields).toHaveLength(1);
    expect(selectReportFields('priority', all).fields).toEqual([]);
  });

  describe('Assets fields', () => {
    const assets = meta({ type: 'array', items: 'any', custom: ASSET_FIELD_TYPE });
    const raw = [
      { workspaceId: 'w', id: 'w:11', objectId: '11' },
      { workspaceId: 'w', id: 'w:12', objectId: '12' },
    ];

    it('reads object ids', () => {
      expect(assetIds(raw)).toEqual(['11', '12']);
      expect(assetIds({ objectId: '5' })).toEqual(['5']);
      expect(assetIds([{ objectId: 'x' }])).toEqual([]);
    });

    it('shows names, never ids', () => {
      const names = new Map([
        ['11', 'Product A'],
        ['12', 'Product B'],
      ]);
      expect(fieldValueToText(raw, assets, { assetNames: names })).toBe('Product A; Product B');
      const partial = fieldValueToText(raw, assets, { assetNames: new Map([['11', 'Product A']]) });
      expect(partial).toBe(`Product A; ${ASSET_NAME_MISSING}`);
      expect(partial).not.toMatch(/12/);
    });
  });
});
