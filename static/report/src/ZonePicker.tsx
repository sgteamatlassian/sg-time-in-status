import { useEffect, useMemo, useRef, useState } from 'react';

/** All IANA time zones the browser knows. */
export const TIME_ZONES: string[] = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    return [];
  }
})();

const MAX_SHOWN = 200;

/**
 * Time zone field with its own suggestion list drawn in the page (instead of a native datalist,
 * which some browsers and embedded views don't show). Free text is still allowed.
 */
export function ZonePicker(props: { label: string; value: string; onChange: (zone: string) => void; placeholder?: string; hint?: string }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const matches = useMemo(() => {
    const q = props.value.trim().toLowerCase().replace(/\s+/g, '_');
    // An exact zone shows the whole list, so another one can be picked without clearing first.
    const exact = TIME_ZONES.some((z) => z.toLowerCase() === q);
    return (q && !exact ? TIME_ZONES.filter((z) => z.toLowerCase().includes(q)) : TIME_ZONES).slice(0, MAX_SHOWN);
  }, [props.value]);

  useEffect(() => setActive(0), [props.value]);

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const pick = (zone: string) => {
    props.onChange(zone);
    setOpen(false);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(a + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter' && open && matches[active]) {
      e.preventDefault();
      pick(matches[active]);
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation(); // keep a surrounding popup open
      setOpen(false);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className="field zone-picker" ref={ref}>
      <span>
        {props.label} {props.hint ? <span className="hint">{props.hint}</span> : null}
      </span>
      <div className="zone-input">
        <input
          role="combobox"
          aria-label={props.label}
          aria-expanded={open}
          aria-autocomplete="list"
          value={props.value}
          placeholder={props.placeholder}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            props.onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKey}
        />
        {props.value ? (
          <button type="button" className="zone-clear" aria-label={`Clear ${props.label}`} onClick={() => pick('')}>
            ×
          </button>
        ) : null}
      </div>
      {open && TIME_ZONES.length ? (
        <ul className="zone-list" role="listbox" ref={listRef}>
          {matches.map((z, i) => (
            <li
              key={z}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : undefined}
              onMouseDown={(e) => {
                e.preventDefault(); // keep focus in the input
                pick(z);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {z.replace(/_/g, ' ')}
            </li>
          ))}
          {matches.length === 0 ? <li className="hint">No matching zone</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
