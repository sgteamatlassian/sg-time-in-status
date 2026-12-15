import { useEffect, useMemo, useRef, useState } from 'react';

export interface PickerOption {
  value: string;
  label: string;
  tag?: string;
}

/** Searchable multi-select. Selection order is kept (it becomes the column order). */
export function MultiPicker(props: {
  label: string;
  options: PickerOption[];
  selected: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? props.options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q)) : props.options;
    return list.slice(0, 300);
  }, [query, props.options]);

  const toggle = (value: string) =>
    props.onChange(props.selected.includes(value) ? props.selected.filter((v) => v !== value) : [...props.selected, value]);

  return (
    <div className="field" ref={ref}>
      {props.label}
      <button
        type="button"
        className="picker-button"
        onClick={() => {
          if (!open) setQuery(''); // start each search fresh
          setOpen(!open);
        }}
        aria-expanded={open}
      >
        <span>{props.selected.length ? `${props.selected.length} selected` : (props.placeholder ?? 'Choose…')}</span>
        <span aria-hidden>▾</span>
      </button>
      {open ? (
        <div className="picker-pop" role="dialog" aria-label={props.label}>
          <input type="search" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          <div className="picker-list">
            {filtered.map((o) => (
              <label key={o.value}>
                <input type="checkbox" checked={props.selected.includes(o.value)} onChange={() => toggle(o.value)} />
                <span>{o.label}</span>
                {o.tag ? <span className="tag">{o.tag}</span> : null}
              </label>
            ))}
            {filtered.length === 0 ? <div className="hint">No matches</div> : null}
          </div>
          <div className="picker-actions">
            <button type="button" className="subtle" onClick={() => props.onChange([])}>
              Clear
            </button>
            <button type="button" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The selected values as removable chips, in selection order. */
export function Chips(props: { label: string; options: PickerOption[]; selected: string[]; onChange: (values: string[]) => void }) {
  if (!props.selected.length) return null;
  const byValue = new Map(props.options.map((o) => [o.value, o]));
  return (
    <div className="chips">
      <span className="chip-label">{props.label}</span>
      {props.selected.map((v) => (
        <span className="chip" key={v}>
          {byValue.get(v)?.label ?? v}
          <button type="button" aria-label={`Remove ${byValue.get(v)?.label ?? v}`} onClick={() => props.onChange(props.selected.filter((x) => x !== v))}>
            ×
          </button>
        </span>
      ))}
    </div>
  );
}
