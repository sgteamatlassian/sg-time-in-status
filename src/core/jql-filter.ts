// Adds the report page's extra filters (currently: priorities) to the user's JQL.

/** Index of the ORDER BY clause outside quoted strings, or -1. */
export function orderByIndex(jql: string): number {
  let quote: string | null = null;
  for (let i = 0; i < jql.length; i++) {
    const c = jql[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if ((c === 'o' || c === 'O') && /^order\s+by\b/i.test(jql.slice(i)) && (i === 0 || /[\s)]/.test(jql[i - 1]))) return i;
  }
  return -1;
}

/** `(jql) AND priority in (ids) ORDER BY …`; the JQL is unchanged without priorities. */
export function withPriorities(jql: string, priorityIds: string[]): string {
  const ids = priorityIds.filter((id) => /^\d+$/.test(id));
  if (!ids.length) return jql;
  const cut = orderByIndex(jql);
  const where = (cut < 0 ? jql : jql.slice(0, cut)).trim();
  const order = cut < 0 ? '' : ` ${jql.slice(cut).trim()}`;
  const filter = `priority in (${ids.join(', ')})`;
  return `${where ? `(${where}) AND ` : ''}${filter}${order}`;
}
