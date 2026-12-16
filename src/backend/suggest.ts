// Suggestion data for the report's JQL field (src/core/jql-suggest.ts), read as the current user.

import api, { route } from '@forge/api';
import { buildSuggestData, SuggestData } from '../core/jql-suggest';
import { getFields, getStatuses } from './jira';

type Route = ReturnType<typeof route>;

/** JSON from Jira, or null when it can't be read (suggestions are only a typing aid). */
async function get<T>(path: Route): Promise<T | null> {
  try {
    const res = await api.asUser().requestJira(path, { headers: { Accept: 'application/json' } });
    if (res.ok) return (await res.json()) as T;
    console.warn(`suggestions: HTTP ${res.status}`);
  } catch (e) {
    console.warn(`suggestions: ${e instanceof Error ? e.message : String(e)}`);
  }
  return null;
}

const names = (list: { name?: string }[] | null | undefined) => (list ?? []).map((x) => x?.name).filter((n): n is string => Boolean(n));

/** Project keys the user can browse (up to 500). */
async function projectKeys(): Promise<string[]> {
  const keys: string[] = [];
  for (let startAt = 0; startAt < 500; startAt += 100) {
    const page = await get<{ values?: { key?: string }[]; isLast?: boolean }>(
      route`/rest/api/3/project/search?startAt=${startAt}&maxResults=100&orderBy=key`,
    );
    keys.push(...(page?.values ?? []).map((p) => p.key).filter((k): k is string => Boolean(k)));
    if (!page || page.isLast !== false) break;
  }
  return keys;
}

export async function getSuggestData(): Promise<SuggestData> {
  const [projects, statuses, types, priorities, resolutions, fields] = await Promise.all([
    projectKeys(),
    getStatuses().then((list) => list.map((s) => s.name)).catch(() => []),
    get<{ name?: string }[]>(route`/rest/api/3/issuetype`).then(names),
    get<{ values?: { name?: string }[] }>(route`/rest/api/3/priority/search?maxResults=100`).then((r) => names(r?.values)),
    get<{ values?: { name?: string }[] }>(route`/rest/api/3/resolution/search?maxResults=100`).then((r) => names(r?.values)),
    getFields().catch(() => []),
  ]);
  return buildSuggestData({
    lists: { projects, statuses, types, priorities, resolutions },
    customFields: fields
      .filter((f) => f.id.startsWith('customfield_'))
      .map((f) => ({ id: f.id, name: f.name, type: f.type === 'array' ? f.items : f.type })),
  });
}
