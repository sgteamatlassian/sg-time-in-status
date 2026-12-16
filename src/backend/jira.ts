import api, { route } from '@forge/api';
import { assetIds, FieldMeta, isAssetField } from '../core/fields';
import { ChangeHistory, FieldChange, IssueInput, StatusInfo } from '../core/types';

export class JiraError extends Error {
  constructor(
    public status: number,
    body: string,
  ) {
    super(`Jira request failed (${status}): ${body.slice(0, 500)}`);
  }
}

type Route = ReturnType<typeof route>;

/**
 * Calls Jira as the current user, so results respect their permissions.
 * `asApp` is only used for Assets names (see getAssetNames).
 */
async function jira<T>(path: Route, body?: unknown, asApp = false): Promise<T> {
  const res = await (asApp ? api.asApp() : api.asUser()).requestJira(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new JiraError(res.status, await res.text());
  return (await res.json()) as T;
}

const ISSUE_FIELDS = ['summary', 'status', 'created', 'assignee', 'issuetype'];
const TRACKED_FIELDS = ['status', 'assignee'];

interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary?: string;
    created: string;
    status: { id: string; name: string };
    assignee?: { accountId: string; displayName: string } | null;
    issuetype?: { name: string };
  } & Record<string, unknown>;
}

interface JiraChangeItem {
  field?: string;
  fieldId?: string;
  from?: string | null;
  fromString?: string | null;
  to?: string | null;
  toString?: string | null;
}

interface JiraHistory {
  created: string | number;
  items: JiraChangeItem[];
}

function toMillis(v: string | number): number {
  return typeof v === 'number' ? v : Date.parse(v);
}

function normaliseHistory(h: JiraHistory): ChangeHistory {
  const items: FieldChange[] = h.items
    .map((i) => ({
      fieldId: i.fieldId ?? i.field ?? '',
      from: i.from ?? null,
      fromString: i.fromString ?? null,
      to: i.to ?? null,
      toString: i.toString ?? null,
    }))
    .filter((i) => TRACKED_FIELDS.includes(i.fieldId));
  return { created: toMillis(h.created), items };
}

function toInput(issue: JiraIssue, histories: ChangeHistory[]): IssueInput {
  const f = issue.fields;
  return {
    id: issue.id,
    key: issue.key,
    summary: f.summary ?? '',
    issueType: f.issuetype?.name ?? '',
    created: Date.parse(f.created),
    currentStatus: { id: f.status.id, name: f.status.name },
    currentAssignee: f.assignee ? { id: f.assignee.accountId, name: f.assignee.displayName } : null,
    histories,
  };
}

/** Status and assignee changelogs for up to 1000 issues, via the bulk changelog endpoint. */
async function fetchChangelogs(issueIds: string[]): Promise<Map<string, ChangeHistory[]>> {
  const result = new Map<string, ChangeHistory[]>(issueIds.map((id) => [id, []]));
  if (issueIds.length === 0) return result;
  let nextPageToken: string | undefined;
  do {
    const page = await jira<{
      issueChangeLogs?: { issueId: string; changeHistories?: JiraHistory[] }[];
      nextPageToken?: string;
    }>(route`/rest/api/3/changelog/bulkfetch`, {
      issueIdsOrKeys: issueIds,
      fieldIds: TRACKED_FIELDS,
      maxResults: 1000,
      nextPageToken,
    });
    for (const log of page.issueChangeLogs ?? []) {
      const list = result.get(log.issueId) ?? [];
      list.push(...(log.changeHistories ?? []).map(normaliseHistory));
      result.set(log.issueId, list);
    }
    nextPageToken = page.nextPageToken;
  } while (nextPageToken);
  return result;
}

export async function getIssueInput(issueIdOrKey: string): Promise<IssueInput> {
  const issue = await jira<JiraIssue>(route`/rest/api/3/issue/${issueIdOrKey}?fields=${ISSUE_FIELDS.join(',')}`);
  const logs = await fetchChangelogs([issue.id]);
  return toInput(issue, logs.get(issue.id) ?? []);
}

export interface IssuePage {
  /** `fields`: the raw current values of the requested report fields. */
  issues: { input: IssueInput; fields: Record<string, unknown> }[];
  nextPageToken: string | null;
}

/** One page of a JQL search with changelogs attached, plus the current values of `reportFieldIds`. */
export async function searchIssueInputs(
  jql: string,
  nextPageToken: string | null,
  maxResults: number,
  reportFieldIds: string[] = [],
): Promise<IssuePage> {
  const page = await jira<{ issues?: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(route`/rest/api/3/search/jql`, {
    jql,
    maxResults,
    fields: [...new Set([...ISSUE_FIELDS, ...reportFieldIds])],
    nextPageToken: nextPageToken ?? undefined,
  });
  const issues = page.issues ?? [];
  const logs = await fetchChangelogs(issues.map((i) => i.id));
  return {
    issues: issues.map((i) => ({
      input: toInput(i, logs.get(i.id) ?? []),
      fields: Object.fromEntries(reportFieldIds.map((id) => [id, i.fields[id]])),
    })),
    nextPageToken: page.isLast === false && page.nextPageToken ? page.nextPageToken : null,
  };
}

export async function countIssues(jql: string): Promise<number | null> {
  try {
    const res = await jira<{ count: number }>(route`/rest/api/3/search/approximate-count`, { jql });
    return res.count;
  } catch {
    return null; // only used for the progress bar
  }
}

export async function getStatuses(): Promise<StatusInfo[]> {
  const list = await jira<{ id: string; name: string; statusCategory?: { key: string } }[]>(route`/rest/api/3/status`);
  const byId = new Map<string, StatusInfo>();
  for (const s of list) byId.set(s.id, { id: s.id, name: s.name, category: s.statusCategory?.key ?? 'new' });
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** All priorities, in the site's order. */
export async function getPriorities(): Promise<{ id: string; name: string }[]> {
  // /priority/search needs a scope this app doesn't have; the plain list only needs read:jira-work.
  const list = await jira<{ id: string; name: string }[]>(route`/rest/api/3/priority`);
  return list.map((p) => ({ id: p.id, name: p.name }));
}

// ---- Fields ----

const FIELDS_TTL_MS = 5 * 60 * 1000;
let fieldsCache: { expires: number; fields: FieldMeta[] } | null = null;

/** All system and custom fields the user can see, sorted by name (kept for 5 minutes per instance). */
export async function getFields(): Promise<FieldMeta[]> {
  if (fieldsCache && fieldsCache.expires > Date.now()) return fieldsCache.fields;
  const list = await jira<{ id: string; name: string; schema?: { type?: string; items?: string; custom?: string } }[]>(
    route`/rest/api/3/field`,
  );
  const fields = list
    .filter((f) => f.id && f.name)
    .map((f) => ({ id: f.id, name: f.name, type: f.schema?.type, items: f.schema?.items, custom: f.schema?.custom }))
    .sort((a, b) => a.name.localeCompare(b.name));
  fieldsCache = { expires: Date.now() + FIELDS_TTL_MS, fields };
  return fields;
}

// ---- Assets names ----
// Assets field values only carry object ids. Names are read as the user, falling back to the app's rights
// for objects the user can't see (those users can already see the issue itself).
// Names are kept for 10 minutes per instance.

const ASSET_TTL_MS = 10 * 60 * 1000;
/** After a failed lookup, don't try (and log) again on every page for this long. */
const ASSET_RETRY_MS = 5 * 60 * 1000;
const assetNameCache = new Map<string, { expires: number; name: string }>();
let workspaceCache: { expires: number; id: string | null } | null = null;
let assetsFailedUntil = 0;

async function assetsWorkspaceId(): Promise<string | null> {
  if (workspaceCache && workspaceCache.expires > Date.now()) return workspaceCache.id;
  const json = await jira<{ values?: { workspaceId?: string }[] }>(route`/rest/servicedeskapi/assets/workspace`, undefined, true);
  const id = json.values?.[0]?.workspaceId ?? null;
  workspaceCache = { expires: Date.now() + ASSET_TTL_MS, id };
  return id;
}

/**
 * Names (labels) of the Assets objects used in `rawFields` for the given Assets fields.
 * If Assets can't be read, the names found so far are returned and a warning is logged;
 * the report then shows "(asset name not available)" instead of an id.
 */
export async function getAssetNames(
  rawFields: Record<string, unknown>[],
  fields: FieldMeta[],
): Promise<Map<string, string>> {
  const assetFieldIds = fields.filter(isAssetField).map((f) => f.id);
  const names = new Map<string, string>();
  if (assetFieldIds.length === 0) return names;

  const now = Date.now();
  const missing: string[] = [];
  for (const id of new Set(rawFields.flatMap((r) => assetFieldIds.flatMap((f) => assetIds(r[f]))))) {
    const hit = assetNameCache.get(id);
    if (hit && hit.expires > now) names.set(id, hit.name);
    else missing.push(id);
  }
  if (missing.length === 0 || now < assetsFailedUntil) return names;

  try {
    const workspace = await assetsWorkspaceId();
    if (!workspace) throw new Error('This site has no Assets workspace');
    if (assetNameCache.size > 20_000) assetNameCache.clear();
    const lookup = async (ids: string[], asApp: boolean) => {
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100); // digits only (assetIds), safe in AQL
        const page = await jira<{ values?: { id?: string | number; label?: string; name?: string }[] }>(
          route`/jsm/assets/workspace/${workspace}/v1/object/aql?startAt=0&maxResults=100&includeAttributes=false`,
          { qlQuery: `objectId in (${chunk.join(', ')})` },
          asApp,
        );
        for (const o of page.values ?? []) {
          const name = String(o.label ?? o.name ?? '');
          if (!name) continue;
          names.set(String(o.id), name);
          assetNameCache.set(String(o.id), { expires: now + ASSET_TTL_MS, name });
        }
      }
    };
    // Assets returns an empty result (not an error) for objects the caller may not see. On the sandbox the
    // app account sees none, so ask as the user first and only fall back to the app for what is left.
    await lookup(missing, false).catch((e) =>
      console.warn(`assets: lookup as user failed: ${e instanceof Error ? e.message : String(e)}`),
    );
    const notFound = missing.filter((id) => !names.has(id));
    if (notFound.length > 0) {
      await lookup(notFound, true);
      const still = notFound.filter((id) => !names.has(id)).length;
      if (still > 0) console.warn(`assets: ${still} of ${missing.length} object names not found`);
    }
  } catch (e) {
    assetsFailedUntil = Date.now() + ASSET_RETRY_MS;
    console.warn(`assets: names could not be read (next try in 5 min): ${e instanceof Error ? e.message : String(e)}`);
  }
  return names;
}
