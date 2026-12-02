import { ChangeHistory, IdName, Millis, Segment } from './types';

/**
 * Turns an issue's changelog into consecutive segments for one field.
 *
 * - The value before the first change is that change's `from` value; with no
 *   changes it is the current value.
 * - The last segment runs until `now`.
 * - Zero-length segments are dropped and neighbours with the same value merged,
 *   so A -> B -> A within the same second counts as one visit to A.
 * - Out-of-order or pre-creation timestamps are clamped so time never runs backwards.
 */
export function buildSegments(
  fieldId: string,
  created: Millis,
  current: IdName | null,
  histories: ChangeHistory[],
  now: Millis,
  nullLabel = 'None',
): Segment[] {
  const changes = histories
    .flatMap((h) => h.items.filter((i) => i.fieldId === fieldId).map((item) => ({ at: h.created, item })))
    .sort((a, b) => a.at - b.at);

  let value: string | null;
  let label: string;
  if (changes.length > 0) {
    value = changes[0].item.from;
    label = changes[0].item.fromString ?? (value === null ? nullLabel : value);
  } else {
    value = current?.id ?? null;
    label = current?.name ?? nullLabel;
  }

  const segments: Segment[] = [];
  let start = created;

  const push = (end: Millis, isCurrent: boolean) => {
    const last = segments[segments.length - 1];
    if (last && last.value === value) {
      last.end = end;
      last.current = isCurrent;
      return;
    }
    if (end > start || isCurrent) {
      segments.push({ value, label, start, end, current: isCurrent });
    }
  };

  for (const { at, item } of changes) {
    const t = Math.max(at, start);
    if (t > start) push(t, false);
    value = item.to;
    label = item.toString ?? (value === null ? nullLabel : value);
    start = t;
  }
  push(Math.max(now, start), true);

  return segments;
}
