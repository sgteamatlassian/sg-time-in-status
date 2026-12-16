import { useEffect, useRef, useState } from 'react';
import { jqlPieces } from '../../../src/core/jql-highlight';
import { applySuggestion, jqlContext, SuggestData, Suggestion, suggestionsFor } from '../../../src/core/jql-suggest';
import { call } from './api';

/** Suggestion data, loaded once per page when the field is first used. */
let dataPromise: Promise<SuggestData | null> | null = null;
function loadSuggestData(): Promise<SuggestData | null> {
  dataPromise ??= call<SuggestData>('jqlSuggestions').then((r) => (r.error ? ((dataPromise = null), null) : r));
  return dataPromise;
}

/**
 * The JQL field, as in the portal's Reporting: coloured query, suggestions under it (fields, operators, values,
 * AND/OR, ORDER BY), like Jira's own search. Up/Down choose, Enter or Tab take a suggestion, Escape closes the
 * list; Enter without a chosen suggestion runs the report. Without suggestion data it is a plain text field.
 */
export function JqlInput(props: { value: string; onChange: (v: string) => void; onEnter: () => void; placeholder?: string }) {
  const { value, onChange, onEnter } = props;
  const ref = useRef<HTMLTextAreaElement>(null);
  // The field grows by whole rows when the query is longer than one line.
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`; // + the two 1px borders
  };
  useEffect(fit, [value]);
  useEffect(() => {
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const [data, setData] = useState<SuggestData | null>(null);
  const [cursor, setCursor] = useState(0);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const place = useRef<number | null>(null); // cursor position to restore after a suggestion was taken

  useEffect(() => {
    if (place.current === null || !ref.current) return;
    ref.current.setSelectionRange(place.current, place.current);
    place.current = null;
  });

  const context = open && data ? jqlContext(value, cursor) : null;
  const list: Suggestion[] = context ? suggestionsFor(context, data) : [];
  const sync = (el: HTMLTextAreaElement) => setCursor(el.selectionStart ?? el.value.length);

  const take = (s: Suggestion) => {
    if (!context) return;
    const next = applySuggestion(value, context, s.insert);
    place.current = next.cursor;
    setCursor(next.cursor);
    setActive(-1);
    onChange(next.text);
    ref.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (list.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a + step + list.length + (a < 0 && step < 0 ? 1 : 0)) % list.length);
    } else if (list.length && active >= 0 && (e.key === 'Enter' || e.key === 'Tab')) {
      e.preventDefault();
      take(list[active]);
    } else if (list.length && e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'Enter') {
      e.preventDefault(); // Enter runs the report; it never adds a line
      setOpen(false);
      onEnter();
    }
  };

  return (
    <span className="jql-input">
      {/* The field's own text is transparent; this copy behind it carries the colours. */}
      <span className="jql-paint" aria-hidden="true">
        {jqlPieces(value).map((p, i) => (
          <span key={i} className={`q-${p.kind}`}>
            {p.text}
          </span>
        ))}
      </span>
      <textarea
        ref={ref}
        rows={1}
        aria-label="JQL"
        value={value}
        placeholder={props.placeholder}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={list.length > 0}
        aria-autocomplete="list"
        onFocus={(e) => {
          loadSuggestData().then(setData);
          sync(e.target);
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          // A query is one line of text; pasted line breaks become spaces. The field only wraps for display.
          onChange(e.target.value.replace(/[\r\n]+/g, ' '));
          sync(e.target);
          setOpen(true);
          setActive(-1);
        }}
        onKeyUp={(e) => ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) && sync(e.currentTarget)}
        onClick={(e) => {
          sync(e.currentTarget);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />
      {list.length > 0 ? (
        <ul className="jql-suggestions" role="listbox">
          {list.map((s, i) => (
            <li
              key={s.label}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              // mousedown, not click: the field must not lose focus first
              onMouseDown={(e) => {
                e.preventDefault();
                take(s);
              }}
            >
              {s.label}
            </li>
          ))}
        </ul>
      ) : null}
    </span>
  );
}

/** The last query run, kept in this browser so it is there when the report is opened again. */
export const lastJqlStore = {
  get(): string {
    try {
      const v = localStorage.getItem('tis-report-jql');
      return typeof v === 'string' ? v.slice(0, 10_000) : '';
    } catch {
      return '';
    }
  },
  set(jql: string) {
    try {
      localStorage.setItem('tis-report-jql', jql.slice(0, 10_000));
    } catch {
      // storage may be blocked; the field still works
    }
  },
};
