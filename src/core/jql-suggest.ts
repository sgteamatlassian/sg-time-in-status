// Suggestions for the report's JQL field. Pure helpers, no Forge imports; used by the page and by tests.
// Ported from jsm-portal-jql-search (src/lib/suggest.js). Differences: this is an internal app, so people
// fields (with currentUser()) and all custom fields are offered; custom fields that share a name are offered
// as cf[id].
//
// jqlContext() works out what is being typed at the cursor (a field, an operator, a value, AND/OR, an ORDER BY
// field or direction); suggestionsFor() picks matching entries from the suggestion data the backend sent;
// applySuggestion() puts one into the text. Unusual queries (WAS, CHANGED, functions with arguments) simply get
// no suggestion: the field stays a plain text field.

export const MAX_SUGGESTIONS = 12;
export const MAX_VALUES_PER_FIELD = 300;

export type FieldKind = 'list' | 'text' | 'date' | 'key' | 'any' | 'user';

const EQUALITY = ['=', '!=', 'in', 'not in', 'is', 'is not'];
export const OPERATORS: Record<FieldKind, string[]> = {
  list: EQUALITY,
  user: [...EQUALITY, 'was', 'changed'],
  text: ['~', '!~', 'is', 'is not'],
  date: ['>=', '<=', '>', '<', '=', 'is', 'is not'],
  key: ['=', '!=', 'in', 'not in', '>', '>=', '<', '<='],
  any: ['=', '!=', '~', '!~', 'in', 'not in', '>', '>=', '<', '<=', 'is', 'is not'],
};

const DATE_VALUES = ['-1d', '-7d', '-30d', 'startOfDay()', 'startOfWeek()', 'startOfMonth()', 'startOfYear()', 'now()'];
const USER_VALUES = ['currentUser()'];

export interface SuggestField {
  name: string;
  kind: FieldKind;
  aliases: string[];
  values: string[];
  /** What to write for the field when it differs from its name (e.g. cf[10674] for a shared name). */
  insert?: string;
}

export interface SuggestData {
  fields: SuggestField[];
}

export type SuggestLists = Partial<Record<'projects' | 'statuses' | 'types' | 'priorities' | 'resolutions', string[]>>;

interface SystemField {
  name: string;
  kind: FieldKind;
  source?: keyof SuggestLists;
  values?: string[];
  extra?: string[];
  aliases?: string[];
}

/** System fields. `source` names the value list in the suggestion data; `values` are fixed values. */
export const SYSTEM_FIELDS: SystemField[] = [
  { name: 'project', kind: 'list', source: 'projects' },
  { name: 'status', kind: 'list', source: 'statuses' },
  { name: 'statusCategory', kind: 'list', values: ['To Do', 'In Progress', 'Done'] },
  { name: 'issuetype', kind: 'list', source: 'types', aliases: ['type'] },
  { name: 'priority', kind: 'list', source: 'priorities' },
  { name: 'resolution', kind: 'list', source: 'resolutions', extra: ['Unresolved'] },
  { name: 'assignee', kind: 'user', values: USER_VALUES },
  { name: 'reporter', kind: 'user', values: USER_VALUES },
  { name: 'creator', kind: 'user', values: USER_VALUES },
  { name: 'watcher', kind: 'user', values: USER_VALUES },
  { name: 'component', kind: 'list' },
  { name: 'fixVersion', kind: 'list', values: ['unreleasedVersions()', 'releasedVersions()'] },
  { name: 'affectedVersion', kind: 'list', values: ['unreleasedVersions()', 'releasedVersions()'] },
  { name: 'labels', kind: 'list' },
  { name: 'sprint', kind: 'list', values: ['openSprints()', 'closedSprints()', 'futureSprints()'] },
  { name: 'summary', kind: 'text' },
  { name: 'description', kind: 'text' },
  { name: 'comment', kind: 'text' },
  { name: 'text', kind: 'text' },
  { name: 'key', kind: 'key', aliases: ['issuekey', 'issue', 'id'] },
  { name: 'parent', kind: 'key' },
  { name: 'created', kind: 'date', values: DATE_VALUES, aliases: ['createdDate'] },
  { name: 'updated', kind: 'date', values: DATE_VALUES, aliases: ['updatedDate'] },
  { name: 'resolved', kind: 'date', values: DATE_VALUES, aliases: ['resolutiondate'] },
  { name: 'due', kind: 'date', values: DATE_VALUES, aliases: ['duedate'] },
  { name: 'statusCategoryChangedDate', kind: 'date', values: DATE_VALUES },
];

const clean = (list: unknown[] | undefined, max = MAX_VALUES_PER_FIELD) =>
  [...new Set((list ?? []).map((v) => String(v ?? '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .slice(0, max);

export interface SuggestCustomField {
  id: string;
  name: string;
  /** Jira schema type, e.g. 'date', 'datetime', 'user', 'string', 'option'. */
  type?: string;
  values?: string[];
}

function customKind(type: string | undefined, hasValues: boolean): FieldKind {
  if (hasValues) return 'list';
  if (type === 'date' || type === 'datetime') return 'date';
  if (type === 'user') return 'user';
  return 'any';
}

/**
 * Suggestion data: { fields }. lists: names per value list (a missing list means "no value suggestions for that
 * field"). customFields: [{ id, name, type?, values? }]. A custom field whose name is already taken (by a system
 * field or another custom field) is offered as "Name (cf[id])" and written as cf[id].
 */
export function buildSuggestData({ lists = {}, customFields = [] }: { lists?: SuggestLists; customFields?: SuggestCustomField[] } = {}): SuggestData {
  const fields: SuggestField[] = SYSTEM_FIELDS.map((f) => ({
    name: f.name,
    kind: f.kind,
    aliases: f.aliases ?? [],
    // Fixed values keep their order; lists from Jira are sorted.
    values: f.values ? [...f.values] : [...(f.extra ?? []), ...clean(f.source ? lists[f.source] : [])],
  }));
  const counts = new Map<string, number>();
  for (const c of customFields) {
    const n = String(c?.name ?? '').trim().toLowerCase();
    if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const system = new Set(fields.flatMap((f) => [f.name, ...f.aliases]).map((n) => n.toLowerCase()));
  for (const c of customFields) {
    const name = String(c?.name ?? '').trim();
    const m = /^customfield_(\d+)$/.exec(String(c?.id ?? ''));
    if (!name || !m) continue;
    const alias = `cf[${m[1]}]`;
    const values = clean(c.values);
    const kind = customKind(c.type, values.length > 0);
    const shared = system.has(name.toLowerCase()) || (counts.get(name.toLowerCase()) ?? 0) > 1;
    fields.push(
      shared
        ? { name: `${name} (${alias})`, kind, aliases: [alias], values: kind === 'user' ? USER_VALUES : kind === 'date' ? DATE_VALUES : values, insert: alias }
        : { name, kind, aliases: [alias], values: kind === 'user' ? USER_VALUES : kind === 'date' ? DATE_VALUES : values },
    );
  }
  return { fields };
}

const BARE = /^[A-Za-z0-9_.\-]+$/;
// Values that start with a digit are quoted: Jira would read a bare number as an id, not as a name.
const BARE_VALUE = /^(?:[A-Za-z_][A-Za-z0-9_.]*|-\d+[dwmyh]|[A-Za-z]+\(\))$/;
const RESERVED = new Set(['and', 'or', 'not', 'in', 'is', 'was', 'changed', 'order', 'by', 'empty', 'null', 'asc', 'desc']);
const quote = (s: string) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
/** A field name or value as it must be written in JQL. */
export const jqlWord = (s: string, value = false) =>
  (value ? BARE_VALUE : BARE).test(s) && !RESERVED.has(String(s).toLowerCase()) ? String(s) : quote(s);

const unquote = (s: string) => {
  const t = String(s ?? '');
  if (!/^["']/.test(t)) return t;
  const q = t[0];
  const body = t.endsWith(q) && t.length > 1 ? t.slice(1, -1) : t.slice(1);
  return body.replace(/\\(.)/g, '$1');
};

interface Token {
  type: 'word' | 'string' | 'op' | '(' | ')' | ',';
  text: string;
  start: number;
  end: number;
  open?: boolean;
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== ch) j += text[j] === '\\' ? 2 : 1;
      const closed = j < text.length;
      const end = closed ? j + 1 : text.length;
      out.push({ type: 'string', text: text.slice(i, end), start: i, end, open: !closed });
      i = end;
    } else if ('(),'.includes(ch)) {
      out.push({ type: ch as '(' | ')' | ',', text: ch, start: i, end: i + 1 });
      i += 1;
    } else if ('=!~<>'.includes(ch)) {
      let j = i;
      while (j < text.length && '=!~<>'.includes(text[j])) j += 1;
      out.push({ type: 'op', text: text.slice(i, j), start: i, end: j });
      i = j;
    } else {
      let j = i;
      while (j < text.length && !/[\s(),=!~<>"']/.test(text[j])) j += 1;
      out.push({ type: 'word', text: text.slice(i, j), start: i, end: j });
      i = j;
    }
  }
  return out;
}

export type ContextKind = 'field' | 'operator' | 'value' | 'keyword' | 'orderField' | 'orderDir';

export interface JqlContext {
  kind: ContextKind | null;
  field?: string | null;
  prefix?: string;
  from?: number;
  to?: number;
  empty?: boolean;
  afterNot?: boolean;
}

const NOTHING: JqlContext = { kind: null };

/**
 * What is being typed at `cursor` in `text`. from..to is the part of the text a suggestion replaces (the word
 * being typed, possibly nothing). `empty` is true after IS / IS NOT (only EMPTY fits); `afterNot` after a lone NOT
 * in the operator position.
 */
export function jqlContext(text: string, cursor = String(text ?? '').length): JqlContext {
  const src = String(text ?? '');
  const at = Math.max(0, Math.min(cursor, src.length));
  const tokens = tokenize(src.slice(0, at));
  let partial: Token | null = null;
  const last = tokens[tokens.length - 1];
  if (last && last.end === at && (last.type === 'word' || (last.type === 'string' && last.open) || last.type === 'op')) {
    partial = tokens.pop() ?? null;
  }

  let state = 'field';
  let field: string | null = null;
  let empty = false;
  let afterNot = false;
  let depth = 0; // parentheses of a function call inside a value
  for (const t of tokens) {
    const word = t.type === 'word' ? t.text.toLowerCase() : null;
    if (state === 'call') {
      if (t.type === '(') depth += 1;
      else if (t.type === ')') depth -= 1;
      if (depth === 0) state = 'keyword';
      continue;
    }
    switch (state) {
      case 'field':
        if (t.type === '(' || word === 'not') break;
        if (word === 'order') state = 'by';
        else if (t.type === 'word' || t.type === 'string') {
          field = unquote(t.text);
          empty = false;
          afterNot = false;
          state = 'operator';
        } else return NOTHING;
        break;
      case 'by':
        if (word !== 'by') return NOTHING;
        state = 'orderField';
        break;
      case 'operator':
        if (t.type === 'op') state = 'value';
        else if (word === 'in') state = 'listOpen';
        else if (word === 'not' && !afterNot) afterNot = true;
        else if (word === 'is') {
          empty = true;
          state = 'value';
        } else state = 'unknown';
        break;
      case 'listOpen':
        if (t.type !== '(') return NOTHING;
        state = 'listValue';
        break;
      case 'listValue':
        if (t.type === 'word' || t.type === 'string') state = 'listSep';
        else if (t.type === ')') state = 'keyword';
        else return NOTHING;
        break;
      case 'listSep':
        if (t.type === ',') state = 'listValue';
        else if (t.type === ')') state = 'keyword';
        else if (t.type === '(') {
          depth = 1;
          state = 'callInList';
        } else return NOTHING;
        break;
      case 'callInList':
        if (t.type === '(') depth += 1;
        else if (t.type === ')') depth -= 1;
        if (depth === 0) state = 'listSep';
        break;
      case 'value':
        if (empty && word === 'not') break;
        if (t.type === 'word' || t.type === 'string') state = 'keyword';
        else return NOTHING;
        break;
      case 'keyword':
        if (word === 'and' || word === 'or') state = 'field';
        else if (word === 'order') state = 'by';
        else if (t.type === '(') {
          depth = 1;
          state = 'call';
        } else if (t.type !== ')') state = 'unknown';
        break;
      case 'orderField':
        if (t.type === 'word' || t.type === 'string') state = 'orderDir';
        else return NOTHING;
        break;
      case 'orderDir':
        if (word === 'asc' || word === 'desc') state = 'orderSep';
        else if (t.type === ',') state = 'orderField';
        else return NOTHING;
        break;
      case 'orderSep':
        if (t.type !== ',') return NOTHING;
        state = 'orderField';
        break;
      default: // unknown: wait for the next AND / OR
        if (word === 'and' || word === 'or') state = 'field';
        else if (word === 'order') state = 'by';
    }
  }

  // An operator being typed ("!" on the way to "!=") belongs to the operator position only.
  if (partial?.type === 'op' && state !== 'operator') return NOTHING;
  const kinds: Record<string, ContextKind | null> = {
    field: 'field',
    operator: 'operator',
    value: 'value',
    listValue: 'value',
    keyword: 'keyword',
    orderField: 'orderField',
    orderDir: 'orderDir',
    orderSep: null,
  };
  const kind = kinds[state] ?? null;
  if (!kind) return NOTHING;
  return {
    kind,
    field: kind === 'operator' || kind === 'value' ? field : null,
    prefix: partial ? unquote(partial.text) : '',
    from: partial ? partial.start : at,
    to: at,
    empty: kind === 'value' && empty,
    afterNot: kind === 'operator' && afterNot,
  };
}

const findField = (data: SuggestData | null, name: string | null | undefined) => {
  const n = String(name ?? '').toLowerCase();
  return (data?.fields ?? []).find((f) => f.name.toLowerCase() === n || f.aliases.some((a) => a.toLowerCase() === n));
};

export interface Suggestion {
  label: string;
  insert: string;
}

/** Entries that start with the prefix first, then those that contain it; nothing when only an exact match is left. */
function matching(entries: Suggestion[], prefix: string | undefined): Suggestion[] {
  const p = String(prefix ?? '').toLowerCase();
  const starts: Suggestion[] = [];
  const contains: Suggestion[] = [];
  for (const e of entries) {
    const l = e.label.toLowerCase();
    if (l.startsWith(p)) starts.push(e);
    else if (p && l.includes(p)) contains.push(e);
  }
  const out = [...starts, ...contains].slice(0, MAX_SUGGESTIONS);
  return out.length === 1 && out[0].label.toLowerCase() === p ? [] : out;
}

const fieldEntry = (f: SuggestField): Suggestion => ({ label: f.name, insert: f.insert ?? jqlWord(f.name) });

/** Suggestions for a context. */
export function suggestionsFor(context: JqlContext | null, data: SuggestData | null): Suggestion[] {
  if (!context?.kind) return [];
  const fields = data?.fields ?? [];
  switch (context.kind) {
    case 'field':
      return matching(fields.map(fieldEntry), context.prefix);
    case 'orderField':
      return matching(
        fields.filter((f) => !['text', 'labels', 'comment', 'watcher'].includes(f.name)).map(fieldEntry),
        context.prefix,
      );
    case 'orderDir':
      return matching([{ label: 'ASC', insert: 'ASC' }, { label: 'DESC', insert: 'DESC' }], context.prefix);
    case 'keyword':
      return matching(['AND', 'OR', 'ORDER BY'].map((k) => ({ label: k, insert: k })), context.prefix);
    case 'operator': {
      const kind = findField(data, context.field)?.kind ?? 'any';
      const ops = context.afterNot ? ['in'] : OPERATORS[kind] ?? OPERATORS.any;
      return matching(ops.map((o) => ({ label: o, insert: o === 'in' || o === 'not in' ? `${o} (` : o })), context.prefix);
    }
    case 'value': {
      if (context.empty) return matching([{ label: 'EMPTY', insert: 'EMPTY' }], context.prefix);
      const f = findField(data, context.field);
      return matching((f?.values ?? []).map((v) => ({ label: v, insert: jqlWord(v, true) })), context.prefix);
    }
    default:
      return [];
  }
}

/** Put a suggestion into the text: { text, cursor }. A space follows unless one is there or a list was opened. */
export function applySuggestion(text: string, context: JqlContext, insert: string): { text: string; cursor: number } {
  const src = String(text ?? '');
  const before = src.slice(0, context.from ?? src.length);
  const after = src.slice(context.to ?? src.length);
  const gap = insert.endsWith('(') || /^[\s,)]/.test(after) ? '' : ' ';
  const head = `${before}${insert}${gap}`;
  return { text: `${head}${after}`, cursor: head.length };
}
