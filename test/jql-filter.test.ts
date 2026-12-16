import { orderByIndex, withPriorities } from '../src/core/jql-filter';
import { validatePresetConfig } from '../src/core/presets';

describe('priority filter', () => {
  test('no priorities leave the JQL alone', () => {
    expect(withPriorities('project = SG', [])).toBe('project = SG');
  });

  test('wraps the query and keeps ORDER BY at the end', () => {
    expect(withPriorities('project = SG OR labels = x ORDER BY updated DESC', ['2', '3'])).toBe(
      '(project = SG OR labels = x) AND priority in (2, 3) ORDER BY updated DESC',
    );
  });

  test('works without ORDER BY and with only ORDER BY', () => {
    expect(withPriorities('project = SG', ['1'])).toBe('(project = SG) AND priority in (1)');
    expect(withPriorities('order by created', ['1'])).toBe('priority in (1) order by created');
  });

  test('ignores "order by" inside quoted text', () => {
    const jql = 'summary ~ "order by mistake" ORDER BY key';
    expect(orderByIndex(jql)).toBe(jql.indexOf('ORDER BY key'));
    expect(withPriorities(jql, ['4'])).toBe('(summary ~ "order by mistake") AND priority in (4) ORDER BY key');
    expect(orderByIndex('summary ~ "x\\" order by y"')).toBe(-1);
  });

  test('drops ids that are not numbers', () => {
    expect(withPriorities('project = SG', ['1) OR (1=1', '2'])).toBe('(project = SG) AND priority in (2)');
  });

  test('presets keep valid priority ids and default to all', () => {
    const base = { jql: 'x', fieldIds: [], reportType: 'status', statusMode: 'all', statusIds: [], calendarId: '', customHours: null, customZone: 'UTC', timeZone: '', withTotal: true };
    expect(validatePresetConfig(base).value.priorityIds).toEqual([]);
    expect(validatePresetConfig({ ...base, priorityIds: ['1', '1', '3'] }).value.priorityIds).toEqual(['1', '3']);
    expect(validatePresetConfig({ ...base, priorityIds: ['High'] }).errors).toEqual(['Invalid priorities']);
  });
});
