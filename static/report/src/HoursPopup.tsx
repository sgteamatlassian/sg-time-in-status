import { useEffect, useRef, useState } from 'react';
import { WorkCalendar } from '../../../src/core/types';

/** Working days and hours set in the popup, sent with the report (timezone comes from the report). */
export type CustomHours = Pick<WorkCalendar, 'workingDays' | 'dayStart' | 'dayEnd' | 'dayHours' | 'holidays'>;

interface DayRow {
  day: number;
  on: boolean;
  start: string;
  end: string;
}

const DAYS: [number, string][] = [
  [1, 'Monday'],
  [2, 'Tuesday'],
  [3, 'Wednesday'],
  [4, 'Thursday'],
  [5, 'Friday'],
  [6, 'Saturday'],
  [0, 'Sunday'],
];

export const STANDARD_HOURS: CustomHours = { workingDays: [1, 2, 3, 4, 5], dayStart: '09:00', dayEnd: '17:00', holidays: [] };

function toRows(h: CustomHours): DayRow[] {
  return DAYS.map(([day]) => {
    const own = h.dayHours?.[String(day)];
    return { day, on: h.workingDays.includes(day), start: own?.start ?? h.dayStart, end: own?.end ?? h.dayEnd };
  });
}

/** Rows -> calendar hours: the most common hours become the default, other days get their own. */
export function rowsToHours(rows: DayRow[], holidays: string[]): CustomHours {
  const on = rows.filter((r) => r.on);
  const counts = new Map<string, number>();
  for (const r of on) counts.set(`${r.start}-${r.end}`, (counts.get(`${r.start}-${r.end}`) ?? 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '09:00-17:00';
  const [dayStart, dayEnd] = common.split('-');
  const dayHours: Record<string, { start: string; end: string }> = {};
  for (const r of on) if (r.start !== dayStart || r.end !== dayEnd) dayHours[String(r.day)] = { start: r.start, end: r.end };
  return {
    workingDays: on.map((r) => r.day).sort((a, b) => a - b),
    dayStart,
    dayEnd,
    ...(Object.keys(dayHours).length ? { dayHours } : {}),
    holidays,
  };
}

const minutes = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

/**
 * Small popup next to "Count time as": a working-hours row per weekday plus holidays,
 * starting from the selected calendar. Applies only to this report.
 */
export function HoursPopup(props: {
  start: CustomHours;
  startName: string;
  timeZone: string;
  onApply: (hours: CustomHours) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<DayRow[]>(() => toRows(props.start));
  const [holidays, setHolidays] = useState(props.start.holidays.join('\n'));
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
      : null;

  const copyMonday = () => {
    const mon = rows.find((r) => r.day === 1)!;
    setRows((rs) => rs.map((r) => (r.on ? { ...r, start: mon.start, end: mon.end } : r)));
  };

  return (
    <div className="hours-pop" ref={ref} role="dialog" aria-label="Working hours">
      <div className="hours-head">
        <strong>Working hours</strong>
        <span className="hint">Starting from: {props.startName}</span>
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
      <div className="hint" style={{ marginTop: 4 }}>
        Hours are in the time zone {props.timeZone}. These hours apply to this report only.
      </div>
      {error ? <div className="msg error" style={{ margin: '8px 0 0' }}>{error}</div> : null}
      <div className="picker-actions">
        <button type="button" className="subtle" onClick={() => setRows(toRows(STANDARD_HOURS))}>
          Mon–Fri 09:00–17:00
        </button>
        <span style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="subtle" onClick={props.onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={Boolean(error)} onClick={() => props.onApply(rowsToHours(rows, holidayList))}>
            Apply
          </button>
        </span>
      </div>
    </div>
  );
}
