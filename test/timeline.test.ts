import { buildSegments } from '../src/core/timeline';
import { assigneeChange, H, STATUS, statusChange } from './helpers';

describe('buildSegments', () => {
  it('returns one current segment when nothing changed', () => {
    const segs = buildSegments('status', 0, STATUS.todo, [], 5 * H);
    expect(segs).toEqual([{ value: '1', label: 'To Do', start: 0, end: 5 * H, current: true }]);
  });

  it('splits the timeline at each status change', () => {
    const segs = buildSegments(
      'status',
      0,
      STATUS.done,
      [statusChange(10 * H, STATUS.todo, STATUS.progress), statusChange(30 * H, STATUS.progress, STATUS.done)],
      50 * H,
    );
    expect(segs.map((s) => [s.label, s.start / H, s.end / H, s.current])).toEqual([
      ['To Do', 0, 10, false],
      ['In Progress', 10, 30, false],
      ['Done', 30, 50, true],
    ]);
  });

  it('sorts unordered histories', () => {
    const segs = buildSegments(
      'status',
      0,
      STATUS.done,
      [statusChange(30 * H, STATUS.progress, STATUS.done), statusChange(10 * H, STATUS.todo, STATUS.progress)],
      50 * H,
    );
    expect(segs.map((s) => s.label)).toEqual(['To Do', 'In Progress', 'Done']);
  });

  it('drops zero-length bounces and merges the neighbours', () => {
    const segs = buildSegments(
      'status',
      0,
      STATUS.todo,
      [statusChange(10 * H, STATUS.todo, STATUS.progress), statusChange(10 * H, STATUS.progress, STATUS.todo)],
      20 * H,
    );
    expect(segs).toEqual([{ value: '1', label: 'To Do', start: 0, end: 20 * H, current: true }]);
  });

  it('ignores other fields', () => {
    const segs = buildSegments('status', 0, STATUS.todo, [assigneeChange(H, null, { id: 'u1', name: 'Ann' })], 2 * H);
    expect(segs).toHaveLength(1);
  });

  it('clamps changes dated before creation', () => {
    const segs = buildSegments('status', 10 * H, STATUS.progress, [statusChange(5 * H, STATUS.todo, STATUS.progress)], 20 * H);
    expect(segs).toEqual([{ value: '3', label: 'In Progress', start: 10 * H, end: 20 * H, current: true }]);
  });

  it('labels empty values with the null label', () => {
    const ann = { id: 'u1', name: 'Ann' };
    const segs = buildSegments('assignee', 0, null, [assigneeChange(H, null, ann), assigneeChange(3 * H, ann, null)], 4 * H, 'Unassigned');
    expect(segs.map((s) => [s.value, s.label, s.end - s.start])).toEqual([
      [null, 'Unassigned', H],
      ['u1', 'Ann', 2 * H],
      [null, 'Unassigned', H],
    ]);
  });

  it('never ends before the last change when now is in the past', () => {
    const segs = buildSegments('status', 0, STATUS.progress, [statusChange(10 * H, STATUS.todo, STATUS.progress)], 5 * H);
    expect(segs[segs.length - 1]).toMatchObject({ start: 10 * H, end: 10 * H, current: true });
  });
});
