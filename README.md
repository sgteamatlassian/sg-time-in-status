# Time in Status (Forge app for Jira Cloud)

Reports how long work items spend in each status, with each assignee and in status groups, plus lead and cycle time. Durations can be counted in calendar time (24/7) or in working time from a configurable calendar (working days, hours, time zone, holidays).

## What's in the app

| Where | Module | What it shows |
|---|---|---|
| Issue view | `jira:issuePanel` | Time per status, per assignee and per status group, lead/cycle time, status timeline; calendar picker |
| Apps menu → *Time in status report* | `jira:globalPage` | JQL report: issues × statuses / assignees / groups, or lead & cycle time; average and median; CSV export |
| Jira settings → Apps → *Time in status settings* | `jira:adminPage` | Working calendars, default calendar, status groups, cycle-start and done statuses |

## How it calculates

- **Source:** Jira's changelog (`POST /rest/api/3/changelog/bulkfetch`, status and assignee fields), read as the current user, so permissions are respected.
- **Timeline:** each status change splits the issue's life into segments; the status before the first change is that change's "from" value. Zero-length bounces are dropped.
- **Working time:** each segment is clipped to the calendar's working windows, computed in the calendar's time zone (DST-aware). With a calendar, "1d" means one working day (e.g. 8h).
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
forge deploy -e development
```

If the scopes change, also run `forge install --upgrade --site scientificgames-ils-sandbox.atlassian.net --product jira -e development`.

Logs: `forge logs -e development`. Live dev loop: `forge tunnel`.

## Scripts

- `npm test`: unit tests for the calculation code
- `npm run typecheck`: TypeScript check of backend and UI
- `npm run lint`: `forge lint` (needs a registered app id)

## Limits and notes

- The report loads issues 50 at a time (one resolver call per page, well under Forge's 25 s limit) and stops at 5,000 issues.
- CSV export appears as copyable text: UI Kit can't trigger file downloads.
- The issue panel's timeline shows elapsed calendar time per segment; the tables use the selected calendar.
- Overnight shifts (working day ending after midnight) aren't supported.
- Settings are stored in Forge KVS (`settings:v1`). Only the admin page module can save them.

## Layout

```
manifest.yml
src/core/       calculation logic (timeline, calendar, metrics, settings, report table, formatting)
src/backend/    resolver functions and Jira REST calls
src/frontend/   UI Kit screens: issue-panel.tsx, report.tsx, admin.tsx, shared.tsx
test/           Jest tests
```
