import { toHours } from './format';
import { Bucket, IssueMetrics, Millis } from './types';

export type ReportView = 'status' | 'assignee' | 'group' | 'leadCycle';

export interface ReportColumn {
  id: string;
  label: string;
}

export interface ReportRow {
  id: string;
  key: string;
  summary: string;
  currentStatus: string;
  values: (Millis | null)[];
}

export interface ReportTable {
  columns: ReportColumn[];
  rows: ReportRow[];
  mean: (Millis | null)[];
  median: (Millis | null)[];
}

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

/**
 * Builds the issues x columns table for a view. Cells are null when the issue never
 * had that value; statistics ignore empty cells (average time *when it happened*).
 */
export function buildReportTable(metrics: IssueMetrics[], view: ReportView): ReportTable {
  let columns: ReportColumn[];
  let cell: (m: IssueMetrics, col: ReportColumn) => Millis | null;

  if (view === 'leadCycle') {
    columns = [
      { id: 'lead', label: 'Lead time' },
      { id: 'cycle', label: 'Cycle time' },
    ];
    cell = (m, col) => (col.id === 'lead' ? m.leadMs : m.cycleMs);
  } else {
    const seen = new Map<string, ReportColumn>();
    for (const m of metrics) {
      for (const b of bucketsFor(m, view)) {
        if (!seen.has(b.id)) seen.set(b.id, { id: b.id, label: b.label });
      }
    }
    columns = [...seen.values()];
    cell = (m, col) => {
      const b = bucketsFor(m, view).find((x) => x.id === col.id);
      if (!b) return null;
      // A status group the issue never entered is "empty", not zero.
      if (view === 'group' && b.visits === 0) return null;
      return b.ms;
    };
  }

  const rows = metrics.map((m) => ({
    id: m.id,
    key: m.key,
    summary: m.summary,
    currentStatus: m.currentStatus,
    values: columns.map((c) => cell(m, c)),
  }));

  const colValues = (i: number) => rows.map((r) => r.values[i]).filter((v): v is number => v !== null);
  return {
    columns,
    rows,
    mean: columns.map((_, i) => mean(colValues(i))),
    median: columns.map((_, i) => median(colValues(i))),
  };
}

function csvCell(value: string): string {
  // Prefix cells that a spreadsheet would treat as a formula.
  const v = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** CSV with durations in decimal hours. Guards against spreadsheet formula injection. */
export function tableToCsv(table: ReportTable): string {
  const header = ['Key', 'Summary', 'Current status', ...table.columns.map((c) => `${c.label} (h)`)];
  const lines = [header, ...table.rows.map((r) => [r.key, r.summary, r.currentStatus, ...r.values.map(toHours)])];
  return lines.map((l) => l.map(csvCell).join(',')).join('\n');
}
