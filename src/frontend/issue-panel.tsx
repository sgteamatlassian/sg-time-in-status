import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  DynamicTable,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
} from '@forge/react';
import { formatDateTime, formatDuration } from '../core/format';
import { BucketTable, call, CalendarSelect, IssueResponse, useCalendarOptions } from './shared';

const App = () => {
  const { options } = useCalendarOptions();
  // undefined = let the backend use the configured default calendar
  const [calendarId, setCalendarId] = useState<string | undefined>(undefined);
  const [data, setData] = useState<IssueResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    call<IssueResponse>('getIssueMetrics', { calendarId })
      .then((r) => {
        if (cancelled) return;
        if (r.error) setError(r.error);
        else {
          setError(null);
          setData(r);
        }
      })
      .catch((e: unknown) => !cancelled && setError(String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [calendarId]);

  if (error) {
    return (
      <SectionMessage appearance="error" title="Could not calculate time in status">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Calculating" />;

  const { metrics, hoursPerDay } = data;
  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Box xcss={{ minWidth: '260px' }}>
          <CalendarSelect options={options} value={calendarId ?? data.calendarId} onChange={setCalendarId} />
        </Box>
        {loading ? <Spinner size="small" label="Updating" /> : null}
      </Inline>

      <Inline space="space.300" shouldWrap>
        <Text>
          <Strong>Lead time:</Strong> {formatDuration(metrics.leadMs, hoursPerDay)}{' '}
          {metrics.done ? null : <Lozenge>open</Lozenge>}
        </Text>
        <Text>
          <Strong>Cycle time:</Strong> {metrics.cycleMs === null ? 'not started' : formatDuration(metrics.cycleMs, hoursPerDay)}
        </Text>
      </Inline>

      <Tabs id="tis-tabs">
        <TabList>
          <Tab>Status</Tab>
          <Tab>Assignee</Tab>
          <Tab>Groups</Tab>
          <Tab>Timeline</Tab>
        </TabList>
        <TabPanel>
          <BucketTable buckets={metrics.byStatus} hoursPerDay={hoursPerDay} nameLabel="Status" emptyText="No statuses" />
        </TabPanel>
        <TabPanel>
          <BucketTable buckets={metrics.byAssignee} hoursPerDay={hoursPerDay} nameLabel="Assignee" emptyText="No assignees" />
        </TabPanel>
        <TabPanel>
          <BucketTable
            buckets={metrics.byGroup}
            hoursPerDay={hoursPerDay}
            nameLabel="Status group"
            emptyText="No status groups configured. A Jira admin can add them in the app settings."
          />
        </TabPanel>
        <TabPanel>
          <DynamicTable
            head={{
              cells: [
                { key: 'status', content: 'Status' },
                { key: 'from', content: 'Entered' },
                { key: 'time', content: 'Time' },
              ],
            }}
            rows={data.timeline.map((s, i) => ({
              key: String(i),
              cells: [
                { key: 'status', content: s.current ? `${s.label} (current)` : s.label },
                { key: 'from', content: formatDateTime(s.start) },
                { key: 'time', content: formatDuration(s.end - s.start) },
              ],
            }))}
          />
          <Text size="small">Timeline durations are elapsed calendar time.</Text>
        </TabPanel>
      </Tabs>
      <Text size="small">
        {data.calendarId ? `Working time per "${data.calendarName}"; 1d = ${hoursPerDay}h.` : 'Calendar time; 1d = 24h.'}
      </Text>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
