import api, { route } from '@forge/api';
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

/** Calls Jira as the current user, so results respect their permissions. */
async function jira<T>(path: Route, body?: unknown): Promise<T> {
  const res = await api.asUser().requestJira(path, {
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
  };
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
  issues: IssueInput[];
  nextPageToken: string | null;
}

/** One page of a JQL search with changelogs attached. */
export async function searchIssueInputs(jql: string, nextPageToken: string | null, maxResults: number): Promise<IssuePage> {
  const page = await jira<{ issues?: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(route`/rest/api/3/search/jql`, {
    jql,
    maxResults,
    fields: ISSUE_FIELDS,
    nextPageToken: nextPageToken ?? undefined,
  });
  const issues = page.issues ?? [];
  const logs = await fetchChangelogs(issues.map((i) => i.id));
  return {
    issues: issues.map((i) => toInput(i, logs.get(i.id) ?? [])),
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
