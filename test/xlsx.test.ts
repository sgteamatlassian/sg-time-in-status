import ExcelJS from 'exceljs';
import { buildReportTable } from '../src/core/table';
import { computeIssueMetrics } from '../src/core/metrics';
import { buildWorkbook } from '../static/report/src/xlsx';
import { H, issueWithPath, STATUS } from './helpers';

describe('xlsx export', () => {
  it('writes keys as links, fields as text and durations as [h]:mm:ss values', async () => {
    const m = computeIssueMetrics(issueWithPath(STATUS.todo, [[30, STATUS.progress]]), {
      now: 100 * H,
      calendar: null,
      statusGroups: [],
      cycleStartStatusIds: new Set(['3']),
      doneStatusIds: new Set(['10']),
    });
    const table = buildReportTable([{ ...m, fields: { customfield_1: 'Product A; Product B' } }], 'status', {
      fieldColumns: [{ id: 'customfield_1', label: 'Product' }],
      total: true,
    });
    const wb = buildWorkbook(
      ExcelJS,
      table,
      { jql: 'project = X', reportType: 'Time in status', statuses: 'All statuses', calendar: 'Calendar time (24/7)', timeZone: 'UTC', generatedAt: new Date(0) },
      (k) => `https://site.atlassian.net/browse/${k}`,
    );

    // Round-trip through a real file to check what Excel will read.
    const read = new ExcelJS.Workbook();
    await read.xlsx.load(await wb.xlsx.writeBuffer());
    const ws = read.getWorksheet('Time in status')!;
    expect(ws.getRow(1).values).toEqual([undefined, 'Key', 'Product', 'To Do', 'In Progress', 'Total']);
    const key = ws.getCell('A2').value as { text: string; hyperlink: string };
    expect(key.text).toBe('TEST-1');
    expect(key.hyperlink).toBe('https://site.atlassian.net/browse/TEST-1');
    expect(ws.getCell('B2').value).toBe('Product A; Product B');
    // Stored as fractions of a day; ExcelJS reads time-formatted cells back as dates
    // counted from Excel's day zero (1899-12-30), so 30h = 1899-12-31 06:00.
    const excelDay0 = Date.UTC(1899, 11, 30);
    expect((ws.getCell('C2').value as Date).getTime() - excelDay0).toBe(30 * H);
    expect(ws.getCell('C2').numFmt).toBe('[h]:mm:ss');
    expect((ws.getCell('E2').value as Date).getTime() - excelDay0).toBe(100 * H);
    expect(read.getWorksheet('Report info')!.getCell('B2').value).toBe('project = X');
  });
});
