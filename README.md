# Time in Status (Forge app for Jira Cloud)

Reports how long work items spend in each status, with each assignee and in status groups, plus lead and cycle time. Durations can be counted in calendar time (24/7) or in working time from a configurable calendar (working days, hours, time zone, holidays).

## What's in the app

| Where | Module | What it shows |
|---|---|---|
| Issue view | `jira:issuePanel` | Time per status, per assignee and per status group, lead/cycle time, status timeline; calendar picker |
| Apps menu → *Time in status report* | `jira:globalPage` (Custom UI) | JQL report with chosen field columns: issues × statuses / assignees / groups, or lead & cycle time; average and median; CSV and Excel export; saved and shared presets |
| Jira settings → Apps → *Time in status settings* | `jira:adminPage` | Working calendars (incl. own hours per weekday), default calendar, status groups, cycle-start and done statuses |

## Report page

The report page is a Custom UI app (React, built with esbuild from `static/report/src` into `static/report/build`). The issue panel and admin page are UI Kit.

- **JQL:** any query the user can run. Issues load 50 at a time with a progress bar; up to 5,000 issues. The field works like the one in the portal app (jsm-portal-jql-search):
  - The query is coloured: fields, operators, values, keywords and functions.
  - Suggestions appear while typing: field names (system and custom), operators that fit the field, values, AND / OR / ORDER BY, and ORDER BY fields with ASC / DESC. Up/Down choose, Enter or Tab take one, Escape closes the list.
  - Values are suggested for project (keys), status, issue type, priority and resolution (read as the current user, so only what they can see), date shortcuts (`-7d`, `startOfMonth()`, …), `currentUser()` for people fields and functions such as `openSprints()`. Components, versions, labels and Assets values have no list.
  - Custom fields that share a name with another field are offered as e.g. "Product (cf[10674])" and written as `cf[10674]`, so the query is not ambiguous.
  - Enter (without a chosen suggestion) runs the report; so does the magnifier button in the field. Pasted line breaks become spaces.
  - The last query run is kept in the browser and filled in when the page opens again (a chosen preset replaces it).
- **Fields:** any system or custom field as a column (max. 30), with the issue's *current* value. Multi-value fields go in one cell, separated by `; `. Fields that share a name show their id, e.g. "Product (customfield_10674)".
- **Assets fields:** shown by object name, never the id. Names are looked up as the current user and, for objects the user can't see, with the app's rights; they are cached for 10 minutes. If a name can't be read, the cell says "(asset name not available)".
- **Priorities:** only issues with the chosen priorities (none chosen = all). The choice is added to the JQL as `(your JQL) AND priority in (…)`, with ORDER BY kept at the end.
- **Statuses:** *All*, *Include* (only the chosen statuses, in the chosen order) or *Exclude*. With All/Exclude, columns are ordered To Do → In Progress → Done, then by name. Column headers use the status's current name (the changelog keeps old names after a rename).
- **Count time as:** calendar time (24/7), one of the calendars from the settings (*Calendars*), your own or shared calendars (*My calendars*, *Shared with me*), or custom hours. *Hours…* opens a popup with working days, start and end time per weekday, holidays and the hours' time zone. *Apply* uses them for this report only; they can also be saved as an own calendar (see [Own calendars](#own-calendars)).
- **Time zone:** overrides the calendar's zone, both for working hours and for date fields. Empty means each calendar's own zone. Typing filters the list of zones (spaces match underscores, so "new y" finds America/New_York); pick with the mouse or with the arrow keys and Enter, × clears the field. Any zone can also be typed in. The time zone field in the *Hours…* popup works the same way.
- **Time window:** which time counts. *All time* (default), *Last 7 / 30 / 90 days*, *This month*, *Last month*, *This year* or a *Custom range* (first and last day).
  - The window runs from 00:00 of the first day to 24:00 of the last day, in the report's time zone; "last 30 days" includes today.
  - Each status visit is cut to the window, so only the part inside it counts (e.g. "In Progress" from 25 Nov to 10 Dec counts 10 days in a window from 1 Dec). Time per assignee and status groups are cut the same way.
  - Lead and cycle time are not cut: they run from start to finish.
  - *Hide issues with no time in the window* drops issues that didn't exist yet in the window (every issue is in some status from its creation, so this matters for windows in the past).
  - The JQL still decides which issues are loaded; the window only decides which time counts.
- **Durations:** HH:MM:SS (hours can exceed 24); repeat visits to a status are summed. Optional *Total* column (sum of the shown status columns). Click a header to sort.
- **Export:**
  - *CSV:* UTF-8 with BOM (opens correctly in Excel). Columns: Key, Link (ticket URL), fields, durations. Cells starting with `=`, `+`, `-`, `@`, tab or carriage return get a leading apostrophe, so spreadsheets never run them as formulas.
  - *Excel (.xlsx):* the key links to the ticket, durations are real time values (`[h]:mm:ss`, so they can be summed), frozen header row and filters, plus a *Report info* sheet with the JQL, report type, statuses, calendar, time zone, time window and priorities.

### Own calendars

Anyone can define calendars in the *Hours…* popup, without admin rights. They are shared the same way as presets.

- **Save as new calendar…:** saves the popup's hours, holidays and time zone under a name. New calendars are private.
- **Save to "name":** stores the popup's hours in the selected calendar (owner and editors).
- **Share, rename, delete…:** the same Share menu as for presets: *Who can view* and *Who can edit* (Only me, Everyone, Specific people). Only the owner changes sharing or deletes.
- Deleting the selected calendar keeps its hours on the page as custom hours, so the report doesn't change.
- A preset on an own calendar refers to it, so later changes to the calendar apply. It also keeps a copy of the hours: people who can't see the calendar get those hours as custom hours.
- The report's *Time zone* field still overrides the calendar's zone.
- Calendars are stored in Forge KVS as `ucal:<uuid>`, with the same permission checks as presets. Limits: 100 calendars per owner. The admin calendars in the settings are separate and unchanged.

### Presets

A preset saves everything set on the report page: JQL, fields, report type, priorities, status selection, calendar or own hours, time zone, time window (relative windows such as "Last 30 days" stay relative) and the Total column. Presets saved before the time window and priority filter existed open with all time and all priorities.

- **Preset** dropdown: *My presets* and *Shared with me* (with the owner's name, and "view only" where it applies). Choosing one loads its settings; fields, statuses or calendars that no longer exist are dropped.
- **Save:** stores the current settings in the selected preset (only when you may edit it and something changed; "Unsaved changes" is shown).
- **Save as…:** a new preset, private at first.
- **Share ▾:** rename, set who can view and who can edit, or delete.
  - *Who can view* and *Who can edit* are each **Only me**, **Everyone** or **Specific people** (search by name or email).
  - People who can edit can also view. Editors can change the settings and the name.
  - Only the owner changes sharing or deletes the preset. Viewers can run it and use *Save as* to keep their own copy.
- If someone else saved the preset since you loaded it, Save is refused instead of overwriting their change.
- Presets are stored in Forge KVS as `preset:<uuid>`. All permission checks run in the resolver, and only the report page module can call the preset functions. Limits: 100 presets per owner, 100 people per access list.

## How it calculates

- **Source:** Jira's changelog (`POST /rest/api/3/changelog/bulkfetch`, status and assignee fields), read as the current user, so permissions are respected.
- **Timeline:** each status change splits the issue's life into segments; the status before the first change is that change's "from" value. Zero-length bounces are dropped.
- **Time window:** with a window set, segments are first cut to it; status, assignee and group times then sum only those parts. Lead and cycle time use the uncut segments.
- **Working time:** each segment is clipped to the calendar's working windows, computed in the calendar's time zone (DST-aware). A calendar has default working hours and can override them per weekday (e.g. Friday 08:00–13:00). With a calendar, "1d" means one working day (the average over its working days).
- **Lead time:** created → when the issue entered its final run of *done* statuses (or now, if open).
- **Cycle time:** first entry into a *cycle-start* status → same end point. Empty if the issue never started.
- **Defaults:** cycle-start = statuses in Jira's "In Progress" category, done = "Done" category. Both can be overridden in settings.
- **Report statistics** ignore empty cells (e.g. an issue never in "Review" doesn't pull the Review average down).

All calculation logic is in `src/core/` (pure TypeScript, no Forge imports) and covered by tests in `test/`.

## Registration and installation

The app was registered on **2 December 2026** in the developer space **SG Atlassian Team JIRA Dev** (app ID `28aa0b48-f33a-4ca4-8795-17a17961a1ec`) and is installed in **development**:

| Environment | Site | Environment ID | Installation ID |
| --- | --- | --- | --- |
| development | [scientificgames-ils-sandbox](https://scientificgames-ils-sandbox.atlassian.net/jira/apps/28aa0b48-f33a-4ca4-8795-17a17961a1ec/19062afd-26e8-4267-be1a-14138c351a24) | `19062afd-26e8-4267-be1a-14138c351a24` | `3650c6a0-3e6b-47ce-8902-6c9023c6f43e` |

Settings (admin page): [Jira settings → Apps → Time in status settings](https://scientificgames-ils-sandbox.atlassian.net/jira/settings/apps/28aa0b48-f33a-4ca4-8795-17a17961a1ec/19062afd-26e8-4267-be1a-14138c351a24).

**Do not register the app again.** To ship changes:

```sh
npm install
npm test && npm run typecheck
npm run deploy        # builds the report page (build:ui), then forge deploy -e development
```

Always deploy with `npm run deploy` (or run `npm run build:ui` first): `forge deploy` alone uploads whatever is in `static/report/build`, which is not in git.

If the scopes change, the deploy needs `--approve MAJOR_VERSION_RULE` and the installation must be upgraded: `forge install --upgrade --site scientificgames-ils-sandbox.atlassian.net --product jira -e development`.

**Scopes:** `read:jira-work` (issues, changelogs, fields, statuses), `read:jira-user` (user names and the share menu's people search), `storage:app` (settings and presets), `read:cmdb-object:jira` and `read:servicedesk-request` (Assets workspace and object names).

Logs: `forge logs -e development`. Live dev loop: `forge tunnel`.

**App icon:** `static/icons/time-in-status.svg` (status bars and a clock on SG blue, in the style of the Announcer apps). The manifest uses it for the report page (shown in Jira's Apps sidebar) and the issue panel. The icon on the app's tile in the [developer console](https://developer.atlassian.com/console/myapps/) is not taken from the manifest; it is uploaded there in the app's details.

## Scripts

- `npm test`: unit tests (calculation, fields, report table, CSV/Excel export, presets, JQL colours and suggestions)
- `npm run typecheck`: TypeScript check of backend and both UIs
- `npm run build:ui`: builds the report page into `static/report/build`
- `npm run deploy`: `build:ui`, then deploy to development
- `npm run lint`: `forge lint`

## Limits and notes

- The report loads issues 50 at a time (one resolver call per page, well under Forge's 25 s limit) and stops at 5,000 issues.
- The issue panel's timeline shows elapsed calendar time per segment; the tables use the selected calendar.
- Overnight shifts (working day ending after midnight) aren't supported.
- Settings are stored in Forge KVS (`settings:v1`). Only the admin page module can save them.
- There is no direct link to a preset yet; it is chosen from the dropdown.

## Layout

```
manifest.yml
scripts/        build-ui.mjs (esbuild for the report page)
src/core/       pure logic: timeline, calendar, metrics, settings, report table, formatting,
                fields (field values as text, Assets), presets (model, sharing rules, validation),
                user-calendars (own calendars, shared like presets),
                jql-highlight and jql-suggest (the JQL field's colours and suggestions),
                jql-filter (priority filter), time-window (window dates and cutting)
src/backend/    resolvers (index.ts), Jira REST calls (jira.ts), preset and own-calendar storage, user search (presets.ts),
                JQL suggestion data (suggest.ts)
src/frontend/   UI Kit screens: issue-panel.tsx, admin.tsx, shared.tsx
static/report/  Custom UI report page: public/ (index.html, styles.css), src/ (index.tsx, JqlInput,
                HoursPopup, hours, MultiPicker, Presets, ZonePicker, xlsx, api); build/ is generated and gitignored
static/icons/   app icon (time-in-status.svg)
test/           Jest tests
```
