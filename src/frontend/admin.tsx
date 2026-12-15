import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  CheckboxGroup,
  Heading,
  Inline,
  Label,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  TextArea,
  Textfield,
} from '@forge/react';
import { Settings, StatusGroup, StatusInfo, WorkCalendar } from '../core/types';
import { call, CALENDAR_TIME, Option } from './shared';

type DraftCalendar = Omit<WorkCalendar, 'holidays'> & { holidaysText: string };

const WEEKDAYS: Option[] = [
  { label: 'Mon', value: '1' },
  { label: 'Tue', value: '2' },
  { label: 'Wed', value: '3' },
  { label: 'Thu', value: '4' },
  { label: 'Fri', value: '5' },
  { label: 'Sat', value: '6' },
  { label: 'Sun', value: '0' },
];

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const toDraft = (c: WorkCalendar): DraftCalendar => {
  const { holidays, ...rest } = c;
  return { ...rest, holidaysText: holidays.join('\n') };
};

const fromDraft = (c: DraftCalendar): WorkCalendar => {
  const { holidaysText, dayHours, ...rest } = c;
  // Keep own hours only for working days where both times are filled in.
  const own = Object.fromEntries(
    Object.entries(dayHours ?? {}).filter(
      ([day, h]) => h && h.start.trim() && h.end.trim() && rest.workingDays.includes(Number(day)),
    ),
  );
  return {
    ...rest,
    ...(Object.keys(own).length ? { dayHours: own as WorkCalendar['dayHours'] } : {}),
    holidays: holidaysText.split(/[\s,;]+/).filter(Boolean),
  };
};

const DAY_LABEL: Record<string, string> = { '0': 'Sun', '1': 'Mon', '2': 'Tue', '3': 'Wed', '4': 'Thu', '5': 'Fri', '6': 'Sat' };

const boxStyle = {
  padding: 'space.200',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'radius.medium',
} as const;

const App = () => {
  const [statuses, setStatuses] = useState<StatusInfo[]>([]);
  const [calendars, setCalendars] = useState<DraftCalendar[]>([]);
  const [defaultCalendarId, setDefaultCalendarId] = useState<string>('');
  const [groups, setGroups] = useState<StatusGroup[]>([]);
  const [cycleStart, setCycleStart] = useState<string[]>([]);
  const [done, setDone] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  const apply = (s: Settings) => {
    setCalendars(s.calendars.map(toDraft));
    setDefaultCalendarId(s.defaultCalendarId ?? '');
    setGroups(s.statusGroups);
    setCycleStart(s.cycleStartStatusIds ?? []);
    setDone(s.doneStatusIds ?? []);
  };

  useEffect(() => {
    call<{ settings: Settings; statuses: StatusInfo[] }>('getSettings')
      .then((r) => {
        setStatuses(r.statuses);
        apply(r.settings);
        setLoaded(true);
      })
      .catch((e: unknown) => setErrors([String(e)]));
  }, []);

  const statusOptions: Option[] = statuses.map((s) => ({ label: `${s.name} (${s.category})`, value: s.id }));
  const pick = (ids: string[]) => statusOptions.filter((o) => ids.includes(o.value));
  const ids = (opts: readonly Option[] | null) => (opts ?? []).map((o) => o.value);

  const updateCalendar = (id: string, patch: Partial<DraftCalendar>) => {
    setSaved(false);
    setCalendars((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };
  const updateGroup = (id: string, patch: Partial<StatusGroup>) => {
    setSaved(false);
    setGroups((list) => list.map((g) => (g.id === id ? { ...g, ...patch } : g)));
  };

  const save = async () => {
    setSaving(true);
    setErrors([]);
    setSaved(false);
    const settings: Settings = {
      calendars: calendars.map(fromDraft),
      defaultCalendarId: defaultCalendarId || null,
      statusGroups: groups,
      cycleStartStatusIds: cycleStart.length ? cycleStart : null,
      doneStatusIds: done.length ? done : null,
    };
    try {
      const r = await call<{ ok: boolean; errors?: string[]; settings?: Settings }>('saveSettings', { settings });
      if (r.ok && r.settings) {
        apply(r.settings);
        setSaved(true);
      } else setErrors(r.errors ?? ['Unknown error']);
    } catch (e) {
      setErrors([String(e)]);
    } finally {
      setSaving(false);
    }
  };

  if (!loaded) {
    return errors.length ? (
      <SectionMessage appearance="error" title="Could not load settings">
        <Text>{errors.join('\n')}</Text>
      </SectionMessage>
    ) : (
      <Spinner label="Loading settings" />
    );
  }

  const defaultOptions = [CALENDAR_TIME, ...calendars.map((c) => ({ label: c.name || '(unnamed)', value: c.id }))];

  return (
    <Stack space="space.300">
      <Heading size="large">Time in status settings</Heading>

      <Stack space="space.100">
        <Heading size="medium">Default calendar</Heading>
        <Text>Used by the issue panel and as the report's starting choice. Users can switch calendars at any time.</Text>
        <Box xcss={{ maxWidth: '400px' }}>
          <Select
            inputId="default-calendar"
            options={defaultOptions}
            value={defaultOptions.find((o) => o.value === defaultCalendarId) ?? CALENDAR_TIME}
            onChange={(o: Option | null) => {
              setSaved(false);
              setDefaultCalendarId(o?.value ?? '');
            }}
          />
        </Box>
      </Stack>

      <Stack space="space.150">
        <Heading size="medium">Working calendars</Heading>
        {calendars.map((c) => (
          <Box key={c.id} xcss={boxStyle}>
            <Stack space="space.100">
              <Inline space="space.200" shouldWrap>
                <Stack space="space.050">
                  <Label labelFor={`name-${c.id}`}>Name</Label>
                  <Textfield id={`name-${c.id}`} value={c.name} onChange={(e) => updateCalendar(c.id, { name: e.target.value })} />
                </Stack>
                <Stack space="space.050">
                  <Label labelFor={`tz-${c.id}`}>Time zone (IANA, e.g. Europe/Berlin)</Label>
                  <Textfield id={`tz-${c.id}`} value={c.timezone} onChange={(e) => updateCalendar(c.id, { timezone: e.target.value })} />
                </Stack>
                <Stack space="space.050">
                  <Label labelFor={`start-${c.id}`}>Day starts (HH:mm)</Label>
                  <Textfield id={`start-${c.id}`} width={100} value={c.dayStart} onChange={(e) => updateCalendar(c.id, { dayStart: e.target.value })} />
                </Stack>
                <Stack space="space.050">
                  <Label labelFor={`end-${c.id}`}>Day ends (HH:mm)</Label>
                  <Textfield id={`end-${c.id}`} width={100} value={c.dayEnd} onChange={(e) => updateCalendar(c.id, { dayEnd: e.target.value })} />
                </Stack>
              </Inline>
              <Label labelFor={`days-${c.id}`}>Working days</Label>
              <CheckboxGroup
                name={`days-${c.id}`}
                options={WEEKDAYS}
                value={c.workingDays.map(String)}
                onChange={(values: string[]) => updateCalendar(c.id, { workingDays: values.map(Number) })}
              />
              <Label labelFor={`own-${c.id}`}>Own hours per day (optional; empty = the default hours above)</Label>
              <Inline space="space.150" shouldWrap>
                {WEEKDAYS.filter((d) => c.workingDays.includes(Number(d.value))).map((d) => {
                  const own = c.dayHours?.[d.value];
                  const setOwn = (patch: { start?: string; end?: string }) =>
                    updateCalendar(c.id, {
                      dayHours: { ...c.dayHours, [d.value]: { start: own?.start ?? '', end: own?.end ?? '', ...patch } },
                    });
                  return (
                    <Stack key={d.value} space="space.050">
                      <Text>{DAY_LABEL[d.value]}</Text>
                      <Textfield
                        id={d.value === WEEKDAYS[0].value ? `own-${c.id}` : `own-${c.id}-${d.value}`}
                        width={80}
                        placeholder={c.dayStart}
                        value={own?.start ?? ''}
                        onChange={(e) => setOwn({ start: e.target.value })}
                      />
                      <Textfield width={80} placeholder={c.dayEnd} value={own?.end ?? ''} onChange={(e) => setOwn({ end: e.target.value })} />
                    </Stack>
                  );
                })}
              </Inline>
              <Label labelFor={`hol-${c.id}`}>Holidays (one YYYY-MM-DD date per line)</Label>
              <TextArea
                id={`hol-${c.id}`}
                value={c.holidaysText}
                isMonospaced
                resize="vertical"
                onChange={(e) => updateCalendar(c.id, { holidaysText: e.target.value })}
              />
              <Inline>
                <Button
                  appearance="subtle"
                  onClick={() => {
                    setSaved(false);
                    setCalendars((list) => list.filter((x) => x.id !== c.id));
                    if (defaultCalendarId === c.id) setDefaultCalendarId('');
                  }}
                >
                  Delete calendar
                </Button>
              </Inline>
            </Stack>
          </Box>
        ))}
        <Inline>
          <Button
            onClick={() => {
              setSaved(false);
              setCalendars((list) => [
                ...list,
                { id: newId('cal'), name: 'New calendar', timezone: 'UTC', workingDays: [1, 2, 3, 4, 5], dayStart: '09:00', dayEnd: '17:00', holidaysText: '' },
              ]);
            }}
          >
            Add calendar
          </Button>
        </Inline>
      </Stack>

      <Stack space="space.150">
        <Heading size="medium">Status groups</Heading>
        <Text>Time in a group is the total time spent in any of its statuses, e.g. "Active work" = In Progress + Review.</Text>
        {groups.map((g) => (
          <Box key={g.id} xcss={boxStyle}>
            <Stack space="space.100">
              <Label labelFor={`gname-${g.id}`}>Group name</Label>
              <Textfield id={`gname-${g.id}`} value={g.name} onChange={(e) => updateGroup(g.id, { name: e.target.value })} />
              <Label labelFor={`gstatus-${g.id}`}>Statuses</Label>
              <Select
                inputId={`gstatus-${g.id}`}
                isMulti
                options={statusOptions}
                value={pick(g.statusIds)}
                onChange={(o: Option[] | null) => updateGroup(g.id, { statusIds: ids(o) })}
              />
              <Inline>
                <Button
                  appearance="subtle"
                  onClick={() => {
                    setSaved(false);
                    setGroups((list) => list.filter((x) => x.id !== g.id));
                  }}
                >
                  Delete group
                </Button>
              </Inline>
            </Stack>
          </Box>
        ))}
        <Inline>
          <Button
            onClick={() => {
              setSaved(false);
              setGroups((list) => [...list, { id: newId('grp'), name: 'New group', statusIds: [] }]);
            }}
          >
            Add status group
          </Button>
        </Inline>
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">Lead and cycle time</Heading>
        <Text>
          Lead time runs from creation until the issue reaches a done status. Cycle time starts when the issue first enters a
          cycle-start status. Leave a field empty to use Jira's status categories.
        </Text>
        <Label labelFor="cycle-start">Cycle-start statuses (default: all "In Progress" category statuses)</Label>
        <Select
          inputId="cycle-start"
          isMulti
          options={statusOptions}
          value={pick(cycleStart)}
          onChange={(o: Option[] | null) => {
            setSaved(false);
            setCycleStart(ids(o));
          }}
        />
        <Label labelFor="done">Done statuses (default: all "Done" category statuses)</Label>
        <Select
          inputId="done"
          isMulti
          options={statusOptions}
          value={pick(done)}
          onChange={(o: Option[] | null) => {
            setSaved(false);
            setDone(ids(o));
          }}
        />
      </Stack>

      {errors.length ? (
        <SectionMessage appearance="error" title="Settings not saved">
          {errors.map((e, i) => (
            <Text key={i}>{e}</Text>
          ))}
        </SectionMessage>
      ) : null}
      {saved ? (
        <SectionMessage appearance="success">
          <Text>Settings saved.</Text>
        </SectionMessage>
      ) : null}

      <Inline>
        <Button appearance="primary" onClick={save} isDisabled={saving}>
          {saving ? 'Saving…' : 'Save settings'}
        </Button>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
