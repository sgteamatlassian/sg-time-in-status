import { useEffect, useRef, useState } from 'react';
import { CalendarSummary } from '../../../src/core/user-calendars';
import { call } from './api';
import { CustomHours, DAYS, DayRow, minutes, rowsToHours, STANDARD_HOURS, toRows } from './hours';
import { ShareMenu, sharingText, UserInfo } from './Presets';

export type { CustomHours } from './hours';
export { STANDARD_HOURS } from './hours';

type Mode = 'edit' | 'saveas' | 'share';

/**
 * Small popup next to "Count time as": a working-hours row per weekday, holidays and a time zone,
 * starting from the selected calendar. Apply uses the hours for this report only; they can also be
 * saved as an own calendar (new, or over the selected one) and shared like presets.
 */
export function HoursPopup(props: {
  start: CustomHours;
  startName: string;
  /** Zone the start hours are in. */
  startZone: string;
  /** Set when the report's own Time zone field overrides calendar zones. */
  reportZone: string;
  /** The selected own calendar, if one is selected. */
  calendar: CalendarSummary | null;
  names: Record<string, string>;
  onNames: (found: UserInfo[]) => void;
  onApply: (hours: CustomHours, zone: string) => void;
  /** A calendar was created or changed; the page selects it. */
  onSaved: (c: CalendarSummary) => void;
  onDeleted: (c: CalendarSummary) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<DayRow[]>(() => toRows(props.start));
  const [holidays, setHolidays] = useState(props.start.holidays.join('\n'));
  const [zone, setZone] = useState(props.startZone);
  const [mode, setMode] = useState<Mode>('edit');
  const [newName, setNewName] = useState(props.calendar ? `${props.calendar.name} (copy)` : '');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // The "Hours…" button toggles the popup itself.
      if (ref.current && !ref.current.contains(target) && !target.closest?.('[data-hours-toggle]')) props.onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [props]);

  const set = (day: number, patch: Partial<DayRow>) => setRows((rs) => rs.map((r) => (r.day === day ? { ...r, ...patch } : r)));
  const holidayList = holidays.split(/[\s,;]+/).filter(Boolean);
  const badHoliday = holidayList.find((h) => !/^\d{4}-\d{2}-\d{2}$/.test(h) || Number.isNaN(Date.parse(h)));
  const badRow = rows.find((r) => r.on && !(minutes(r.end) > minutes(r.start)));
  const error = badRow
    ? `${DAYS.find(([d]) => d === badRow.day)?.[1]}: the working day must end after it starts`
    : badHoliday
      ? `"${badHoliday}" is not a date (YYYY-MM-DD)`
      : !zone.trim()
        ? 'Enter a time zone'
        : null;

  const copyMonday = () => {
    const mon = rows.find((r) => r.day === 1)!;
    setRows((rs) => rs.map((r) => (r.on ? { ...r, start: mon.start, end: mon.end } : r)));
  };

  const body = () => ({ ...rowsToHours(rows, holidayList), timezone: zone.trim() });

  /** Saves over the selected calendar (id) or as a new one (name). */
  const saveCalendar = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setSaveError(null);
    const res = await call<{ calendar: CalendarSummary }>('saveUserCalendar', { ...payload, calendar: body() });
    setBusy(false);
    if (res.error) return setSaveError(res.error);
    props.onSaved(res.calendar);
  };

  const cal = props.calendar;

  if (mode === 'share' && cal) {
    return (
      <div className="hours-pop" ref={ref} role="dialog" aria-label="Share calendar">
        <ShareMenu
          key={cal.id + cal.updatedAt}
          item={cal}
          kind="calendar"
          embedded
          names={props.names}
          onNames={props.onNames}
          onClose={() => setMode('edit')}
          save={async (patch) => {
            const res = await call<{ calendar: CalendarSummary }>('saveUserCalendar', { id: cal.id, ...patch });
            if (res.error) return res.error;
            props.onSaved(res.calendar);
            return null;
          }}
          remove={async () => {
            const res = await call<{ ok: true }>('deleteUserCalendar', { id: cal.id });
            if (res.error) return res.error;
            props.onDeleted(cal);
            return null;
          }}
        />
      </div>
    );
  }

  return (
    <div className="hours-pop" ref={ref} role="dialog" aria-label="Working hours">
      <div className="hours-head">
        <strong>Working hours</strong>
        <span className="hint">
          {cal ? `Calendar: ${cal.name} · ${cal.mine ? sharingText(cal) : `by ${props.names[cal.ownerId] ?? 'someone'}${cal.canEdit ? '' : ', view only'}`}` : `Starting from: ${props.startName}`}
        </span>
      </div>
      <table className="hours-table">
        <tbody>
          {rows.map((r) => (
            <tr key={r.day} className={r.on ? '' : 'off'}>
              <td>
                <label>
                  <input type="checkbox" checked={r.on} onChange={(e) => set(r.day, { on: e.target.checked })} />
                  {DAYS.find(([d]) => d === r.day)?.[1]}
                </label>
              </td>
              <td>
                <input type="time" value={r.start} disabled={!r.on} onChange={(e) => set(r.day, { start: e.target.value })} aria-label="Start" />
              </td>
              <td className="dash">–</td>
              <td>
                <input type="time" value={r.end} disabled={!r.on} onChange={(e) => set(r.day, { end: e.target.value })} aria-label="End" />
              </td>
              <td className="hint">{r.on && minutes(r.end) > minutes(r.start) ? `${((minutes(r.end) - minutes(r.start)) / 60).toFixed(2).replace(/\.?0+$/, '')}h` : r.on ? '' : 'off'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="subtle small" onClick={copyMonday}>
        Use Monday's hours for all working days
      </button>
      <label className="field" style={{ marginTop: 8 }}>
        Holidays <span className="hint">one YYYY-MM-DD date per line</span>
        <textarea rows={3} value={holidays} onChange={(e) => setHolidays(e.target.value)} spellCheck={false} />
      </label>
      <label className="field" style={{ marginTop: 8 }}>
        Time zone of these hours
        <input list="tz-list" value={zone} onChange={(e) => setZone(e.target.value)} />
      </label>
      {props.reportZone ? (
        <div className="hint" style={{ marginTop: 4 }}>
          The report's Time zone ({props.reportZone}) is used while it is set.
        </div>
      ) : null}
      {error ? <div className="msg error" style={{ margin: '8px 0 0' }}>{error}</div> : null}
      {saveError ? <div className="msg error" style={{ margin: '8px 0 0' }}>{saveError}</div> : null}
      {mode === 'saveas' ? (
        <form
          className="calendar-save"
          onSubmit={(e) => {
            e.preventDefault();
            if (!error && newName.trim()) saveCalendar({ name: newName });
          }}
        >
          <label className="field">
            Calendar name
            <input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} autoFocus />
          </label>
          <div className="hint">New calendars are private. Share them with Share….</div>
          <div className="picker-actions">
            <span />
            <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="subtle" onClick={() => setMode('edit')} disabled={busy}>
                Back
              </button>
              <button type="submit" className="primary" disabled={busy || Boolean(error) || !newName.trim()}>
                {busy ? 'Saving…' : 'Save calendar'}
              </button>
            </span>
          </div>
        </form>
      ) : (
        <>
          <div className="calendar-actions">
            <span className="hint">My calendars:</span>
            <button type="button" className="subtle small" onClick={() => setMode('saveas')} disabled={busy}>
              Save as new calendar…
            </button>
            {cal?.canEdit ? (
              <button type="button" className="subtle small" onClick={() => saveCalendar({ id: cal.id, expectedUpdatedAt: cal.updatedAt })} disabled={busy || Boolean(error)}>
                {busy ? 'Saving…' : `Save to "${cal.name}"`}
              </button>
            ) : null}
            {cal ? (
              <button type="button" className="subtle small" onClick={() => setMode('share')} disabled={busy}>
                {cal.mine ? 'Share, rename, delete…' : cal.canEdit ? 'Rename, sharing…' : 'Sharing…'}
              </button>
            ) : null}
          </div>
          <div className="picker-actions">
            <button type="button" className="subtle" onClick={() => setRows(toRows(STANDARD_HOURS))}>
              Mon–Fri 09:00–17:00
            </button>
            <span style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="subtle" onClick={props.onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={Boolean(error)}
                onClick={() => props.onApply(rowsToHours(rows, holidayList), zone.trim())}
                title="Use these hours for this report only"
              >
                Apply
              </button>
            </span>
          </div>
        </>
      )}
    </div>
  );
}
