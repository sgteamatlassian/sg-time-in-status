import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { hoursPerDay } from '../core/calendar';
import { computeIssueMetrics, MetricOptions, statusSegments } from '../core/metrics';
import { findCalendar, resolveStatusSets, validateSettings, withDefaults } from '../core/settings';
import { Settings, StatusInfo } from '../core/types';
import { countIssues, getIssueInput, getStatuses, searchIssueInputs } from './jira';

const SETTINGS_KEY = 'settings:v1';
const ADMIN_MODULE_KEY = 'tis-admin';
const REPORT_PAGE_SIZE = 50;

async function loadSettings(): Promise<Settings> {
  return withDefaults(await kvs.get<Settings>(SETTINGS_KEY));
}

/**
 * `calendarId` undefined -> the configured default calendar;
 * '' or null -> calendar time (24/7); otherwise that calendar.
 */
function metricOptions(settings: Settings, statuses: StatusInfo[], calendarId: string | null | undefined): MetricOptions {
  const calendar = findCalendar(settings, calendarId === undefined ? settings.defaultCalendarId : calendarId);
  return {
    now: Date.now(),
    calendar,
    statusGroups: settings.statusGroups,
    ...resolveStatusSets(settings, statuses),
  };
}

function calendarInfo(opts: MetricOptions) {
  return {
    calendarId: opts.calendar?.id ?? '',
    calendarName: opts.calendar?.name ?? 'Calendar time (24/7)',
    hoursPerDay: opts.calendar ? hoursPerDay(opts.calendar) : 24,
  };
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const resolver = new Resolver();

/** Lists calendars for the calendar pickers. */
resolver.define('getCalendars', async () => {
  const settings = await loadSettings();
  return {
    calendars: settings.calendars.map((c) => ({ id: c.id, name: c.name })),
    defaultCalendarId: settings.defaultCalendarId ?? '',
  };
});

/** Metrics and status timeline for the issue the panel is shown on. */
resolver.define('getIssueMetrics', async ({ payload, context }) => {
  const issueKey: string | undefined = context.extension?.issue?.key ?? context.extension?.issue?.id;
  if (!issueKey) return { error: 'No issue in context' };
  try {
    const [settings, statuses, issue] = await Promise.all([loadSettings(), getStatuses(), getIssueInput(issueKey)]);
    const opts = metricOptions(settings, statuses, payload?.calendarId);
    const segments = statusSegments(issue, opts.now);
    return {
      ...calendarInfo(opts),
      metrics: computeIssueMetrics(issue, opts),
      timeline: segments.map((s) => ({ label: s.label, start: s.start, end: s.end, current: s.current })),
    };
  } catch (e) {
    console.error('getIssueMetrics failed', e);
    return { error: errorMessage(e) };
  }
});

/** Approximate number of issues for a JQL query (for progress display). */
resolver.define('countIssues', async ({ payload }) => {
  const jql = String(payload?.jql ?? '').trim();
  return { count: jql ? await countIssues(jql) : 0 };
});

/**
 * One page of the report. The report page calls this repeatedly with the returned
 * `nextPageToken`, which keeps each invocation well inside Forge's time limit.
 */
resolver.define('getReportPage', async ({ payload }) => {
  const jql = String(payload?.jql ?? '').trim();
  if (!jql) return { error: 'Enter a JQL query' };
  try {
    const [settings, statuses, page] = await Promise.all([
      loadSettings(),
      getStatuses(),
      searchIssueInputs(jql, payload?.nextPageToken ?? null, REPORT_PAGE_SIZE),
    ]);
    const opts = metricOptions(settings, statuses, payload?.calendarId);
    return {
      ...calendarInfo(opts),
      rows: page.issues.map((i) => computeIssueMetrics(i, opts)),
      nextPageToken: page.nextPageToken,
    };
  } catch (e) {
    console.error('getReportPage failed', e);
    return { error: errorMessage(e) };
  }
});

/** Settings and all statuses, for the admin page. */
resolver.define('getSettings', async () => {
  const [settings, statuses] = await Promise.all([loadSettings(), getStatuses()]);
  return { settings, statuses };
});

resolver.define('saveSettings', async ({ payload, context }) => {
  if (context.moduleKey !== ADMIN_MODULE_KEY) return { ok: false, errors: ['Settings can only be changed on the admin page'] };
  const result = validateSettings(payload?.settings);
  if (!result.ok) return result;
  await kvs.set(SETTINGS_KEY, result.value);
  return { ok: true, settings: result.value };
});

export const handler = resolver.getDefinitions();
