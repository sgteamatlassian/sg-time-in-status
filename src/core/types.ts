/** Epoch milliseconds. */
export type Millis = number;

/** One changed field inside a changelog entry (normalised from Jira's changelog item). */
export interface FieldChange {
  fieldId: string;
  from: string | null;
  fromString: string | null;
  to: string | null;
  toString: string | null;
}

/** One changelog entry: everything changed at one moment. */
export interface ChangeHistory {
  created: Millis;
  items: FieldChange[];
}

/** A continuous stretch of time during which a field had one value. */
export interface Segment {
  /** Field value id (status id, assignee account id) or null (e.g. unassigned). */
  value: string | null;
  label: string;
  start: Millis;
  end: Millis;
  /** True for the last segment, which runs until "now". */
  current: boolean;
}

export interface IdName {
  id: string;
  name: string;
}

/** Everything the calculation needs to know about one issue. */
export interface IssueInput {
  id: string;
  key: string;
  summary: string;
  issueType: string;
  created: Millis;
  currentStatus: IdName;
  currentAssignee: IdName | null;
  histories: ChangeHistory[];
}

export type StatusCategoryKey = 'new' | 'indeterminate' | 'done' | string;

export interface StatusInfo {
  id: string;
  name: string;
  category: StatusCategoryKey;
}

/** Working calendar. Durations are only counted inside its working hours. */
export interface WorkCalendar {
  id: string;
  name: string;
  /** IANA time zone, e.g. "Europe/Berlin". */
  timezone: string;
  /** Working weekdays, 0 = Sunday ... 6 = Saturday. */
  workingDays: number[];
  /** "HH:mm", local time in `timezone`. */
  dayStart: string;
  /** "HH:mm", must be after dayStart (overnight shifts are not supported). */
  dayEnd: string;
  /**
   * Optional hours for single weekdays ("0" = Sunday ... "6" = Saturday), overriding
   * dayStart/dayEnd on that day, e.g. Friday 09:00-13:00. Only used for working days.
   */
  dayHours?: Partial<Record<string, DayHours>>;
  /** Non-working dates, "YYYY-MM-DD". */
  holidays: string[];
}

export interface DayHours {
  start: string;
  end: string;
}

/** A named set of statuses whose time is added up (e.g. "Active work"). */
export interface StatusGroup {
  id: string;
  name: string;
  statusIds: string[];
}

export interface Settings {
  calendars: WorkCalendar[];
  /** Calendar used by default; null = calendar time (24/7). */
  defaultCalendarId: string | null;
  statusGroups: StatusGroup[];
  /** Statuses that start the cycle-time clock; null = all "In progress" category statuses. */
  cycleStartStatusIds: string[] | null;
  /** Statuses that count as finished; null = all "Done" category statuses. */
  doneStatusIds: string[] | null;
}

/** Aggregated time for one value (one status, one assignee, one group). */
export interface Bucket {
  id: string;
  label: string;
  ms: Millis;
  visits: number;
  /** True if the issue is currently in this status / with this assignee / in this group. */
  current: boolean;
}

export interface IssueMetrics {
  id: string;
  key: string;
  summary: string;
  issueType: string;
  currentStatus: string;
  done: boolean;
  byStatus: Bucket[];
  byAssignee: Bucket[];
  byGroup: Bucket[];
  /** Created until done (or until now if not done). */
  leadMs: Millis;
  /** First cycle-start status until done (or now); null if the issue never started. */
  cycleMs: Millis | null;
  /** Set when the report has a time window: whether the issue has any time inside it. */
  inWindow?: boolean;
  /** Report cell text per selected field id (current values; Assets as names). */
  fields?: Record<string, string>;
}

export const UNASSIGNED_ID = '__unassigned__';
export const UNASSIGNED_LABEL = 'Unassigned';
