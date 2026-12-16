import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import { fieldLabels } from '../../../src/core/fields';
import { formatHMS } from '../../../src/core/format';
import { PresetConfig } from '../../../src/core/presets';
import { describeHours } from '../../../src/core/settings';
import { buildReportTable, ReportView, StatusSelection, tableToCsv } from '../../../src/core/table';
import { IssueMetrics, StatusInfo, WorkCalendar } from '../../../src/core/types';
import { call, download } from './api';
import { CustomHours, HoursPopup, STANDARD_HOURS } from './HoursPopup';
import { JqlInput, lastJqlStore } from './JqlInput';
import { Chips, MultiPicker, PickerOption } from './MultiPicker';
import { PresetBar } from './Presets';
import { buildWorkbook } from './xlsx';

const MAX_ISSUES = 5000;
const PAGE_SIZE = 100;
const DEFAULT_FIELDS = ['summary', 'priority', 'status'];
/** "Count time as" value for hours set in the popup. */
const CUSTOM = '__custom__';
const JQL_EXAMPLE = 'project = SGSD AND updated >= -30d ORDER BY created DESC';

const REPORT_TYPES: { value: ReportView; label: string }[] = [
  { value: 'status', label: 'Time in status' },
  { value: 'assignee', label: 'Time per assignee' },
  { value: 'group', label: 'Time in status groups' },
  { value: 'leadCycle', label: 'Lead and cycle time' },
];

interface FieldOption {
  id: string;
  name: string;
  asset: boolean;
}

interface PageResponse {
  rows: IssueMetrics[];
  nextPageToken: string | null;
  calendarName: string;
  timeZone: string;
}

/** What a run was made with: the field columns and labels must match the rows they came with. */
interface RunInfo {
  jql: string;
  fieldIds: string[];
  calendarName: string;
  timeZone: string;
}

const timeZones: string[] = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    return [];
  }
})();

const today = () => new Date().toISOString().slice(0, 10);

function App() {
  const [siteUrl, setSiteUrl] = useState('');
  const [fields, setFields] = useState<FieldOption[]>([]);
  const [statuses, setStatuses] = useState<StatusInfo[]>([]);
  const [calendars, setCalendars] = useState<WorkCalendar[]>([]);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [optionsLoaded, setOptionsLoaded] = useState(false);
  const [calendarsLoaded, setCalendarsLoaded] = useState(false);

  const [jql, setJql] = useState(() => lastJqlStore.get());
  const [fieldIds, setFieldIds] = useState<string[]>([]);
  const [statusMode, setStatusMode] = useState<StatusSelection['mode']>('all');
  const [statusIds, setStatusIds] = useState<string[]>([]);
  const [calendarId, setCalendarId] = useState('');
  const [customHours, setCustomHours] = useState<CustomHours | null>(null);
  /** Time zone of the calendar the custom hours started from (used unless the report sets one). */
  const [customZone, setCustomZone] = useState('UTC');
  const [hoursOpen, setHoursOpen] = useState(false);
  const [timeZone, setTimeZone] = useState('');
  const [reportType, setReportType] = useState<ReportView>('status');
  const [withTotal, setWithTotal] = useState(true);

  const [rows, setRows] = useState<IssueMetrics[]>([]);
  const [run, setRun] = useState<RunInfo | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);
  const runId = useRef(0);

  useEffect(() => {
    view.theme.enable().catch(() => undefined);
    view
      .getContext()
      .then((c) => setSiteUrl(String((c as { siteUrl?: string }).siteUrl ?? '').replace(/\/$/, '')))
      .catch(() => undefined);
    call<{ fields: FieldOption[]; statuses: StatusInfo[] }>('getReportOptions').then((r) => {
      if (r.error) return setSetupError(r.error);
      setFields(r.fields);
      setStatuses(r.statuses);
      setFieldIds(DEFAULT_FIELDS.filter((id) => r.fields.some((f) => f.id === id)));
      setOptionsLoaded(true);
    });
    call<{ calendars: WorkCalendar[]; defaultCalendarId: string }>('getCalendars').then((r) => {
      if (r.error) return;
      setCalendars(r.calendars);
      setCalendarId(r.defaultCalendarId ?? '');
      setCalendarsLoaded(true);
    });
  }, []);

  // Fields sharing a name (e.g. two "Product" Assets fields) get their id in the label.
  const labels = useMemo(() => fieldLabels(fields), [fields]);
  const fieldOptions: PickerOption[] = useMemo(
    () =>
      fields.map((f) => {
        const label = labels.get(f.id) ?? f.name;
        const idShown = label !== f.name;
        return { value: f.id, label, tag: f.asset ? 'Assets' : f.id.startsWith('customfield_') && !idShown ? f.id : undefined };
      }),
    [fields, labels],
  );
  const selectedCalendar = calendars.find((c) => c.id === calendarId) ?? null;
  const hoursStart: CustomHours = customHours ?? selectedCalendar ?? STANDARD_HOURS;
  const hoursStartName = customHours ? 'custom hours' : selectedCalendar ? selectedCalendar.name : 'Mon–Fri 09:00–17:00';
  const calendarLabel = calendarId === CUSTOM && customHours ? `Custom hours (${describeHours(customHours)})` : null;
  const statusOptions: PickerOption[] = useMemo(() => statuses.map((s) => ({ value: s.id, label: s.name, tag: s.category })), [statuses]);
  const issueUrl = (key: string) => `${siteUrl}/browse/${encodeURIComponent(key)}`;

  /** Current settings, as stored in a preset. */
  const presetConfig: PresetConfig = useMemo(
    () => ({ jql, fieldIds, reportType, statusMode, statusIds, calendarId, customHours, customZone, timeZone, withTotal }),
    [jql, fieldIds, reportType, statusMode, statusIds, calendarId, customHours, customZone, timeZone, withTotal],
  );

  /** Loads a preset; fields, statuses and calendars that no longer exist are dropped. */
  const applyPreset = (c: PresetConfig) => {
    const fieldSet = new Set(fields.map((f) => f.id));
    const statusSet = new Set(statuses.map((s) => s.id));
    setJql(c.jql);
    setFieldIds(c.fieldIds.filter((id) => fieldSet.has(id)));
    setReportType(c.reportType);
    setStatusMode(c.statusMode);
    setStatusIds(c.statusIds.filter((id) => statusSet.has(id)));
    setCustomHours(c.customHours);
    setCustomZone(c.customZone || 'UTC');
    const calendarOk = c.calendarId === '' || (c.calendarId === CUSTOM ? Boolean(c.customHours) : calendars.some((k) => k.id === c.calendarId));
    setCalendarId(calendarOk ? c.calendarId : '');
    setTimeZone(c.timeZone);
    setWithTotal(c.withTotal);
    setHoursOpen(false);
  };

  const start = async () => {
    if (!jql.trim() || running) return;
    lastJqlStore.set(jql);
    const id = ++runId.current;
    const snapshot: RunInfo = { jql, fieldIds: [...fieldIds], calendarName: '', timeZone: '' };
    setRows([]);
    setRun(snapshot);
    setError(null);
    setTotal(null);
    setTruncated(false);
    setPage(0);
    setRunning(true);
    call<{ count: number | null }>('countIssues', { jql }).then((r) => id === runId.current && setTotal(r.count ?? null));

    let all: IssueMetrics[] = [];
    let token: string | null = null;
    do {
      const res: PageResponse & { error?: string } = await call<PageResponse>('getReportPage', {
        jql,
        calendarId: calendarId === CUSTOM ? '' : calendarId,
        customCalendar:
          calendarId === CUSTOM && customHours
            ? { ...customHours, timezone: timeZone || customZone }
            : undefined,
        timeZone: timeZone || undefined,
        fieldIds: snapshot.fieldIds,
        nextPageToken: token,
      });
      if (id !== runId.current) return;
      if (res.error) {
        setError(res.error);
        break;
      }
      all = all.concat(res.rows);
      setRows(all);
      setRun({ ...snapshot, calendarName: calendarLabel ?? res.calendarName, timeZone: res.timeZone });
      token = res.nextPageToken;
    } while (token && all.length < MAX_ISSUES);
    if (id !== runId.current) return;
    setTruncated(Boolean(token));
    setRunning(false);
  };

  const stop = () => {
    runId.current += 1;
    setRunning(false);
  };

  const fieldColumns = useMemo(
    () => (run?.fieldIds ?? []).map((id) => ({ id, label: labels.get(id) ?? id })),
    [run, labels],
  );
  const statusNames = useMemo(() => new Map(statuses.map((s) => [s.id, s.name])), [statuses]);
  const selection: StatusSelection = { mode: statusMode, statusIds };
  const table = useMemo(
    () => buildReportTable(rows, reportType, { statusSelection: selection, statusNames, fieldColumns, total: withTotal, statuses }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, reportType, statusMode, statusIds, statusNames, fieldColumns, withTotal, statuses],
  );

  const sortedRows = useMemo(() => {
    if (!sort) return table.rows;
    const [kind, idx] = [sort.col.slice(0, 1), Number(sort.col.slice(2))];
    const value = (r: (typeof table.rows)[number]) => (kind === 'k' ? r.key : kind === 'f' ? r.fields[idx] : r.values[idx]);
    return [...table.rows].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va === vb) return 0;
      if (va === null || va === '') return 1; // empty cells last
      if (vb === null || vb === '') return -1;
      return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true })) * sort.dir;
    });
  }, [table, sort]);

  const pages = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  const visible = sortedRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const sortBy = (col: string) => setSort((s) => (s?.col === col ? { col, dir: s.dir === 1 ? -1 : 1 } : { col, dir: 1 }));
  const arrow = (col: string) => (sort?.col === col ? (sort.dir === 1 ? ' ▲' : ' ▼') : '');

  const statusSummary = () => {
    if (reportType !== 'status' || statusMode === 'all') return 'All statuses';
    const names = statusIds.map((id) => statusNames.get(id) ?? id).join(', ');
    return `${statusMode === 'include' ? 'Only' : 'All except'}: ${names}`;
  };

  const exportCsv = () => {
    const csv = tableToCsv(table, { issueUrl: siteUrl ? issueUrl : undefined });
    download(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), `time-in-status-${today()}.csv`);
  };

  const exportXlsx = async () => {
    setExporting(true);
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = buildWorkbook(
        ExcelJS,
        { ...table, rows: sortedRows },
        {
          jql: run?.jql ?? jql,
          reportType: REPORT_TYPES.find((t) => t.value === reportType)?.label ?? reportType,
          statuses: statusSummary(),
          calendar: run?.calendarName ?? '',
          timeZone: run?.timeZone ?? '',
          generatedAt: new Date(),
        },
        issueUrl,
      );
      const buffer = await wb.xlsx.writeBuffer();
      download(
        new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        `time-in-status-${today()}.xlsx`,
      );
    } catch (e) {
      setError(`Excel export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(false);
    }
  };

  const fieldsChanged = run && !running && run.fieldIds.join() !== fieldIds.join();

  return (
    <div>
      {setupError ? <div className="msg error">Could not load fields and statuses: {setupError}</div> : null}

      <PresetBar config={presetConfig} onApply={applyPreset} ready={optionsLoaded && calendarsLoaded} />

      <div className="toolbar">
        <div className="searchbar">
          <span className="jql-badge">JQL</span>
          <JqlInput value={jql} onChange={setJql} onEnter={start} placeholder={`e.g. ${JQL_EXAMPLE}`} />
          <button type="button" className="subtle search-go" onClick={start} disabled={!jql.trim() || running} title="Run report" aria-label="Run report">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5 14 14" />
            </svg>
          </button>
        </div>
      </div>

      <div className="toolbar">
        <MultiPicker label="Fields" options={fieldOptions} selected={fieldIds} onChange={setFieldIds} placeholder="No fields" />
        <label className="field">
          Report
          <select value={reportType} onChange={(e) => setReportType(e.target.value as ReportView)}>
            {REPORT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        {reportType === 'status' ? (
          <div className="field">
            Statuses
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div className="segmented" role="group" aria-label="Status selection">
                {(['all', 'include', 'exclude'] as const).map((m) => (
                  <button key={m} type="button" className={statusMode === m ? 'on' : ''} onClick={() => setStatusMode(m)}>
                    {m === 'all' ? 'All' : m === 'include' ? 'Include' : 'Exclude'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
        {reportType === 'status' && statusMode !== 'all' ? (
          <MultiPicker
            label={statusMode === 'include' ? 'Statuses to include' : 'Statuses to exclude'}
            options={statusOptions}
            selected={statusIds}
            onChange={setStatusIds}
          />
        ) : null}
        <div className="field">
          Count time as
          <div style={{ display: 'flex', gap: 4 }}>
            <select value={calendarId} onChange={(e) => setCalendarId(e.target.value)} aria-label="Count time as">
              <option value="">Calendar time (24/7)</option>
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              {customHours ? <option value={CUSTOM}>{`Custom: ${describeHours(customHours)}`}</option> : null}
            </select>
            <button type="button" data-hours-toggle onClick={() => setHoursOpen(!hoursOpen)} title="Set working days and hours for this report" aria-expanded={hoursOpen}>
              Hours…
            </button>
          </div>
          {hoursOpen ? (
            <HoursPopup
              start={hoursStart}
              startName={hoursStartName}
              timeZone={timeZone || (calendarId === CUSTOM ? customZone : selectedCalendar?.timezone) || 'UTC'}
              onClose={() => setHoursOpen(false)}
              onApply={(h) => {
                if (calendarId !== CUSTOM) setCustomZone(selectedCalendar?.timezone ?? 'UTC');
                setCustomHours(h);
                setCalendarId(CUSTOM);
                setHoursOpen(false);
              }}
            />
          ) : null}
        </div>
        <label className="field">
          Time zone
          <input list="tz-list" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} placeholder="Calendar's zone" />
          <datalist id="tz-list">
            {timeZones.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </label>
        {reportType === 'status' ? (
          <label className="field">
            &nbsp;
            <span style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 32, fontWeight: 400, color: 'var(--text)' }}>
              <input type="checkbox" checked={withTotal} onChange={(e) => setWithTotal(e.target.checked)} /> Total column
            </span>
          </label>
        ) : null}
        {running ? (
          <button type="button" onClick={stop}>
            Stop
          </button>
        ) : (
          <button type="button" className="primary" onClick={start} disabled={!jql.trim()}>
            Run report
          </button>
        )}
      </div>

      <Chips label="Fields:" options={fieldOptions} selected={fieldIds} onChange={setFieldIds} />
      {reportType === 'status' && statusMode !== 'all' ? (
        <Chips label={statusMode === 'include' ? 'Include:' : 'Exclude:'} options={statusOptions} selected={statusIds} onChange={setStatusIds} />
      ) : null}

      {error ? <div className="msg error">{error}</div> : null}
      {fieldsChanged ? <div className="msg info">Fields changed. Run the report again to load them.</div> : null}
      {truncated ? <div className="msg warning">Stopped after {MAX_ISSUES} issues. Narrow the JQL for a complete report.</div> : null}

      {running ? (
        <div>
          <div className="progress">
            <div style={{ width: total ? `${Math.min(100, (rows.length / Math.min(total, MAX_ISSUES)) * 100)}%` : '5%' }} />
          </div>
          <div className="hint">
            Loaded {rows.length}
            {total ? ` of about ${total}` : ''} issues…
          </div>
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className="results">
          <div className="results-head">
            <div className="meta">
              {rows.length} issues · {run?.calendarName} · time zone {run?.timeZone} · {statusSummary()} · repeat visits summed
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={exportCsv} disabled={running}>
                Export CSV
              </button>
              <button type="button" onClick={exportXlsx} disabled={running || exporting}>
                {exporting ? 'Building Excel…' : 'Export Excel'}
              </button>
            </div>
          </div>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th className="key" onClick={() => sortBy('k:0')}>
                    Key{arrow('k:0')}
                  </th>
                  {table.fieldColumns.map((c, i) => (
                    <th key={`f${c.id}`} onClick={() => sortBy(`f:${i}`)}>
                      {c.label}
                      {arrow(`f:${i}`)}
                    </th>
                  ))}
                  {table.columns.map((c, i) => (
                    <th key={`d${c.id}`} className="num" onClick={() => sortBy(`d:${i}`)}>
                      {c.label}
                      {arrow(`d:${i}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.id}>
                    <td className="key">
                      <a href={issueUrl(r.key)} target="_blank" rel="noreferrer">
                        {r.key}
                      </a>
                    </td>
                    {r.fields.map((v, i) => (
                      <td key={i} className="text">
                        {v}
                      </td>
                    ))}
                    {r.values.map((v, i) => (
                      <td key={i} className="num">
                        {formatHMS(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {(
                  [
                    ['Average', table.mean],
                    ['Median', table.median],
                  ] as const
                ).map(([label, values]) => (
                  <tr key={label}>
                    <td className="key">{label}</td>
                    {table.fieldColumns.map((c) => (
                      <td key={c.id} />
                    ))}
                    {values.map((v, i) => (
                      <td key={i} className="num">
                        {formatHMS(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tfoot>
            </table>
          </div>
          {pages > 1 ? (
            <div className="pager">
              <button type="button" className="subtle" disabled={page === 0} onClick={() => setPage(page - 1)}>
                ‹ Previous
              </button>
              Page {page + 1} of {pages}
              <button type="button" className="subtle" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
                Next ›
              </button>
            </div>
          ) : null}
        </div>
      ) : !running && !error ? (
        <div className="empty">Enter a JQL query, choose fields and statuses, and run the report.</div>
      ) : null}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
