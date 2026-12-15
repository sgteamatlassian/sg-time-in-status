// Preset storage (Forge KVS, one key per preset) and the Jira user lookups the share menu needs.

import api, { assumeTrustedRoute, route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { applySave, MAX_PRESETS_PER_OWNER, Preset, PresetSummary, SaveInput, visiblePresets } from '../core/presets';

const PREFIX = 'preset:';
/** Safety limit for one listing (KVS returns at most 100 per page). */
const MAX_SCANNED = 5000;

const keyOf = (id: string) => `${PREFIX}${id}`;
const validId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);

async function allPresets(): Promise<Preset[]> {
  const out: Preset[] = [];
  let cursor: string | undefined;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(PREFIX)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany<Preset>();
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

/** Presets the user can see, plus display names for owners and shared-with people. */
export async function listPresets(accountId: string): Promise<{ presets: PresetSummary[]; users: Record<string, string> }> {
  const presets = visiblePresets(await allPresets(), accountId);
  const ids = presets.flatMap((p) => [p.ownerId, ...p.view.accountIds, ...p.edit.accountIds]);
  return { presets, users: ids.length ? await getUserNames(ids) : {} };
}

export async function savePreset(accountId: string, id: unknown, input: SaveInput): Promise<{ error: string } | { preset: PresetSummary }> {
  let existing: Preset | null = null;
  if (id !== undefined && id !== null) {
    if (!validId(id)) return { error: 'Unknown preset' };
    existing = (await kvs.get<Preset>(keyOf(id))) ?? null;
    if (!existing) return { error: 'This preset was deleted' };
  } else {
    const own = (await allPresets()).filter((p) => p.ownerId === accountId).length;
    if (own >= MAX_PRESETS_PER_OWNER) return { error: `You can have at most ${MAX_PRESETS_PER_OWNER} presets` };
  }
  const result = applySave(existing, input, accountId, Date.now(), randomUUID());
  if ('error' in result) return result;
  await kvs.set(keyOf(result.preset.id), result.preset);
  const [summary] = visiblePresets([result.preset], accountId);
  return { preset: summary };
}

export async function deletePreset(accountId: string, id: unknown): Promise<{ error?: string; ok?: true }> {
  if (!validId(id)) return { error: 'Unknown preset' };
  const existing = await kvs.get<Preset>(keyOf(id));
  if (!existing) return { ok: true };
  if (existing.ownerId !== accountId) return { error: 'Only the owner can delete this preset' };
  await kvs.delete(keyOf(id));
  return { ok: true };
}
