// Storage of presets and user calendars (Forge KVS, one key per item) and the Jira user lookups the share menu needs.

import api, { assumeTrustedRoute, route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { applySave, MAX_PRESETS_PER_OWNER, Preset, PresetSummary, SaveInput, SharedBase, visiblePresets } from '../core/presets';
import {
  applyCalendarSave,
  CalendarSaveInput,
  CalendarSummary,
  MAX_CALENDARS_PER_OWNER,
  UserCalendar,
  visibleCalendars,
} from '../core/user-calendars';

/** Safety limit for one listing (KVS returns at most 100 per page). */
const MAX_SCANNED = 5000;
const PRESET_PREFIX = 'preset:';
const CALENDAR_PREFIX = 'ucal:';

const validId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);

async function allItems<T>(prefix: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany<T>();
    out.push(...page.results.map((r) => r.value));
    cursor = page.nextCursor;
  } while (cursor && out.length < MAX_SCANNED);
  return out;
}

export interface UserInfo {
  accountId: string;
  displayName: string;
}

/** Display names for account ids (as the current user; unknown ids are left out). */
export async function getUserNames(accountIds: string[]): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  const ids = [...new Set(accountIds)];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const query = chunk.map((id) => `accountId=${encodeURIComponent(id)}`).join('&');
    // route`` would escape the repeated accountId= params; every id is URI-encoded above.
    const res = await api.asUser().requestJira(assumeTrustedRoute(`/rest/api/3/user/bulk?maxResults=100&${query}`), {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      console.warn(`presets: user names could not be read (${res.status})`);
      continue;
    }
    const json = (await res.json()) as { values?: { accountId: string; displayName?: string }[] };
    for (const u of json.values ?? []) names[u.accountId] = u.displayName ?? u.accountId;
  }
  return names;
}

/** People matching a name or email, for the share menu (active human accounts only). */
export async function searchUsers(query: string): Promise<UserInfo[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const res = await api.asUser().requestJira(route`/rest/api/3/user/search?query=${q}&maxResults=20`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`User search failed (${res.status})`);
  const list = (await res.json()) as { accountId: string; displayName?: string; accountType?: string; active?: boolean }[];
  return list
    .filter((u) => u.accountType === 'atlassian' && u.active !== false)
    .slice(0, 10)
    .map((u) => ({ accountId: u.accountId, displayName: u.displayName ?? u.accountId }));
}

/** Display names for owners and shared-with people of the given items. */
function namesFor(items: Pick<SharedBase, 'ownerId' | 'view' | 'edit'>[]): Promise<Record<string, string>> {
  const ids = items.flatMap((p) => [p.ownerId, ...p.view.accountIds, ...p.edit.accountIds]);
  return ids.length ? getUserNames(ids) : Promise.resolve({});
}

/** Loads an existing item for a save, or checks the per-owner limit for a new one. */
async function loadForSave<T extends SharedBase>(
  prefix: string,
  accountId: string,
  id: unknown,
  kind: string,
  max: number,
): Promise<{ error: string } | { existing: T | null }> {
  if (id !== undefined && id !== null) {
    if (!validId(id)) return { error: `Unknown ${kind}` };
    const existing = (await kvs.get<T>(`${prefix}${id}`)) ?? null;
    return existing ? { existing } : { error: `This ${kind} was deleted` };
  }
  const own = (await allItems<T>(prefix)).filter((p) => p.ownerId === accountId).length;
  return own >= max ? { error: `You can have at most ${max} ${kind}s` } : { existing: null };
}

async function deleteItem(prefix: string, kind: string, accountId: string, id: unknown): Promise<{ error?: string; ok?: true }> {
  if (!validId(id)) return { error: `Unknown ${kind}` };
  const existing = await kvs.get<SharedBase>(`${prefix}${id}`);
  if (!existing) return { ok: true };
  if (existing.ownerId !== accountId) return { error: `Only the owner can delete this ${kind}` };
  await kvs.delete(`${prefix}${id}`);
  return { ok: true };
}

// ---- Presets ----

/** Presets the user can see, plus display names for owners and shared-with people. */
export async function listPresets(accountId: string): Promise<{ presets: PresetSummary[]; users: Record<string, string> }> {
  const presets = visiblePresets(await allItems<Preset>(PRESET_PREFIX), accountId);
  return { presets, users: await namesFor(presets) };
}

export async function savePreset(accountId: string, id: unknown, input: SaveInput): Promise<{ error: string } | { preset: PresetSummary }> {
  const loaded = await loadForSave<Preset>(PRESET_PREFIX, accountId, id, 'preset', MAX_PRESETS_PER_OWNER);
  if ('error' in loaded) return loaded;
  const result = applySave(loaded.existing, input, accountId, Date.now(), randomUUID());
  if ('error' in result) return result;
  await kvs.set(`${PRESET_PREFIX}${result.preset.id}`, result.preset);
  return { preset: visiblePresets([result.preset], accountId)[0] };
}

export function deletePreset(accountId: string, id: unknown) {
  return deleteItem(PRESET_PREFIX, 'preset', accountId, id);
}

// ---- User calendars ----

export async function listUserCalendars(accountId: string): Promise<{ calendars: CalendarSummary[]; users: Record<string, string> }> {
  const calendars = visibleCalendars(await allItems<UserCalendar>(CALENDAR_PREFIX), accountId);
  return { calendars, users: await namesFor(calendars) };
}

export async function saveUserCalendar(
  accountId: string,
  id: unknown,
  input: CalendarSaveInput,
): Promise<{ error: string } | { calendar: CalendarSummary }> {
  const loaded = await loadForSave<UserCalendar>(CALENDAR_PREFIX, accountId, id, 'calendar', MAX_CALENDARS_PER_OWNER);
  if ('error' in loaded) return loaded;
  const result = applyCalendarSave(loaded.existing, input, accountId, Date.now(), randomUUID());
  if ('error' in result) return result;
  await kvs.set(`${CALENDAR_PREFIX}${result.calendar.id}`, result.calendar);
  return { calendar: visibleCalendars([result.calendar], accountId)[0] };
}

export function deleteUserCalendar(accountId: string, id: unknown) {
  return deleteItem(CALENDAR_PREFIX, 'calendar', accountId, id);
}
