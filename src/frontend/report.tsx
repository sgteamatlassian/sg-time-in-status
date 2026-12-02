import React, { useEffect, useMemo, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Link,
  ProgressBar,
  SectionMessage,
  Select,
  Stack,
  Text,
  TextArea,
  Textfield,
} from '@forge/react';
import { formatDuration } from '../core/format';
import { buildReportTable, ReportView, tableToCsv } from '../core/table';
import { IssueMetrics } from '../core/types';
import { call, CalendarSelect, Option, ReportPageResponse, useCalendarOptions } from './shared';

const MAX_ISSUES = 5000;

const VIEWS: Option[] = [
  { label: 'Time in status', value: 'status' },
  { label: 'Time per assignee', value: 'assignee' },
  { label: 'Time in status groups', value: 'group' },
  { label: 'Lead and cycle time', value: 'leadCycle' },
];

const App = () => {
  const { options: calendarOptions, defaultId } = useCalendarOptions();
  const [jql, setJql] = useState('project = ABC AND updated >= -30d ORDER BY created DESC');
  const [calendarId, setCalendarId] = useState<string | null>(null);
  const [view, setView] = useState<ReportView>('status');
  const [rows, setRows] = useState<IssueMetrics[]>([]);
  const [hoursPerDay, setHoursPerDay] = useState(24);
  const [total, setTotal] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCsv, setShowCsv] = useState(false);
  const runId = useRef(0);

  useEffect(() => {
    if (calendarId === null && defaultId !== null) setCalendarId(defaultId);
  }, [defaultId, calendarId]);

  const run = async () => {
    const id = ++runId.current;
    setRows([]);
    setError(null);
    setTotal(null);
    setTruncated(false);
    setShowCsv(false);
    setRunning(true);
    call<{ count: number | null }>('countIssues', { jql })
      .then((r) => id === runId.current && setTotal(r.count))
      .catch(() => undefined);

    let all: IssueMetrics[] = [];
    let token: string | null = null;
    try {
      do {
        const res: ReportPageResponse = await call<ReportPageResponse>('getReportPage', {
          jql,
          calendarId: calendarId ?? '',
          nextPageToken: token,
        });
        if (id !== runId.current) return;
        if (res.error) {
          setError(res.error);
          break;
        }
        all = all.concat(res.rows);
        setRows(all);
        setHoursPerDay(res.hoursPerDay);
        token = res.nextPageToken;
      } while (token && all.length < MAX_ISSUES);
      if (token) setTruncated(true);
    } catch (e) {
      if (id === runId.current) setError(String(e));
    } finally {
      if (id === runId.current) setRunning(false);
    }
  };

  const stop = () => {
    runId.current += 1;
    setRunning(false);
  };

  const table = useMemo(() => buildReportTable(rows, view), [rows, view]);
  const csv = useMemo(() => (showCsv ? tableToCsv(table) : ''), [showCsv, table]);
  const fmt = (ms: number | null) => (ms === null ? '–' : formatDuration(ms, hoursPerDay));

  const head = {
    cells: [
      { key: 'key', content: 'Key', isSortable: true },
      { key: 'summary', content: 'Summary', isSortable: true },
      { key: 'status', content: 'Current status', isSortable: true },
      ...table.columns.map((c) => ({ key: `col-${c.id}`, content: c.label, isSortable: true })),
    ],
  };

  return (
    <Stack space="space.200">
      <Heading size="large">Time in status report</Heading>

      <Stack space="space.100">
        <Label labelFor="jql">JQL</Label>
        <Textfield id="jql" value={jql} onChange={(e) => setJql(e.target.value)} isMonospaced />
      </Stack>

      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Box xcss={{ minWidth: '240px' }}>
          <Label labelFor="view-select">Report</Label>
          <Select
            inputId="view-select"
            options={VIEWS}
            value={VIEWS.find((v) => v.value === view)}
            onChange={(o: Option | null) => setView((o?.value as ReportView) ?? 'status')}
          />
        </Box>
        <Box xcss={{ minWidth: '260px' }}>
          <Label labelFor="calendar-select">Count time as</Label>
          <CalendarSelect options={calendarOptions} value={calendarId ?? ''} onChange={setCalendarId} />
        </Box>
        {running ? (
          <Button onClick={stop}>Stop</Button>
        ) : (
          <Button appearance="primary" onClick={run} isDisabled={!jql.trim()}>
            Run report
          </Button>
        )}
        <Button onClick={() => setShowCsv(!showCsv)} isDisabled={rows.length === 0}>
          {showCsv ? 'Hide CSV' : 'Export CSV'}
        </Button>
      </Inline>
      <Text size="small">Changing the calendar needs a new run. View changes apply immediately.</Text>

      {error ? (
        <SectionMessage appearance="error" title="Report failed">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {running ? (
        <Stack space="space.050">
          <ProgressBar value={total ? Math.min(1, rows.length / Math.min(total, MAX_ISSUES)) : 0} isIndeterminate={!total} ariaLabel="Report progress" />
          <Text size="small">
            Loaded {rows.length}
            {total ? ` of about ${total}` : ''} issues…
          </Text>
        </Stack>
      ) : null}

      {truncated ? (
        <SectionMessage appearance="warning">
          <Text>Stopped after {MAX_ISSUES} issues. Narrow the JQL for a complete report.</Text>
        </SectionMessage>
      ) : null}

      {showCsv ? (
        <Stack space="space.050">
          <Text size="small">Copy this into a .csv file or a spreadsheet. Durations are in hours.</Text>
          <TextArea value={csv} isReadOnly isMonospaced resize="vertical" />
        </Stack>
      ) : null}

      {rows.length > 0 ? (
        <>
          <DynamicTable
            caption={`Statistics for ${rows.length} issues (empty cells excluded)`}
            head={{
              cells: [{ key: 'stat', content: '' }, ...table.columns.map((c) => ({ key: `col-${c.id}`, content: c.label }))],
            }}
            rows={[
              { key: 'mean', cells: [{ key: 's', content: 'Average' }, ...table.mean.map((v, i) => ({ key: String(i), content: fmt(v) }))] },
              { key: 'median', cells: [{ key: 's', content: 'Median' }, ...table.median.map((v, i) => ({ key: String(i), content: fmt(v) }))] },
            ]}
          />
          <DynamicTable
            head={head}
            rowsPerPage={50}
            rows={table.rows.map((r) => ({
              key: r.id,
              cells: [
                {
                  key: r.key,
                  content: (
                    <Link href={`/browse/${r.key}`} openNewTab>
                      {r.key}
                    </Link>
                  ),
                },
                { key: r.summary, content: r.summary },
                { key: r.currentStatus, content: r.currentStatus },
                // The cell key is the sort value; empty cells sort first.
                ...r.values.map((v) => ({ key: v ?? -1, content: fmt(v) })),
              ],
            }))}
          />
        </>
      ) : !running && !error ? (
        <Text>Enter a JQL query and run the report.</Text>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
