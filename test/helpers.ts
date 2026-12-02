import { ChangeHistory, IssueInput } from '../src/core/types';

export const H = 3_600_000;

export const STATUS = {
  todo: { id: '1', name: 'To Do' },
  progress: { id: '3', name: 'In Progress' },
  review: { id: '4', name: 'Review' },
  done: { id: '10', name: 'Done' },
  closed: { id: '11', name: 'Closed' },
};

type S = { id: string; name: string };

export function statusChange(at: number, from: S, to: S): ChangeHistory {
  return { created: at, items: [{ fieldId: 'status', from: from.id, fromString: from.name, to: to.id, toString: to.name }] };
}

export function assigneeChange(at: number, from: S | null, to: S | null): ChangeHistory {
  return {
    created: at,
    items: [
      { fieldId: 'assignee', from: from?.id ?? null, fromString: from?.name ?? null, to: to?.id ?? null, toString: to?.name ?? null },
    ],
  };
}

/** Builds an issue from a list of status steps: [[hour, status], ...] starting at hour 0 in `first`. */
export function issueWithPath(first: S, steps: [number, S][], extra: Partial<IssueInput> = {}): IssueInput {
  const histories: ChangeHistory[] = [];
  let prev = first;
  for (const [hour, s] of steps) {
    histories.push(statusChange(hour * H, prev, s));
    prev = s;
  }
  return {
    id: '10001',
    key: 'TEST-1',
    summary: 'Test issue',
    issueType: 'Task',
    created: 0,
    currentStatus: prev,
    currentAssignee: null,
    histories,
    ...extra,
  };
}
