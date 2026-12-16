import type ExcelJSType from 'exceljs';
import { ReportTable } from '../../../src/core/table';

const DAY_MS = 86_400_000;

export interface ReportInfo {
  jql: string;
  reportType: string;
  statuses: string;
  calendar: string;
  timeZone: string;
  /** E.g. "Last 30 days (2026-11-17 – 2026-12-16)"; omitted = all time. */
  timeWindow?: string;
  /** Priority filter; omitted = all priorities. */
  priorities?: string;
  generatedAt: Date;
}

/**
 * Builds the xlsx workbook: sheet "Time in status" (key as hyperlink, field columns,
 * durations as real time values formatted [h]:mm:ss so Excel can sum and sort them)
 * and sheet "Report info" with how the report was made.
 */
export function buildWorkbook(
  ExcelJS: typeof ExcelJSType,
  table: ReportTable,
  info: ReportInfo,
  issueUrl: (key: string) => string,
): ExcelJSType.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.created = info.generatedAt;

  const ws = wb.addWorksheet('Time in status', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
  const durationStart = 2 + table.fieldColumns.length;
  ws.columns = [
    { header: 'Key', key: 'key', width: 14 },
    ...table.fieldColumns.map((c) => ({ header: c.label, key: `f:${c.id}`, width: Math.min(50, Math.max(14, c.label.length + 2)) })),
    ...table.columns.map((c) => ({ header: c.label, key: `d:${c.id}`, width: Math.max(12, c.label.length + 2), style: { numFmt: '[h]:mm:ss' } })),
  ];
  ws.getRow(1).font = { bold: true };

  for (const r of table.rows) {
    const row = ws.addRow([
      { text: r.key, hyperlink: issueUrl(r.key) },
      ...r.fields,
      ...r.values.map((v) => (v === null ? null : v / DAY_MS)),
    ]);
    row.getCell(1).font = { color: { argb: 'FF0C66E4' }, underline: true };
    row.alignment = { vertical: 'top' };
  }
  for (let i = 0; i < table.columns.length; i++) ws.getColumn(durationStart + i).numFmt = '[h]:mm:ss';
  if (table.rows.length) {
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1 + table.rows.length, column: durationStart - 1 + table.columns.length } };
  }

  const meta = wb.addWorksheet('Report info');
  meta.columns = [
    { header: 'Setting', key: 'k', width: 18 },
    { header: 'Value', key: 'v', width: 100 },
  ];
  meta.getRow(1).font = { bold: true };
  meta.addRows([
    ['JQL', info.jql],
    ['Report', info.reportType],
    ['Statuses', info.statuses],
    ['Calendar', info.calendar],
    ['Time zone', info.timeZone],
    ['Time window', info.timeWindow || 'All time'],
    ['Priorities', info.priorities || 'All'],
    ['Issues', table.rows.length],
    ['Generated', info.generatedAt.toISOString().replace('T', ' ').slice(0, 19) + ' UTC'],
    ['Durations', 'Time in each status, repeat visits summed, format [h]:mm:ss'],
  ]);
  return wb;
}
