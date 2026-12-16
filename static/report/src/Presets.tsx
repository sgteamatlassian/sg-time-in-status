import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Access, Audience, describeAccess, PresetConfig, PresetSummary } from '../../../src/core/presets';
import { call } from './api';
import { canonical } from './canonical';

export interface UserInfo {
  accountId: string;
  displayName: string;
}

/** What the Share menu needs of a preset or a user calendar. */
export interface ShareItem {
  id: string;
  name: string;
  ownerId: string;
  mine: boolean;
  canEdit: boolean;
  view: Access;
  edit: Access;
  updatedAt: number;
}

/** Changes the Share menu saves: name for editors; view and edit only when the user is the owner. */
export interface SharePatch {
  name: string;
  view?: Access;
  edit?: Access;
  expectedUpdatedAt: number;
}

/** Closes a popup on an outside click (except on its own toggle button) or Escape. */
export function usePopupClose(ref: React.RefObject<HTMLElement>, toggleAttr: string, onClose: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const close = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (ref.current && !ref.current.contains(t) && !t.closest?.(`[${toggleAttr}]`)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [ref, toggleAttr, onClose, enabled]);
}

/** Search people by name or email and keep a list of them. */
function PeoplePicker(props: {
  label: string;
  selected: string[];
  names: Record<string, string>;
  onChange: (ids: string[], found: UserInfo[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserInfo[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let live = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      const res = await call<{ users: UserInfo[] }>('searchUsers', { query: q });
      if (!live) return;
      setSearching(false);
      setError(res.error ?? null);
      setResults(res.users ?? []);
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  const add = (u: UserInfo) => {
    if (!props.selected.includes(u.accountId)) props.onChange([...props.selected, u.accountId], [u]);
    setQuery('');
    setResults([]);
  };

  return (
    <div className="people">
      <div className="chips" aria-label={props.label}>
        {props.selected.map((id) => (
          <span className="chip" key={id}>
            {props.names[id] ?? 'Unknown user'}
            <button type="button" aria-label={`Remove ${props.names[id] ?? 'user'}`} onClick={() => props.onChange(props.selected.filter((x) => x !== id), [])}>
              ×
            </button>
          </span>
        ))}
      </div>
      <input type="search" placeholder="Add people: type a name or email" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={`${props.label}: add people`} />
      {query.trim().length >= 2 ? (
        <div className="people-results">
          {searching && results.length === 0 ? <div className="hint">Searching…</div> : null}
          {error ? <div className="hint">{error}</div> : null}
          {!searching && !error && results.length === 0 ? <div className="hint">No people found</div> : null}
          {results.map((u) => (
            <button type="button" key={u.accountId} className="subtle" onClick={() => add(u)} disabled={props.selected.includes(u.accountId)}>
              {u.displayName}
              {props.selected.includes(u.accountId) ? ' (added)' : ''}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function AccessChooser(props: {
  title: string;
  value: Access;
  names: Record<string, string>;
  onChange: (a: Access) => void;
  onNames: (found: UserInfo[]) => void;
}) {
  const options: [Audience, string][] = [
    ['private', 'Only me'],
    ['everyone', 'Everyone'],
    ['users', 'Specific people'],
  ];
  return (
    <fieldset className="access">
      <legend>{props.title}</legend>
      <div className="segmented" role="radiogroup" aria-label={props.title}>
        {options.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={props.value.audience === value}
            className={props.value.audience === value ? 'on' : ''}
            onClick={() => props.onChange({ audience: value, accountIds: value === 'users' ? props.value.accountIds : [] })}
          >
            {label}
          </button>
        ))}
      </div>
      {props.value.audience === 'users' ? (
        <PeoplePicker
          label={props.title}
          selected={props.value.accountIds}
          names={props.names}
          onChange={(ids, found) => {
            props.onNames(found);
            props.onChange({ audience: 'users', accountIds: ids });
          }}
        />
      ) : null}
    </fieldset>
  );
}

/** Status line for the owner, e.g. "Not shared", "View: Everyone · Edit: 2 people". */
export function sharingText(p: ShareItem): string {
  if (p.view.audience === 'private' && p.edit.audience === 'private') return 'Not shared';
  return `View: ${p.view.audience === 'private' ? describeAccess(p.edit) : describeAccess(p.view)} · Edit: ${p.edit.audience === 'private' ? 'only you' : describeAccess(p.edit)}`;
}

function accessText(a: Access, names: Record<string, string>): string {
  if (a.audience !== 'users') return describeAccess(a);
  return a.accountIds.map((id) => names[id] ?? 'Unknown user').join(', ');
}

/** The Share menu: rename, sharing (owner only), delete (owner only). */
export function ShareMenu(props: {
  item: ShareItem;
  /** "preset" or "calendar", used in the texts. */
  kind: string;
  /** Shown inside another popup (no own frame or outside-click handling). */
  embedded?: boolean;
  names: Record<string, string>;
  onNames: (found: UserInfo[]) => void;
  onClose: () => void;
  /** Saves; returns an error message or null. */
  save: (patch: SharePatch) => Promise<string | null>;
  /** Deletes; returns an error message or null. */
  remove: () => Promise<string | null>;
}) {
  const { item: preset, kind } = props;
  const ref = useRef<HTMLDivElement>(null);
  usePopupClose(ref, 'data-share-toggle', props.onClose, !props.embedded);
  const [name, setName] = useState(preset.name);
  const [view, setView] = useState<Access>(preset.view);
  const [edit, setEdit] = useState<Access>(preset.edit);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    const err = await props.save({ name, expectedUpdatedAt: preset.updatedAt, ...(preset.mine ? { view, edit } : {}) });
    setBusy(false);
    if (err) return setError(err);
    props.onClose();
  };

  const remove = async () => {
    setBusy(true);
    const err = await props.remove();
    setBusy(false);
    if (err) return setError(err);
  };

  let body: ReactNode;
  if (confirmDelete) {
    body = (
      <>
        <p>
          Delete the {kind} <strong>{preset.name}</strong>? Everyone it is shared with loses it too. This can't be undone.
        </p>
        <div className="pop-actions">
          <span />
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => setConfirmDelete(false)} disabled={busy}>
              Keep it
            </button>
            <button type="button" className="danger" onClick={remove} disabled={busy}>
              Delete {kind}
            </button>
          </span>
        </div>
      </>
    );
  } else {
    body = (
      <>
        {preset.canEdit ? (
          <label className="field">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </label>
        ) : null}
        {preset.mine ? (
          <>
            <AccessChooser title="Who can view" value={view} names={props.names} onChange={setView} onNames={props.onNames} />
            <AccessChooser title="Who can edit" value={edit} names={props.names} onChange={setEdit} onNames={props.onNames} />
            <div className="hint">People who can edit can also view. Only you can change sharing or delete this {kind}.</div>
          </>
        ) : (
          <dl className="access-info">
            <dt>Owner</dt>
            <dd>{props.names[preset.ownerId] ?? 'Unknown user'}</dd>
            <dt>Who can view</dt>
            <dd>{accessText(preset.view, props.names)}</dd>
            <dt>Who can edit</dt>
            <dd>{accessText(preset.edit, props.names)}</dd>
            <dd className="hint">Only the owner can change sharing.{preset.canEdit ? '' : ` Use "Save as" to keep your own copy.`}</dd>
          </dl>
        )}
        {error ? <div className="msg error">{error}</div> : null}
        <div className="pop-actions">
          {preset.mine ? (
            <button type="button" className="subtle danger-text" onClick={() => setConfirmDelete(true)} disabled={busy}>
              Delete…
            </button>
          ) : (
            <span />
          )}
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={props.onClose} disabled={busy}>
              {preset.canEdit ? 'Cancel' : 'Close'}
            </button>
            {preset.canEdit ? (
              <button type="button" className="primary" onClick={save} disabled={busy || !name.trim()}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            ) : null}
          </span>
        </div>
      </>
    );
  }

  return (
    <div className={props.embedded ? 'share-embedded' : 'menu-pop share-pop'} ref={ref} role="dialog" aria-label={`Share ${preset.name}`}>
      <div className="pop-title">{preset.name}</div>
      {body}
    </div>
  );
}

/** "Save as" popup: a name for a new private preset. */
function SaveAsMenu(props: { initial: string; onClose: () => void; onSave: (name: string) => Promise<string | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  usePopupClose(ref, 'data-saveas-toggle', props.onClose);
  const [name, setName] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    const err = await props.onSave(name);
    setBusy(false);
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <div className="menu-pop" ref={ref} role="dialog" aria-label="Save as new preset">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field">
          Preset name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
        </label>
        <div className="hint">New presets are private. Share them with the Share menu.</div>
        {error ? <div className="msg error">{error}</div> : null}
        <div className="pop-actions">
          <span />
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={props.onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy || !name.trim()}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </span>
        </div>
      </form>
    </div>
  );
}

/**
 * Preset picker with Save, Save as and a Share menu. `config` is the report page's current settings;
 * `onApply` loads a preset's settings into the page.
 */
export function PresetBar(props: { config: PresetConfig; onApply: (c: PresetConfig) => void; ready: boolean }) {
  const [presets, setPresets] = useState<PresetSummary[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [selectedId, setSelectedId] = useState('');
  /** Settings as applied from the preset (after dropping deleted fields etc.), for "unsaved changes". */
  const [baseline, setBaseline] = useState<string | null>(null);
  const [menu, setMenu] = useState<'share' | 'saveas' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const applied = useRef<string | null>(null);

  const load = async () => {
    const res = await call<{ presets: PresetSummary[]; users: Record<string, string> }>('listPresets');
    if (res.error) return setError(res.error);
    setPresets(res.presets);
    setNames((n) => ({ ...n, ...res.users }));
  };
  useEffect(() => {
    load();
  }, []);

  const selected = presets.find((p) => p.id === selectedId) ?? null;
  const current = canonical(props.config);
  // After a preset is applied, the page normalises it (e.g. drops deleted fields); take that as the baseline.
  useEffect(() => {
    if (applied.current !== null && applied.current === selectedId) {
      setBaseline(current);
      applied.current = null;
    }
  }, [current, selectedId]);
  const dirty = Boolean(selected && baseline !== null && baseline !== current);

  const mine = useMemo(() => presets.filter((p) => p.mine), [presets]);
  const shared = useMemo(() => presets.filter((p) => !p.mine), [presets]);
  const addNames = (found: UserInfo[]) => found.length && setNames((n) => ({ ...n, ...Object.fromEntries(found.map((u) => [u.accountId, u.displayName])) }));

  const choose = (id: string) => {
    setError(null);
    setNotice(null);
    setMenu(null);
    setSelectedId(id);
    const p = presets.find((x) => x.id === id);
    if (!p) return setBaseline(null);
    applied.current = id;
    setBaseline(null);
    props.onApply(p.config);
  };

  const upsert = (p: PresetSummary) =>
    setPresets((list) => {
      const rest = list.filter((x) => x.id !== p.id);
      return [...rest, p].sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name));
    });

  const save = async () => {
    if (!selected) return;
    setSaving(true);
    setError(null);
    const res = await call<{ preset: PresetSummary }>('savePreset', {
      id: selected.id,
      config: props.config,
      expectedUpdatedAt: selected.updatedAt,
    });
    setSaving(false);
    if (res.error) return setError(res.error);
    upsert(res.preset);
    setBaseline(current);
    setNotice(`Saved "${res.preset.name}".`);
  };

  const saveAs = async (name: string): Promise<string | null> => {
    const res = await call<{ preset: PresetSummary }>('savePreset', { name, config: props.config });
    if (res.error) return res.error;
    upsert(res.preset);
    setSelectedId(res.preset.id);
    setBaseline(current);
    setError(null);
    setNotice(`Saved "${res.preset.name}". It is private until you share it.`);
    return null;
  };

  const ownerName = (p: PresetSummary) => names[p.ownerId] ?? 'someone';

  return (
    <div className="preset-area">
      <div className="toolbar preset-bar">
        <label className="field">
          Preset
          <select value={selectedId} onChange={(e) => choose(e.target.value)} disabled={!props.ready} aria-label="Preset">
            <option value="">No preset</option>
            {mine.length ? (
              <optgroup label="My presets">
                {mine.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {shared.length ? (
              <optgroup label="Shared with me">
                {shared.map((p) => (
                  <option key={p.id} value={p.id}>
                    {`${p.name} (${ownerName(p)}${p.canEdit ? '' : ', view only'})`}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>
        <button
          type="button"
          onClick={save}
          disabled={!selected || !selected.canEdit || !dirty || saving}
          title={selected && !selected.canEdit ? 'You can only view this preset' : 'Save the current settings to this preset'}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        <div className="menu-anchor">
          <button type="button" data-saveas-toggle onClick={() => setMenu(menu === 'saveas' ? null : 'saveas')} aria-expanded={menu === 'saveas'} disabled={!props.ready}>
            Save as…
          </button>
          {menu === 'saveas' ? (
            <SaveAsMenu initial={selected ? `${selected.name} (copy)` : ''} onClose={() => setMenu(null)} onSave={saveAs} />
          ) : null}
        </div>
        <div className="menu-anchor">
          <button
            type="button"
            data-share-toggle
            onClick={() => setMenu(menu === 'share' ? null : 'share')}
            aria-expanded={menu === 'share'}
            disabled={!selected}
            title={selected ? 'Rename, share or delete this preset' : 'Choose or save a preset first'}
          >
            Share ▾
          </button>
          {menu === 'share' && selected ? (
            <ShareMenu
              key={selected.id + selected.updatedAt}
              item={selected}
              kind="preset"
              names={names}
              onNames={addNames}
              onClose={() => setMenu(null)}
              save={async (patch) => {
                const res = await call<{ preset: PresetSummary }>('savePreset', { id: selected.id, ...patch });
                if (res.error) return res.error;
                upsert(res.preset);
                setNotice(`Saved "${res.preset.name}".`);
                return null;
              }}
              remove={async () => {
                const res = await call<{ ok: true }>('deletePreset', { id: selected.id });
                if (res.error) return res.error;
                setPresets((list) => list.filter((x) => x.id !== selected.id));
                setSelectedId('');
                setBaseline(null);
                setMenu(null);
                setNotice('Preset deleted.');
                return null;
              }}
            />
          ) : null}
        </div>
        {selected ? (
          <span className="preset-status">
            {dirty ? 'Unsaved changes · ' : ''}
            {selected.mine ? sharingText(selected) : `By ${ownerName(selected)}`}
            {!selected.canEdit ? ' · view only' : ''}
          </span>
        ) : null}
      </div>
      {error ? <div className="msg error">{error}</div> : null}
      {notice && !error ? <div className="msg info">{notice}</div> : null}
    </div>
  );
}
