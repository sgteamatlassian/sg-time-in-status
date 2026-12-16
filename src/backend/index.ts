import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { hoursPerDay, isValidTimeZone } from '../core/calendar';
import { ASSET_FIELD_TYPE, fieldValueToText, selectReportFields } from '../core/fields';
import { computeIssueMetrics, MetricOptions, statusSegments } from '../core/metrics';
import { describeWindow, resolveTimeWindow, validateTimeWindow } from '../core/time-window';
import { findCalendar, resolveStatusSets, validateCalendar, validateSettings, withDefaults } from '../core/settings';
import { Settings, StatusInfo, WorkCalendar } from '../core/types';
import { countIssues, getAssetNames, getFields, getIssueInput, getPriorities, getStatuses, searchIssueInputs } from './jira';
import { deletePreset, deleteUserCalendar, listPresets, listUserCalendars, savePreset, saveUserCalendar, searchUsers } from './presets';
import { getSuggestData } from './suggest';

const SETTINGS_KEY = 'settings:v1';
const ADMIN_MODULE_KEY = 'tis-admin';
const REPORT_MODULE_KEY = 'tis-report';
const REPORT_PAGE_SIZE = 50;

async function loadSettings(): Promise<Settings> {
  return withDefaults(await kvs.get<Settings>(SETTINGS_KEY));
}

/**
 * `calendarId` undefined -> the configured default calendar;
 * '' or null -> calendar time (24/7); otherwise that calendar.
 */
function metricOptions(
  settings: Settings,
  statuses: StatusInfo[],
  calendarId: string | null | undefined,
  timeZone?: string,
  customCalendar?: WorkCalendar,
): MetricOptions {
  const found = customCalendar ?? findCalendar(settings, calendarId === undefined ? settings.defaultCalendarId : calendarId);
  // A report time zone overrides the calendar's own zone (which hours count as working hours).
  const calendar = found && timeZone ? { ...found, timezone: timeZone } : found;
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

/** Lists calendars for the calendar pickers (full details, so the report's hours popup can start from one). */
resolver.define('getCalendars', async () => {
  const settings = await loadSettings();
  return {
    calendars: settings.calendars,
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

/** Fields, operators and values for the report's JQL field (a typing aid; the search itself is unchanged). */
resolver.define('jqlSuggestions', async ({ context }) => {
  if (context.moduleKey !== REPORT_MODULE_KEY) return { error: 'Only available on the report page' };
  try {
    return await getSuggestData();
  } catch (e) {
    console.error('jqlSuggestions failed', e);
    return { error: errorMessage(e) };
  }
});

/** Fields and statuses for the report's pickers. Assets fields are flagged. */
resolver.define('getReportOptions', async () => {
  try {
    const [fields, statuses, priorities] = await Promise.all([
      getFields(),
      getStatuses(),
      // The priority filter is optional; without the list the page just hides it.
      getPriorities().catch((e) => {
        console.warn('getPriorities failed', e);
        return [];
      }),
    ]);
    return {
      fields: fields.map((f) => ({ id: f.id, name: f.name, asset: f.custom === ASSET_FIELD_TYPE })),
      statuses,
      priorities,
    };
  } catch (e) {
    console.error('getReportOptions failed', e);
    return { error: errorMessage(e) };
  }
});

/**
 * One page of the report. The report page calls this repeatedly with the returned
 * `nextPageToken`, which keeps each invocation well inside Forge's time limit.
 * Payload: jql, nextPageToken, calendarId, timeZone (IANA), fieldIds (report columns),
 * customCalendar (working days/hours set in the report's popup; used instead of calendarId),
 * timeWindow (only time inside it counts; resolved in the report's time zone).
 */
resolver.define('getReportPage', async ({ payload }) => {
  const jql = String(payload?.jql ?? '').trim();
  if (!jql) return { error: 'Enter a JQL query' };
  const timeZone = payload?.timeZone ? String(payload.timeZone) : undefined;
  if (timeZone && !isValidTimeZone(timeZone)) return { error: `Unknown time zone "${timeZone}"` };
  let customCalendar: WorkCalendar | undefined;
  if (payload?.customCalendar) {
    const checked = validateCalendar({ ...payload.customCalendar, id: 'custom', name: 'Custom hours' }, 'Custom hours');
    if (checked.errors.length) return { error: checked.errors.join('; ') };
    customCalendar = checked.value;
  }
  const windowCheck = validateTimeWindow(payload?.timeWindow);
  if (windowCheck.errors.length) return { error: windowCheck.errors.join('; ') };
  try {
    const allFields = await getFields();
    const { fields, unknown } = selectReportFields(payload?.fieldIds, allFields);
    if (unknown.length) return { error: `Unknown fields: ${unknown.join(', ')}` };

    const [settings, statuses, page] = await Promise.all([
      loadSettings(),
      getStatuses(),
      searchIssueInputs(jql, payload?.nextPageToken ?? null, REPORT_PAGE_SIZE, fields.map((f) => f.id)),
    ]);
    const opts = metricOptions(settings, statuses, payload?.calendarId, timeZone, customCalendar);
    const assetNames = await getAssetNames(page.issues.map((i) => i.fields), fields);
    const textOpts = { assetNames, timeZone: timeZone ?? opts.calendar?.timezone ?? 'UTC' };
    const window = resolveTimeWindow(windowCheck.value, opts.now, textOpts.timeZone);
    opts.window = window;

    return {
      ...calendarInfo(opts),
      timeZone: textOpts.timeZone,
      window: window ? { label: describeWindow(windowCheck.value, window), fromDate: window.fromDate, toDate: window.toDate } : null,
      rows: page.issues.map((i) => ({
        ...computeIssueMetrics(i.input, opts),
        fields: Object.fromEntries(fields.map((f) => [f.id, fieldValueToText(i.fields[f.id], f, textOpts)])),
      })),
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

// ---- Presets (report page only) ----

type Ctx = { accountId?: string; moduleKey?: string };

/** The signed-in user, if the call came from the report page. */
function presetUser(context: Ctx): string | null {
  return context.moduleKey === REPORT_MODULE_KEY && context.accountId ? context.accountId : null;
}

const NOT_ALLOWED = { error: 'Presets and own calendars are only available on the report page to signed-in users' };

resolver.define('listPresets', async ({ context }) => {
  const me = presetUser(context);
  if (!me) return NOT_ALLOWED;
  try {
    return { ...(await listPresets(me)), accountId: me };
  } catch (e) {
    console.error('listPresets failed', e);
    return { error: errorMessage(e) };
  }
});

/** Payload: id (omit to create), name, config, view, edit, expectedUpdatedAt. */
resolver.define('savePreset', async ({ payload, context }) => {
  const me = presetUser(context);
  if (!me) return NOT_ALLOWED;
  try {
    const { id, name, config, view, edit, expectedUpdatedAt } = payload ?? {};
    return await savePreset(me, id, { name, config, view, edit, expectedUpdatedAt });
  } catch (e) {
    console.error('savePreset failed', e);
    return { error: errorMessage(e) };
  }
});

resolver.define('deletePreset', async ({ payload, context }) => {
  const me = presetUser(context);
  if (!me) return NOT_ALLOWED;
  try {
    return await deletePreset(me, payload?.id);
  } catch (e) {
    console.error('deletePreset failed', e);
    return { error: errorMessage(e) };
  }
});

// ---- User calendars (report page only; shared like presets) ----

resolver.define('listUserCalendars', async ({ context }) => {
  const me = presetUser(context);
  if (!me) return NOT_ALLOWED;
  try {
    return await listUserCalendars(me);
  } catch (e) {
    console.error('listUserCalendars failed', e);
    return { error: errorMessage(e) };
  }
});

/** Payload: id (omit to create), name, calendar (working days, hours, holidays, timezone), view, edit, expectedUpdatedAt. */
resolver.define('saveUserCalendar', async ({ payload, context }) => {
  const me = presetUser(context);
  if (!me) return NOT_ALLOWED;
  try {
    const { id, name, calendar, view, edit, expectedUpdatedAt } = payload ?? {};
    return await saveUserCalendar(me, id, { name, calendar, view, edit, expectedUpdatedAt });
  } catch (e) {
    console.error('saveUserCalendar failed', e);
    return { error: errorMessage(e) };
  }
});

resolver.define('deleteUserCalendar', async ({ payload, context }) => {
  const me = presetUser(context);
  if (!me) return NOT_ALLOWED;
  try {
    return await deleteUserCalendar(me, payload?.id);
  } catch (e) {
    console.error('deleteUserCalendar failed', e);
    return { error: errorMessage(e) };
  }
});

resolver.define('searchUsers', async ({ payload, context }) => {
  if (!presetUser(context)) return NOT_ALLOWED;
  try {
    return { users: await searchUsers(String(payload?.query ?? '').slice(0, 100)) };
  } catch (e) {
    console.error('searchUsers failed', e);
    return { error: errorMessage(e) };
  }
});

export const handler = resolver.getDefinitions();
