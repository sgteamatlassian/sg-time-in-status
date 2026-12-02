import { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import { DynamicTable, Lozenge, Select, Text } from '@forge/react';
import { formatDuration } from '../core/format';
import { Bucket, IssueMetrics } from '../core/types';

export interface CalendarInfo {
  calendarId: string;
  calendarName: string;
  hoursPerDay: number;
}

export interface IssueResponse extends CalendarInfo {
  error?: string;
  metrics: IssueMetrics;
  timeline: { label: string; start: number; end: number; current: boolean }[];
}

export interface ReportPageResponse extends CalendarInfo {
  error?: string;
  rows: IssueMetrics[];
  nextPageToken: string | null;
}

interface CalendarsResponse {
  calendars: { id: string; name: string }[];
  defaultCalendarId: string;
}

/** Typed wrapper around `invoke` (we never pass invoke metadata, so the body is returned as-is). */
export function call<T>(functionKey: string, payload?: Record<string, unknown>): Promise<T> {
  return invoke(functionKey, payload as never) as Promise<T>;
}

export interface Option {
  label: string;
  value: string;
}

export const CALENDAR_TIME: Option = { label: 'Calendar time (24/7)', value: '' };

/** Loads the calendar options. The default calendar id is '' for calendar time. */
export function useCalendarOptions(): { options: Option[]; defaultId: string | null } {
  const [state, setState] = useState<{ options: Option[]; defaultId: string | null }>({
    options: [CALENDAR_TIME],
    defaultId: null,
  });
  useEffect(() => {
    call<CalendarsResponse>('getCalendars')
      .then((r) =>
        setState({
          options: [CALENDAR_TIME, ...r.calendars.map((c) => ({ label: c.name, value: c.id }))],
          defaultId: r.defaultCalendarId,
        }),
      )
      .catch(() => undefined);
  }, []);
  return state;
}

export function CalendarSelect(props: { options: Option[]; value: string; onChange: (id: string) => void; label?: string }) {
  return (
    <Select
      inputId="calendar-select"
      aria-label={props.label ?? 'Calendar'}
      options={props.options}
      value={props.options.find((o) => o.value === props.value) ?? CALENDAR_TIME}
      onChange={(o: Option | null) => props.onChange(o?.value ?? '')}
    />
  );
}

/** Table of buckets: value, time, visits, average per visit. */
export function BucketTable(props: { buckets: Bucket[]; hoursPerDay: number; nameLabel: string; emptyText: string }) {
  const { buckets, hoursPerDay } = props;
  return (
    <DynamicTable
      head={{
        cells: [
          { key: 'name', content: props.nameLabel, isSortable: true },
          { key: 'time', content: 'Time', isSortable: true },
          { key: 'visits', content: 'Visits', isSortable: true },
          { key: 'avg', content: 'Avg per visit', isSortable: true },
        ],
      }}
      rows={buckets.map((b) => {
        const avg = b.visits ? b.ms / b.visits : 0;
        return {
          key: b.id,
          cells: [
            {
              key: b.label,
              content: (
                <Text>
                  {b.label} {b.current ? <Lozenge appearance="inprogress">current</Lozenge> : null}
                </Text>
              ),
            },
            { key: b.ms, content: formatDuration(b.ms, hoursPerDay) },
            { key: b.visits, content: String(b.visits) },
            { key: avg, content: b.visits ? formatDuration(avg, hoursPerDay) : '–' },
          ],
        };
      })}
      emptyView={<Text>{props.emptyText}</Text>}
    />
  );
}
