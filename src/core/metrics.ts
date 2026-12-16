import { duration } from './calendar';
import { clipSegments, ResolvedWindow } from './time-window';
import { buildSegments } from './timeline';
import {
  Bucket,
  IssueInput,
  IssueMetrics,
  Millis,
  Segment,
  StatusGroup,
  UNASSIGNED_ID,
  UNASSIGNED_LABEL,
  WorkCalendar,
} from './types';

export interface MetricOptions {
  now: Millis;
  calendar: WorkCalendar | null;
  statusGroups: StatusGroup[];
  cycleStartStatusIds: Set<string>;
  doneStatusIds: Set<string>;
  /** Only time inside this window counts for status, assignee and group times (not lead/cycle time). */
  window?: Pick<ResolvedWindow, 'start' | 'end'> | null;
}

/** Sums segments per value, in order of first appearance. */
export function aggregate(segments: Segment[], cal: WorkCalendar | null, nullId = '__none__'): Bucket[] {
  const buckets = new Map<string, Bucket>();
  for (const s of segments) {
    const id = s.value ?? nullId;
    let b = buckets.get(id);
    if (!b) {
      b = { id, label: s.label, ms: 0, visits: 0, current: false };
      buckets.set(id, b);
    }
    b.ms += duration(s.start, s.end, cal);
    b.visits += 1;
    b.current = b.current || s.current;
  }
  return [...buckets.values()];
}

/** Time in each status group: summed time of its statuses; visits = entries into the group. */
export function groupBuckets(statusSegments: Segment[], groups: StatusGroup[], cal: WorkCalendar | null): Bucket[] {
  return groups.map((g) => {
    const ids = new Set(g.statusIds);
    let ms = 0;
    let visits = 0;
    let wasInside = false;
    let current = false;
    for (const s of statusSegments) {
      const inside = s.value !== null && ids.has(s.value);
      if (inside) {
        ms += duration(s.start, s.end, cal);
        if (!wasInside) visits += 1;
        if (s.current) current = true;
      }
      wasInside = inside;
    }
    return { id: g.id, label: g.name, ms, visits, current };
  });
}

/**
 * Lead time: created -> moment the issue entered its final run of "done" statuses
 * (or now when not done). Cycle time: first cycle-start status -> same end point.
 */
export function leadAndCycle(
  created: Millis,
  statusSegments: Segment[],
  opts: Pick<MetricOptions, 'now' | 'calendar' | 'cycleStartStatusIds' | 'doneStatusIds'>,
): { done: boolean; leadMs: Millis; cycleMs: Millis | null } {
  const isDone = (s: Segment) => s.value !== null && opts.doneStatusIds.has(s.value);

  let end = opts.now;
  let done = false;
  let i = statusSegments.length - 1;
  if (i >= 0 && isDone(statusSegments[i])) {
    done = true;
    while (i > 0 && isDone(statusSegments[i - 1])) i -= 1;
    end = statusSegments[i].start;
  }

  const first = statusSegments.find((s) => s.value !== null && opts.cycleStartStatusIds.has(s.value));
  const cycleStart = first && first.start <= end ? first.start : null;

  return {
    done,
    leadMs: duration(created, end, opts.calendar),
    cycleMs: cycleStart === null ? null : duration(cycleStart, end, opts.calendar),
  };
}

export function statusSegments(issue: IssueInput, now: Millis): Segment[] {
  return buildSegments('status', issue.created, issue.currentStatus, issue.histories, now);
}

export function assigneeSegments(issue: IssueInput, now: Millis): Segment[] {
  return buildSegments('assignee', issue.created, issue.currentAssignee, issue.histories, now, UNASSIGNED_LABEL);
}

export function computeIssueMetrics(issue: IssueInput, opts: MetricOptions): IssueMetrics {
  const statuses = statusSegments(issue, opts.now);
  const assignees = assigneeSegments(issue, opts.now);
  const { done, leadMs, cycleMs } = leadAndCycle(issue.created, statuses, opts);
  const inStatuses = clipSegments(statuses, opts.window ?? null);
  const inAssignees = clipSegments(assignees, opts.window ?? null);
  return {
    id: issue.id,
    key: issue.key,
    summary: issue.summary,
    issueType: issue.issueType,
    currentStatus: issue.currentStatus.name,
    done,
    byStatus: aggregate(inStatuses, opts.calendar),
    byAssignee: aggregate(inAssignees, opts.calendar, UNASSIGNED_ID),
    byGroup: groupBuckets(inStatuses, opts.statusGroups, opts.calendar),
    ...(opts.window ? { inWindow: inStatuses.length > 0 } : {}),
    leadMs,
    cycleMs,
  };
}
