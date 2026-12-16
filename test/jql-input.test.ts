// Ported from jsm-portal-jql-search (test/jql-highlight.test.js, test/suggest.test.js), adapted to this app:
// people fields are offered, all custom fields are offered, shared names become cf[id].
import { jqlPieces } from '../src/core/jql-highlight';
import { applySuggestion, buildSuggestData, jqlContext, jqlWord, suggestionsFor } from '../src/core/jql-suggest';

const kinds = (text: string) =>
  jqlPieces(text)
    .filter((p) => p.kind !== 'space')
    .map((p) => [p.text, p.kind]);

describe('jqlPieces (colours)', () => {
  it('joins back to the query exactly', () => {
    for (const q of ['', 'created >= -30d order by created DESC', 'a = "x y" AND (b in (1, 2))', 'status = "open', "x ~ 'it''s' !"]) {
      expect(jqlPieces(q).map((p) => p.text).join('')).toBe(q);
    }
  });

  it('tells fields, operators, values and keywords apart', () => {
    expect(kinds('created >= -30d AND status = Open order by created DESC')).toEqual([
      ['created', 'field'], ['>=', 'operator'], ['-30d', 'number'], ['AND', 'keyword'],
      ['status', 'field'], ['=', 'operator'], ['Open', 'value'],
      ['order', 'keyword'], ['by', 'keyword'], ['created', 'field'], ['DESC', 'keyword'],
    ]);
  });

  it('handles quoted field names, quoted values, lists and functions', () => {
    expect(kinds('"Product (SGSD)" = "SYM TMS" AND type in (Change, IR) AND assignee = currentUser()')).toEqual([
      ['"Product (SGSD)"', 'field'], ['=', 'operator'], ['"SYM TMS"', 'string'], ['AND', 'keyword'],
      ['type', 'field'], ['in', 'keyword'], ['(', 'punct'], ['Change', 'value'], [',', 'punct'], ['IR', 'value'], [')', 'punct'],
      ['AND', 'keyword'], ['assignee', 'field'], ['=', 'operator'], ['currentUser', 'function'], ['(', 'punct'], [')', 'punct'],
    ]);
    expect(kinds('Customer is not EMPTY')).toEqual([['Customer', 'field'], ['is', 'keyword'], ['not', 'keyword'], ['EMPTY', 'keyword']]);
  });
});

const data = buildSuggestData({
  lists: {
    projects: ['SLV', 'SGSD'],
    statuses: ['Open', 'In Analysis', 'In Progress', 'Closed', 'Open'],
    types: ['PR', 'IR'],
    priorities: ['Major', 'Minor'],
  },
  customFields: [
    { id: 'customfield_10407', name: 'Urgency', type: 'option' },
    { id: 'customfield_1', name: 'status' },
    { id: 'customfield_10674', name: 'Product' },
    { id: 'customfield_10511', name: 'Product' },
    { id: 'customfield_20', name: 'Go-live', type: 'date' },
    { id: 'customfield_21', name: 'Approver', type: 'user' },
    { id: 'bad', name: 'X' },
  ],
});
const ctx = (text: string) => jqlContext(text);
const labels = (text: string) => suggestionsFor(ctx(text), data).map((s) => s.label);

describe('suggestion data', () => {
  it('has system fields, sorted unique values and all custom fields', () => {
    const names = data.fields.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['status', 'Urgency', 'assignee', 'reporter']));
    expect(names).not.toContain('X');
    expect(data.fields.find((f) => f.name === 'status')?.values).toEqual(['Closed', 'In Analysis', 'In Progress', 'Open']);
    expect(data.fields.find((f) => f.name === 'resolution')?.values).toEqual(['Unresolved']);
    expect(data.fields.find((f) => f.name === 'Urgency')?.aliases).toEqual(['cf[10407]']);
  });

  it('offers fields with a shared name as cf[id]', () => {
    expect(labels('Prod')).toEqual(['Product (cf[10674])', 'Product (cf[10511])']);
    expect(labels('stat')).toEqual(['status', 'statusCategory', 'statusCategoryChangedDate', 'status (cf[1])']);
    const c = jqlContext('Prod');
    const s = suggestionsFor(c, data).find((x) => x.label === 'Product (cf[10511])')!;
    expect(applySuggestion('Prod', c, s.insert)).toEqual({ text: 'cf[10511] ', cursor: 10 });
  });

  it('gives date and people custom fields their values and operators', () => {
    expect(labels('Go-live = ')).toEqual(expect.arrayContaining(['-7d', 'startOfMonth()']));
    expect(labels('Go-live ')).toEqual(['>=', '<=', '>', '<', '=', 'is', 'is not']);
    expect(labels('Approver = ')).toEqual(['currentUser()']);
    expect(labels('assignee = ')).toEqual(['currentUser()']);
  });
});

describe('jqlContext', () => {
  it('finds field, operator, value, keyword', () => {
    expect(ctx('')).toEqual({ kind: 'field', field: null, prefix: '', from: 0, to: 0, empty: false, afterNot: false });
    expect([ctx('sta').kind, ctx('sta').prefix]).toEqual(['field', 'sta']);
    expect([ctx('status ').kind, ctx('status ').field]).toEqual(['operator', 'status']);
    expect(ctx('status =').kind).toBe('operator');
    expect(ctx('status = ').kind).toBe('value');
    expect([ctx('status = Op').kind, ctx('status = Op').prefix, ctx('status = Op').from]).toEqual(['value', 'Op', 9]);
    expect([ctx('status = "In A').prefix, ctx('status = "In A').from]).toEqual(['In A', 9]);
    expect(ctx('status = Open ').kind).toBe('keyword');
    expect(ctx('status = Open AND ').kind).toBe('field');
    expect(ctx('status = Open and (pri').prefix).toBe('pri');
    expect(ctx('NOT sta').kind).toBe('field');
  });

  it('handles lists, IS, functions, ORDER BY', () => {
    expect(ctx('status in ').kind).toBeNull();
    expect(ctx('status in (').kind).toBe('value');
    expect(ctx('status in (Open, ').kind).toBe('value');
    expect(ctx('status in (Open) ').kind).toBe('keyword');
    expect(ctx('status not ').afterNot).toBe(true);
    expect(ctx('resolution is not ').empty).toBe(true);
    expect(ctx('resolution is not EMPTY ').kind).toBe('keyword');
    expect(ctx('created >= startOfDay(-1d) and ').kind).toBe('field');
    expect(ctx('status = Open order by ').kind).toBe('orderField');
    expect(ctx('order by created ').kind).toBe('orderDir');
    expect(ctx('order by created desc, ').kind).toBe('orderField');
    expect(ctx('order by created desc ').kind).toBeNull();
  });

  it('only counts text before the cursor; odd input gives nothing', () => {
    const c = jqlContext('status = Open AND priority = Major', 11);
    expect([c.kind, c.prefix, c.from, c.to]).toEqual(['value', 'Op', 9, 11]);
    expect(ctx('status was ').kind).toBeNull();
    expect(ctx('status was Open and ').kind).toBe('field');
    expect(ctx('= ').kind).toBeNull();
    expect(ctx('status = Open =').kind).toBeNull();
  });
});

describe('suggestionsFor and applySuggestion', () => {
  it('follows the context', () => {
    expect(labels('urg')).toEqual(['Urgency']);
    expect(labels('statusCategory')).toEqual(['statusCategory', 'statusCategoryChangedDate']);
    expect(labels('statusCategoryChangedDate')).toEqual([]);
    expect(labels('status ')).toEqual(['=', '!=', 'in', 'not in', 'is', 'is not']);
    expect(labels('summary ')).toEqual(['~', '!~', 'is', 'is not']);
    expect(labels('status not ')).toEqual(['in']);
    expect(labels('status = in')).toEqual(['In Analysis', 'In Progress']);
    expect(labels('type = ')).toEqual(['IR', 'PR']);
    expect(labels('status = pro')).toEqual(['In Progress']);
    expect(labels('resolution is not ')).toEqual(['EMPTY']);
    expect(labels('status = Open o')).toEqual(['OR', 'ORDER BY']);
    expect(labels('order by created ')).toEqual(['ASC', 'DESC']);
    expect(labels('order by ')).not.toContain('text');
    expect(labels('').length).toBeLessThanOrEqual(12);
  });

  it('writes valid JQL and replaces the word being typed', () => {
    expect(jqlWord('Planned Release')).toBe('"Planned Release"');
    expect(jqlWord('In Progress', true)).toBe('"In Progress"');
    expect(jqlWord('19.09', true)).toBe('"19.09"');
    expect(jqlWord('startOfDay()', true)).toBe('startOfDay()');
    expect(jqlWord('Order', true)).toBe('"Order"');
    const pick = (text: string, label: string, cursor?: number) => {
      const c = jqlContext(text, cursor);
      const s = suggestionsFor(c, data).find((x) => x.label === label)!;
      return applySuggestion(text, c, s.insert);
    };
    expect(pick('sta', 'status')).toEqual({ text: 'status ', cursor: 7 });
    expect(pick('status ', 'in')).toEqual({ text: 'status in (', cursor: 11 });
    expect(pick('status = "In A', 'In Analysis')).toEqual({ text: 'status = "In Analysis" ', cursor: 23 });
    expect(pick('status = Op AND priority = Major', 'Open', 11)).toEqual({ text: 'status = Open AND priority = Major', cursor: 13 });
  });
});
