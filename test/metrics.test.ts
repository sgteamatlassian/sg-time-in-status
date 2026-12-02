import { computeIssueMetrics, MetricOptions } from '../src/core/metrics';
import { WorkCalendar } from '../src/core/types';
import { assigneeChange, H, issueWithPath, STATUS } from './helpers';

const opts = (o: Partial<MetricOptions> = {}): MetricOptions => ({
  now: 100 * H,
  calendar: null,
  statusGroups: [{ id: 'active', name: 'Active work', statusIds: ['3', '4'] }],
  cycleStartStatusIds: new Set(['3', '4']),
  doneStatusIds: new Set(['10', '11']),
  ...o,
});

describe('computeIssueMetrics', () => {
  const reworked = issueWithPath(STATUS.todo, [
    [10, STATUS.progress],
    [20, STATUS.review],
    [25, STATUS.progress],
    [30, STATUS.done],
  ]);

  it('sums time and visits per status', () => {
    const m = computeIssueMetrics(reworked, opts());
    expect(m.byStatus.map((b) => [b.label, b.ms / H, b.visits, b.current])).toEqual([
      ['To Do', 10, 1, false],
      ['In Progress', 15, 2, false],
      ['Review', 5, 1, false],
      ['Done', 70, 1, true],
    ]);
  });

  it('computes lead and cycle time for done issues', () => {
    const m = computeIssueMetrics(reworked, opts());
    expect(m.done).toBe(true);
    expect(m.leadMs).toBe(30 * H);
    expect(m.cycleMs).toBe(20 * H);
  });

  it('sums status groups and counts entries into the group', () => {
    const m = computeIssueMetrics(reworked, opts());
    expect(m.byGroup).toEqual([{ id: 'active', label: 'Active work', ms: 20 * H, visits: 1, current: false }]);
  });

  it('uses now as the end for open issues', () => {
    const open = issueWithPath(STATUS.todo, [[10, STATUS.progress]]);
    const m = computeIssueMetrics(open, opts());
    expect(m.done).toBe(false);
    expect(m.leadMs).toBe(100 * H);
    expect(m.cycleMs).toBe(90 * H);
    expect(m.byGroup[0].current).toBe(true);
  });

  it('has no cycle time when work never started', () => {
    const skipped = issueWithPath(STATUS.todo, [[10, STATUS.done]]);
    const m = computeIssueMetrics(skipped, opts());
    expect(m.cycleMs).toBeNull();
    expect(m.leadMs).toBe(10 * H);
    expect(m.byGroup[0].visits).toBe(0);
  });

  it('ends at the start of the final run of done statuses', () => {
    const closed = issueWithPath(STATUS.todo, [
      [10, STATUS.progress],
      [20, STATUS.done],
      [40, STATUS.closed],
    ]);
    expect(computeIssueMetrics(closed, opts()).leadMs).toBe(20 * H);
  });

  it('uses the last completion for reopened issues', () => {
    const reopened = issueWithPath(STATUS.todo, [
      [10, STATUS.progress],
      [20, STATUS.done],
      [40, STATUS.progress],
      [50, STATUS.done],
    ]);
    const m = computeIssueMetrics(reopened, opts());
    expect(m.leadMs).toBe(50 * H);
    expect(m.cycleMs).toBe(40 * H);
  });

  it('applies a working calendar', () => {
    const cal: WorkCalendar = {
      id: 'c',
      name: 'c',
      timezone: 'UTC',
      workingDays: [1, 2, 3, 4, 5],
      dayStart: '09:00',
      dayEnd: '17:00',
      holidays: [],
    };
    const mon = Date.parse('2024-01-01T09:00:00Z');
    const issue = issueWithPath(STATUS.todo, [], { created: mon });
    issue.histories = [
      { created: mon + 4 * H, items: [{ fieldId: 'status', from: '1', fromString: 'To Do', to: '10', toString: 'Done' }] },
    ];
    issue.currentStatus = STATUS.done;
    const m = computeIssueMetrics(issue, opts({ calendar: cal, now: mon + 7 * 24 * H }));
    expect(m.leadMs).toBe(4 * H);
    // Done from Mon 13:00 to next Mon 09:00: 4h Mon + 4 days * 8h = 36h
    expect(m.byStatus.find((b) => b.id === '10')?.ms).toBe(36 * H);
  });

  it('computes time per assignee including unassigned time', () => {
    const ann = { id: 'u1', name: 'Ann' };
    const bob = { id: 'u2', name: 'Bob' };
    const issue = issueWithPath(STATUS.todo, [], {
      currentAssignee: bob,
      histories: [assigneeChange(10 * H, null, ann), assigneeChange(40 * H, ann, bob)],
    });
    const m = computeIssueMetrics(issue, opts());
    expect(m.byAssignee.map((b) => [b.id, b.label, b.ms / H, b.current])).toEqual([
      ['__unassigned__', 'Unassigned', 10, false],
      ['u1', 'Ann', 30, false],
      ['u2', 'Bob', 60, true],
    ]);
  });
});
