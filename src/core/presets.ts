// Report presets (REQ-06): saved report settings, shared for viewing and/or editing.
// Pure logic only (model, permissions, validation); storage and Jira calls live in src/backend/presets.ts.

import { TimeWindow, validateTimeWindow } from './time-window';
import { isValidTimeZone } from './calendar';
import { validateCalendar } from './settings';
import { WorkCalendar } from './types';

/** Who a preset is shared with: only the owner, everyone on the site, or named people. */
export type Audience = 'private' | 'everyone' | 'users';

export interface Access {
  audience: Audience;
  /** Atlassian account ids; only used (and kept) when audience is 'users'. */
  accountIds: string[];
}

export const PRIVATE: Access = { audience: 'private', accountIds: [] };

export type PresetHours = Pick<WorkCalendar, 'workingDays' | 'dayStart' | 'dayEnd' | 'dayHours' | 'holidays'>;

/** Everything set on the report page. */
export interface PresetConfig {
  jql: string;
  fieldIds: string[];
  reportType: 'status' | 'assignee' | 'group' | 'leadCycle';
  statusMode: 'all' | 'include' | 'exclude';
  statusIds: string[];
  /** '' = calendar time (24/7), '__custom__' = customHours, otherwise a calendar id. */
  calendarId: string;
  customHours: PresetHours | null;
  /** Time zone of the custom hours when the report doesn't set one. */
  customZone: string;
  /** '' = the calendar's zone. */
  timeZone: string;
  withTotal: boolean;
  /** Which time counts (relative kinds stay relative). Presets saved before this existed mean all time. */
  timeWindow: TimeWindow;
  /** With a time window: hide issues that have no time inside it. */
  hideEmpty: boolean;
  /** Only issues with these priorities (ids); empty = all. */
  priorityIds: string[];
}

export interface Preset extends SharedBase {
  /** view: who can open and run it (editors can always view). edit: who can change its name and settings. */
  config: PresetConfig;
}

export const MAX_NAME_LENGTH = 80;
export const MAX_SHARED_USERS = 100;
export const MAX_PRESETS_PER_OWNER = 100;

const REPORT_TYPES = ['status', 'assignee', 'group', 'leadCycle'] as const;
const STATUS_MODES = ['all', 'include', 'exclude'] as const;
const ACCOUNT_ID = /^[A-Za-z0-9:_-]{1,128}$/;
const FIELD_ID = /^[A-Za-z0-9_.-]{1,100}$/;
const STATUS_ID = /^\d{1,20}$/;

function inAccess(a: Access, accountId: string): boolean {
  return a.audience === 'everyone' || (a.audience === 'users' && a.accountIds.includes(accountId));
}

/** Anything with an owner and view/edit access: presets and user calendars. */
export interface Shared {
  ownerId: string;
  view: Access;
  edit: Access;
}

/** Fields every shared item has, besides its body (a preset's config, a calendar's hours). */
export interface SharedBase extends Shared {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
}

export function canEdit(p: Shared, accountId: string): boolean {
  return p.ownerId === accountId || inAccess(p.edit, accountId);
}

export function canView(p: Shared, accountId: string): boolean {
  return canEdit(p, accountId) || inAccess(p.view, accountId);
}

/** Short text for the share menu, e.g. "Only the owner", "Everyone", "3 people". */
export function describeAccess(a: Access): string {
  if (a.audience === 'everyone') return 'Everyone';
  if (a.audience === 'users') return a.accountIds.length === 1 ? '1 person' : `${a.accountIds.length} people`;
  return 'Only the owner';
}

export function validateAccess(input: unknown, what: string): { errors: string[]; value: Access } {
  const errors: string[] = [];
  const o = (input ?? {}) as Partial<Access>;
  const audience = o.audience;
  if (audience !== 'private' && audience !== 'everyone' && audience !== 'users') {
    return { errors: [`${what}: choose who has access`], value: PRIVATE };
  }
  if (audience !== 'users') return { errors, value: { audience, accountIds: [] } };
  const ids = Array.isArray(o.accountIds) ? [...new Set(o.accountIds.map(String))] : [];
  if (ids.some((id) => !ACCOUNT_ID.test(id))) errors.push(`${what}: invalid user`);
  if (ids.length === 0) errors.push(`${what}: add at least one person`);
  if (ids.length > MAX_SHARED_USERS) errors.push(`${what}: at most ${MAX_SHARED_USERS} people`);
  return { errors, value: { audience, accountIds: ids } };
}

export function validatePresetName(input: unknown, kind = 'preset'): { errors: string[]; value: string } {
  const name = String(input ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return { errors: [`Enter a name for the ${kind}`], value: name };
  if (name.length > MAX_NAME_LENGTH) return { errors: [`The name can be at most ${MAX_NAME_LENGTH} characters`], value: name };
  return { errors: [], value: name };
}

/**
 * Checks report settings before they are stored. Field and status ids are only checked for shape:
 * fields or statuses deleted later are dropped when the preset is loaded.
 */
export function validatePresetConfig(input: unknown): { errors: string[]; value: PresetConfig } {
  const errors: string[] = [];
  const o = (input ?? {}) as Record<string, unknown>;
  const strings = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(String))] : []);

  const jql = String(o.jql ?? '');
  if (jql.length > 10_000) errors.push('The JQL is too long');

  const fieldIds = strings(o.fieldIds);
  if (fieldIds.length > 30 || fieldIds.some((id) => !FIELD_ID.test(id))) errors.push('Invalid fields');

  const reportType = REPORT_TYPES.find((t) => t === o.reportType);
  if (!reportType) errors.push('Invalid report type');
  const statusMode = STATUS_MODES.find((m) => m === o.statusMode);
  if (!statusMode) errors.push('Invalid status selection');

  const statusIds = strings(o.statusIds);
  if (statusIds.length > 500 || statusIds.some((id) => !STATUS_ID.test(id))) errors.push('Invalid statuses');

  const calendarId = String(o.calendarId ?? '');
  if (calendarId.length > 100) errors.push('Invalid calendar');

  const timeZone = String(o.timeZone ?? '');
  if (timeZone && !isValidTimeZone(timeZone)) errors.push(`Unknown time zone "${timeZone}"`);
  const customZone = String(o.customZone || 'UTC');
  if (!isValidTimeZone(customZone)) errors.push(`Unknown time zone "${customZone}"`);

  let customHours: PresetHours | null = null;
  if (o.customHours) {
    const checked = validateCalendar(
      { ...(o.customHours as object), id: 'custom', name: 'Custom hours', timezone: 'UTC' },
      'Custom hours',
    );
    errors.push(...checked.errors);
    const { workingDays, dayStart, dayEnd, dayHours, holidays } = checked.value;
    customHours = { workingDays, dayStart, dayEnd, holidays, ...(dayHours ? { dayHours } : {}) };
  }
  if (calendarId === '__custom__' && !customHours) errors.push('Custom hours are missing');
  // A user calendar also keeps a copy of its hours, used when a viewer of the preset can't see the calendar.
  if (calendarId.startsWith('user:') && !customHours) errors.push('The hours of the chosen calendar are missing');

  const priorityIds = strings(o.priorityIds);
  if (priorityIds.length > 100 || priorityIds.some((id) => !/^\d{1,10}$/.test(id))) errors.push('Invalid priorities');

  const window = validateTimeWindow(o.timeWindow);
  errors.push(...window.errors);

  return {
    errors,
    value: {
      jql,
      fieldIds,
      reportType: reportType ?? 'status',
      statusMode: statusMode ?? 'all',
      statusIds,
      calendarId,
      customHours,
      customZone,
      timeZone,
      withTotal: o.withTotal !== false,
      timeWindow: window.value,
      hideEmpty: o.hideEmpty === true,
      priorityIds,
    },
  };
}

/** What the report page gets for one shared item: the item plus what the viewer may do with it. */
export type SharedSummary<K extends string, B> = {
  id: string;
  name: string;
  ownerId: string;
  mine: boolean;
  canEdit: boolean;
  view: Access;
  edit: Access;
  updatedAt: number;
} & Record<K, B>;

export function summarizeShared<K extends string, B>(item: SharedBase & Record<K, B>, key: K, accountId: string): SharedSummary<K, B> {
  return {
    id: item.id,
    name: item.name,
    ownerId: item.ownerId,
    mine: item.ownerId === accountId,
    canEdit: canEdit(item, accountId),
    view: item.view,
    edit: item.edit,
    updatedAt: item.updatedAt,
    [key]: item[key],
  } as SharedSummary<K, B>;
}

/** Items this user may see: their own first, then shared ones; each group by name. */
export function visibleShared<K extends string, B>(all: (SharedBase & Record<K, B>)[], key: K, accountId: string): SharedSummary<K, B>[] {
  return all
    .filter((p) => canView(p, accountId))
    .map((p) => summarizeShared(p, key, accountId))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name));
}

export interface SharedSaveInput {
  name?: unknown;
  view?: unknown;
  edit?: unknown;
  /** updatedAt the client last saw; a different stored value means someone else saved in between. */
  expectedUpdatedAt?: unknown;
  /** The body (a preset's config, a calendar's hours); undefined = keep. */
  body?: unknown;
}

/**
 * Decides a save of a shared item: create (existing null) or update. Name and body can be changed by anyone
 * who can edit; sharing (view/edit) only by the owner. Fields not given are kept. `kind` names the item in
 * messages ("preset", "calendar"), `key` is where the body is stored.
 */
export function applySharedSave<K extends string, B>(
  kind: string,
  key: K,
  validateBody: (input: unknown) => { errors: string[]; value: B },
  existing: (SharedBase & Record<K, B>) | null,
  input: SharedSaveInput,
  accountId: string,
  now: number,
  newId: string,
): { error: string } | { item: SharedBase & Record<K, B> } {
  if (existing && !canEdit(existing, accountId)) return { error: `You can only view this ${kind}. Use "Save as" to keep your own copy.` };
  if (existing && input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updatedAt) {
    return { error: `Someone else changed this ${kind} in the meantime. Load it again before saving.` };
  }
  const errors: string[] = [];

  let name = existing?.name ?? '';
  if (input.name !== undefined || !existing) {
    const n = validatePresetName(input.name, kind);
    errors.push(...n.errors);
    name = n.value;
  }
  let body = existing?.[key];
  if (input.body !== undefined || !existing) {
    const c = validateBody(input.body);
    errors.push(...c.errors);
    body = c.value as (SharedBase & Record<K, B>)[K];
  }

  const sharingChanged = input.view !== undefined || input.edit !== undefined;
  if (existing && sharingChanged && existing.ownerId !== accountId) return { error: 'Only the owner can change who has access' };
  let view = existing?.view ?? PRIVATE;
  let edit = existing?.edit ?? PRIVATE;
  if (input.view !== undefined) {
    const v = validateAccess(input.view, 'Who can view');
    errors.push(...v.errors);
    view = v.value;
  }
  if (input.edit !== undefined) {
    const e = validateAccess(input.edit, 'Who can edit');
    errors.push(...e.errors);
    edit = e.value;
  }
  if (errors.length) return { error: errors.join('; ') };

  return {
    item: {
      id: existing?.id ?? newId,
      name,
      ownerId: existing?.ownerId ?? accountId,
      view,
      edit,
      [key]: body,
      createdAt: existing?.createdAt ?? now,
      updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
      updatedBy: accountId,
    } as SharedBase & Record<K, B>,
  };
}

// ---- Presets ----

/** What the report page gets for one preset. */
export type PresetSummary = SharedSummary<'config', PresetConfig>;

export function summarize(p: Preset, accountId: string): PresetSummary {
  return summarizeShared<'config', PresetConfig>(p, 'config', accountId);
}

/** Presets this user may see: their own first, then shared ones; each group by name. */
export function visiblePresets(all: Preset[], accountId: string): PresetSummary[] {
  return visibleShared<'config', PresetConfig>(all, 'config', accountId);
}

export interface SaveInput {
  name?: unknown;
  config?: unknown;
  view?: unknown;
  edit?: unknown;
  expectedUpdatedAt?: unknown;
}

/** Decides a preset save (see applySharedSave). */
export function applySave(
  existing: Preset | null,
  input: SaveInput,
  accountId: string,
  now: number,
  newId: string,
): { error: string } | { preset: Preset } {
  const { config, ...rest } = input;
  const r = applySharedSave<'config', PresetConfig>('preset', 'config', validatePresetConfig, existing, { ...rest, body: config }, accountId, now, newId);
  return 'error' in r ? r : { preset: r.item };
}
