import { localParts } from './calendar';

/** Jira's field type for Assets object fields (Product, Environment, ...). */
export const ASSET_FIELD_TYPE = 'com.atlassian.jira.plugins.cmdb:cmdb-object-cftype';

/** What the report needs to know about a Jira field (from GET /rest/api/3/field). */
export interface FieldMeta {
  id: string;
  name: string;
  /** schema.type, e.g. "string", "array", "datetime", "option". */
  type?: string;
  /** schema.items for arrays, e.g. "option", "user". */
  items?: string;
  /** schema.custom for custom fields, e.g. ASSET_FIELD_TYPE. */
  custom?: string;
}

export interface FieldTextOptions {
  /** Asset object id -> name (label). */
  assetNames?: Map<string, string>;
  /** Time zone for date-time values; default UTC. */
  timeZone?: string;
  /** Joins multiple values in one cell. */
  separator?: string;
}

export const DEFAULT_SEPARATOR = '; ';
/** Shown for an asset whose name could not be read (never the bare id). */
export const ASSET_NAME_MISSING = '(asset name not available)';

export const isAssetField = (f: Pick<FieldMeta, 'custom'> | undefined): boolean => f?.custom === ASSET_FIELD_TYPE;

/**
 * Display names for fields. Jira allows several fields with the same name (e.g. two Assets
 * fields called "Product"); those get their id added so pickers, headers and exports can
 * tell them apart: "Product (customfield_10812)".
 */
export function fieldLabels(fields: Pick<FieldMeta, 'id' | 'name'>[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const f of fields) counts.set(f.name.trim().toLowerCase(), (counts.get(f.name.trim().toLowerCase()) ?? 0) + 1);
  return new Map(fields.map((f) => [f.id, (counts.get(f.name.trim().toLowerCase()) ?? 0) > 1 ? `${f.name} (${f.id})` : f.name]));
}

export const MAX_REPORT_FIELDS = 30;

/**
 * The report fields a client asked for, checked against Jira's field list: known ids only,
 * no duplicates, in the requested order, at most `max`. Unknown ids are returned separately.
 */
export function selectReportFields(
  requested: unknown,
  all: FieldMeta[],
  max = MAX_REPORT_FIELDS,
): { fields: FieldMeta[]; unknown: string[] } {
  const byId = new Map(all.map((f) => [f.id, f]));
  const fields: FieldMeta[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(requested) ? requested : []) {
    const id = String(raw);
    if (seen.has(id)) continue;
    seen.add(id);
    const f = byId.get(id);
    if (!f) unknown.push(id);
    else if (fields.length < max) fields.push(f);
  }
  return { fields, unknown };
}

/** Asset object ids in a raw Assets field value ([{ workspaceId, objectId, id }] or a single object). */
export function assetIds(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list
    .map((v) => String((v as { objectId?: unknown })?.objectId ?? ''))
    .filter((id) => /^\d{1,15}$/.test(id));
}

/** Plain text of an Atlassian Document Format value (rich-text fields). */
export function adfToText(node: unknown): string {
  const parts: string[] = [];
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const o = n as { type?: string; text?: string; attrs?: Record<string, unknown>; content?: unknown[] };
    if (o.type === 'text' && typeof o.text === 'string') parts.push(o.text);
    else if (o.type === 'mention' || o.type === 'emoji') parts.push(String(o.attrs?.text ?? ''));
    else if (o.type === 'hardBreak') parts.push('\n');
    if (Array.isArray(o.content)) o.content.forEach(walk);
    if (o.type === 'paragraph' || o.type === 'heading' || o.type === 'listItem' || o.type === 'codeBlock') parts.push('\n');
  };
  walk(node);
  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function formatDateTime(value: string, timeZone: string): string {
  const t = Date.parse(value);
  if (Number.isNaN(t)) return value;
  const p = localParts(t, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.y}-${pad(p.m)}-${pad(p.d)} ${pad(p.h)}:${pad(p.mi)}`;
}

function objectToText(o: Record<string, unknown>): string {
  if (o.type === 'doc' && Array.isArray(o.content)) return adfToText(o);
  // Cascading select: { value, child: { value } }
  if (typeof o.value === 'string' && o.child && typeof o.child === 'object') {
    const child = (o.child as { value?: unknown }).value;
    return child ? `${o.value} › ${child}` : o.value;
  }
  // Issue links: { type: { inward, outward }, inwardIssue | outwardIssue }
  if (o.type && typeof o.type === 'object' && (o.inwardIssue || o.outwardIssue)) {
    const type = o.type as { inward?: string; outward?: string };
    if (o.outwardIssue) return `${type.outward ?? 'links to'} ${(o.outwardIssue as { key?: string }).key ?? ''}`.trim();
    return `${type.inward ?? 'linked from'} ${(o.inwardIssue as { key?: string }).key ?? ''}`.trim();
  }
  // Time tracking
  if ('originalEstimate' in o || 'remainingEstimate' in o || 'timeSpent' in o) {
    return [
      o.originalEstimate ? `Original ${o.originalEstimate}` : '',
      o.remainingEstimate ? `Remaining ${o.remainingEstimate}` : '',
      o.timeSpent ? `Spent ${o.timeSpent}` : '',
    ]
      .filter(Boolean)
      .join(', ');
  }
  if (typeof o.watchCount === 'number') return String(o.watchCount);
  if (typeof o.votes === 'number') return String(o.votes);
  if (Array.isArray(o.comments)) return `${o.total ?? o.comments.length} comments`;
  if (Array.isArray(o.worklogs)) return `${o.total ?? o.worklogs.length} worklogs`;
  for (const key of ['displayName', 'name', 'value', 'filename', 'key', 'emailAddress'] as const) {
    if (typeof o[key] === 'string' || typeof o[key] === 'number') return String(o[key]);
  }
  return '';
}

/**
 * One report cell for a field's current value. Multi-value fields become one cell with
 * `separator`; Assets fields show the objects' names (looked up beforehand), never their ids.
 */
export function fieldValueToText(raw: unknown, meta: FieldMeta | undefined, opts: FieldTextOptions = {}): string {
  const separator = opts.separator ?? DEFAULT_SEPARATOR;
  if (raw === null || raw === undefined || raw === '') return '';

  if (isAssetField(meta)) {
    return assetIds(raw)
      .map((id) => opts.assetNames?.get(id) || ASSET_NAME_MISSING)
      .join(separator);
  }

  const one = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') {
      if (meta?.type === 'datetime' || (meta?.type === 'array' && meta.items === 'datetime')) {
        return formatDateTime(v, opts.timeZone ?? 'UTC');
      }
      return v;
    }
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) return v.map(one).filter(Boolean).join(separator);
    if (typeof v === 'object') return objectToText(v as Record<string, unknown>);
    return String(v);
  };

  return one(raw);
}
