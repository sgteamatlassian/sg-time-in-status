import { hoursPerDay, workingMillis } from '../src/core/calendar';
import { fieldLabels } from '../src/core/fields';
import { describeHours, validateCalendar } from '../src/core/settings';
import { orderStatusColumns } from '../src/core/table';
import { WorkCalendar } from '../src/core/types';
import { rowsToHours } from '../static/report/src/HoursPopup';
import { H } from './helpers';

const utc = (s: string) => Date.parse(s);

const shortFriday: WorkCalendar = {
  id: 'c',
  name: 'Short Friday',
  timezone: 'UTC',
  workingDays: [1, 2, 3, 4, 5],
  dayStart: '08:00',
  dayEnd: '17:00',
  dayHours: { '5': { start: '08:00', end: '13:00' } },
  holidays: [],
};

describe('per-day working hours', () => {
  it('uses a day’s own hours', () => {
    // 2024-01-05 is a Friday: 08:00-13:00 only
    expect(workingMillis(utc('2024-01-05T00:00:00Z'), utc('2024-01-06T00:00:00Z'), shortFriday)).toBe(5 * H);
    // Thursday keeps the default 08:00-17:00
    expect(workingMillis(utc('2024-01-04T00:00:00Z'), utc('2024-01-05T00:00:00Z'), shortFriday)).toBe(9 * H);
    // A whole week: 4 x 9h + 5h
    expect(workingMillis(utc('2024-01-01T00:00:00Z'), utc('2024-01-08T00:00:00Z'), shortFriday)).toBe(41 * H);
  });

  it('averages the working-day length', () => {
    expect(hoursPerDay(shortFriday)).toBe(8.25); // 41h / 5 days
  });

  it('describes the week compactly', () => {
    expect(describeHours(shortFriday)).toBe('Mon–Thu 08:00–17:00, Fri 08:00–13:00');
    expect(describeHours({ workingDays: [1, 3], dayStart: '09:00', dayEnd: '17:00' })).toBe('Mon 09:00–17:00, Wed 09:00–17:00');
    expect(describeHours({ workingDays: [], dayStart: '09:00', dayEnd: '17:00' })).toBe('No working days');
  });

  it('validates day hours', () => {
    expect(validateCalendar(shortFriday).errors).toEqual([]);
    const bad = validateCalendar({ ...shortFriday, dayHours: { '5': { start: '14:00', end: '13:00' }, '9': { start: '1', end: '2' } } });
    expect(bad.errors.join('\n')).toMatch(/Friday working day must end after it starts/);
    expect(bad.errors.join('\n')).toMatch(/invalid day hours for "9"/);
  });

  it('turns popup rows into default hours plus exceptions', () => {
    const rows = [1, 2, 3, 4, 5, 6, 0].map((day) => ({
      day,
      on: day >= 1 && day <= 5,
      start: '08:00',
      end: day === 5 ? '13:00' : '17:00',
    }));
    expect(rowsToHours(rows, ['2024-12-24'])).toEqual({
      workingDays: [1, 2, 3, 4, 5],
      dayStart: '08:00',
      dayEnd: '17:00',
      dayHours: { '5': { start: '08:00', end: '13:00' } },
      holidays: ['2024-12-24'],
    });
  });
});

describe('fieldLabels', () => {
  it('adds the id only to fields that share a name', () => {
    const labels = fieldLabels([
      { id: 'customfield_1', name: 'Product' },
      { id: 'customfield_2', name: 'Product' },
      { id: 'priority', name: 'Priority' },
    ]);
    expect(labels.get('customfield_1')).toBe('Product (customfield_1)');
    expect(labels.get('customfield_2')).toBe('Product (customfield_2)');
    expect(labels.get('priority')).toBe('Priority');
  });
});

describe('orderStatusColumns', () => {
  it('orders by category, then name; unknown statuses last', () => {
    const statuses = [
      { id: '1', name: 'To Do', category: 'new' },
      { id: '3', name: 'In Progress', category: 'indeterminate' },
      { id: '4', name: 'Review', category: 'indeterminate' },
      { id: '10', name: 'Done', category: 'done' },
      { id: '2', name: 'Backlog', category: 'new' },
    ];
    const cols = ['10', '4', 'x', '1', '3', '2'].map((id) => ({ id, label: statuses.find((s) => s.id === id)?.name ?? id }));
    expect(orderStatusColumns(cols, statuses).map((c) => c.label)).toEqual(['Backlog', 'To Do', 'In Progress', 'Review', 'Done', 'x']);
    expect(orderStatusColumns(cols, undefined)).toBe(cols);
  });
});
