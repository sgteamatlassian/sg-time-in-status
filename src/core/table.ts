import { formatHMS } from './format';
import { Bucket, IssueMetrics, Millis, StatusInfo } from './types';

export type ReportView = 'status' | 'assignee' | 'group' | 'leadCycle';

export interface ReportColumn {
  id: string;
  label: string;
}

/** Which statuses become columns in the status view. */
export interface StatusSelection {
  mode: 'all' | 'include' | 'exclude';
  statusIds: string[];
}

export interface ReportOptions {
  statusSelection?: StatusSelection;
  /** Names for selected statuses no issue has been in yet (so their column still has a label). */
  statusNames?: Map<string, string>;
  /** Field columns before the durations; default Summary and Current status. */
  fieldColumns?: ReportColumn[];
  /** Add a "Total" column summing the shown status columns (status view only). */
  total?: boolean;
  /**
   * All statuses with their category. Status columns (All / Exclude) are then ordered
   * To Do -> In Progress -> Done, then by name, instead of by first appearance.
   */
  statuses?: StatusInfo[];
}

const CATEGORY_ORDER: Record<string, number> = { new: 0, indeterminate: 1, done: 2 };

/** Sorts status columns by category, then name; statuses not in `statuses` keep their order at the end. */
export function orderStatusColumns(columns: ReportColumn[], statuses: StatusInfo[] | undefined): ReportColumn[] {
  if (!statuses?.length) return columns;
  const info = new Map(statuses.map((s) => [s.id, s]));
  const rank = (c: ReportColumn) => {
    const s = info.get(c.id);
    return s ? (CATEGORY_ORDER[s.category] ?? 3) : 4;
  };
  return columns
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || (rank(a.c) < 4 ? a.c.label.localeCompare(b.c.label) : 0) || a.i - b.i)
    .map((x) => x.c);
}

export interface ReportRow {
  id: string;
  key: string;
  summary: string;
  currentStatus: string;
  /** Text per field column, same order as `fieldColumns`. */
  fields: string[];
  /** Duration per column, same order as `columns`; null = never had that value. */
  values: (Millis | null)[];
}

export interface ReportTable {
  fieldColumns: ReportColumn[];
  columns: ReportColumn[];
  rows: ReportRow[];
  mean: (Millis | null)[];
  median: (Millis | null)[];
}

export const TOTAL_COLUMN_ID = '__total__';

export const DEFAULT_FIELD_COLUMNS: ReportColumn[] = [
  { id: 'summary', label: 'Summary' },
  { id: 'status', label: 'Current status' },
];

function bucketsFor(m: IssueMetrics, view: Exclude<ReportView, 'leadCycle'>): Bucket[] {
  if (view === 'status') return m.byStatus;
  if (view === 'assignee') return m.byAssignee;
  return m.byGroup;
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function fieldText(m: IssueMetrics, id: string): string {
  if (m.fields && id in m.fields) return m.fields[id];
  if (id === 'summary') return m.summary;
  if (id === 'status') return m.currentStatus;
  return '';
}

/**
 * Status columns in first-appearance order, narrowed by the selection. Labels use the status's current
 * name when known: the changelog keeps the name a status had at the time (e.g. before a rename).
 */
function statusColumns(metrics: IssueMetrics[], opts: ReportOptions): ReportColumn[] {
  const current = new Map((opts.statuses ?? []).map((s) => [s.id, s.name]));
  const seen = new Map<string, ReportColumn>();
  for (const m of metrics) {
    for (const b of m.byStatus) {
      if (!seen.has(b.id)) seen.set(b.id, { id: b.id, label: current.get(b.id) ?? opts.statusNames?.get(b.id) ?? b.label });
    }
  }
  const sel = opts.statusSelection;
  if (!sel || sel.mode === 'all') return orderStatusColumns([...seen.values()], opts.statuses);
  if (sel.mode === 'exclude') {
    const excluded = new Set(sel.statusIds);
    return orderStatusColumns([...seen.values()].filter((c) => !excluded.has(c.id)), opts.statuses);
  }
  // include: the chosen order, even for statuses no issue has been in (empty column)
  return [...new Set(sel.statusIds)].map((id) => seen.get(id) ?? { id, label: current.get(id) ?? opts.statusNames?.get(id) ?? id });
}

/**
 * Builds the issues x columns table for a view. Duration cells are null when the issue
 * never had that value; statistics ignore empty cells (average time *when it happened*).
 * Repeat visits to a status are already summed in the metrics.
 */
export function buildReportTable(metrics: IssueMetrics[], view: ReportView, opts: ReportOptions = {}): ReportTable {
  let columns: ReportColumn[];
  let cell: (m: IssueMetrics, col: ReportColumn) => Millis | null;

  if (view === 'leadCycle') {
    columns = [
      { id: 'lead', label: 'Lead time' },
      { id: 'cycle', label: 'Cycle time' },
    ];
    cell = (m, col) => (col.id === 'lead' ? m.leadMs : m.cycleMs);
  } else {
    if (view === 'status') {
      columns = statusColumns(metrics, opts);
    } else {
      const seen = new Map<string, ReportColumn>();
      for (const m of metrics) for (const b of bucketsFor(m, view)) if (!seen.has(b.id)) seen.set(b.id, { id: b.id, label: b.label });
      columns = [...seen.values()];
    }
    cell = (m, col) => {
      const b = bucketsFor(m, view).find((x) => x.id === col.id);
      if (!b) return null;
      // A status group the issue never entered is "empty", not zero.
      if (view === 'group' && b.visits === 0) return null;
      return b.ms;
    };
  }

  const fieldColumns = opts.fieldColumns ?? DEFAULT_FIELD_COLUMNS;
  const withTotal = view === 'status' && opts.total === true;

  const rows: ReportRow[] = metrics.map((m) => {
    const values = columns.map((c) => cell(m, c));
    if (withTotal) {
      const present = values.filter((v): v is number => v !== null);
      values.push(present.length ? present.reduce((a, b) => a + b, 0) : null);
    }
    return {
      id: m.id,
      key: m.key,
      summary: m.summary,
      currentStatus: m.currentStatus,
      fields: fieldColumns.map((c) => fieldText(m, c.id)),
      values,
    };
  });
  const allColumns = withTotal ? [...columns, { id: TOTAL_COLUMN_ID, label: 'Total' }] : columns;

  const colValues = (i: number) => rows.map((r) => r.values[i]).filter((v): v is number => v !== null);
  return {
    fieldColumns,
    columns: allColumns,
    rows,
    mean: allColumns.map((_, i) => mean(colValues(i))),
    median: allColumns.map((_, i) => median(colValues(i))),
  };
}

function csvCell(value: string): string {
  // Prefix cells that a spreadsheet would treat as a formula.
  const v = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export interface CsvOptions {
  /** Adds a "Link" column, e.g. key => `${site}/browse/${key}`. */
  issueUrl?: (key: string) => string;
}

/** CSV: Key, optional Link, field columns, then durations as HH:MM:SS. Guards against formula injection. */
export function tableToCsv(table: ReportTable, opts: CsvOptions = {}): string {
  const header = [
    'Key',
    ...(opts.issueUrl ? ['Link'] : []),
    ...table.fieldColumns.map((c) => c.label),
    ...table.columns.map((c) => c.label),
  ];
  const lines = [
    header,
    ...table.rows.map((r) => [r.key, ...(opts.issueUrl ? [opts.issueUrl(r.key)] : []), ...r.fields, ...r.values.map(formatHMS)]),
  ];
  return lines.map((l) => l.map(csvCell).join(',')).join('\n');
}
