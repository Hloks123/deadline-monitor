# Global Team Performance

## Current Development readiness

Migration `20261212140000_employee_performance.sql` remains pending. Both the
Workspace Objectives GET and POST endpoints now perform a read-only preflight
against all ten required relations and return
`503 TEAM_PERFORMANCE_SCHEMA_UNAVAILABLE` until the migration is approved,
applied and verified. This prevents target, assignment and attendance writes
against an incomplete schema. Manager-only responsibility assignments and
member/employee selections are also checked against active memberships in
the selected Workspace.

The Global report continues to expose readiness rather than implying that
missing targets or attendance are zero. Attendance correction request/review
write controls are not implemented in the retained Workspace Objectives
workflow. No authenticated Manager/Member browser verification or live
cross-Workspace test was available; the pending schema was not applied and no
business data was changed. The local Docker/Supabase probe did not return, so
local migration execution remains blocked.

## Status

The Global Team Performance reporting experience is implemented locally at
**Global > Team Performance**. Code-level scope, filtering, de-duplication,
navigation, export wiring, date calculations and report contracts have focused
automated coverage.

**CODE COMPLETE:** Dashboard, Team Members, Work Records, Targets, Attendance
and Reports tabs; searchable Workspace/member tables; per-Workspace roles;
multi-Workspace and reporting-period filters; PDF, Excel and Word report
generation through `exportClientReport`.

Dashboard target summaries now report active targets, completed targets and
targets awaiting review from their stored statuses. These are descriptive
counts only; they do not produce rankings or subjective performance scores.

The navigation tabs now appear immediately below the page heading and remain
sticky; filters are grouped in a collapsed panel, and general source-readiness
notices are limited to Work Records so they do not precede the tabs.

**TESTS PASSED:** 11 focused Team Performance tests, TypeScript and ESLint pass.
The full 521-test unit suite, 14-test Phase 5 work suite and production build
are recorded in the Phase 5 acceptance report.

**LIVE VERIFIED: BLOCKED.** An authenticated Development Manager/Member
browser session was not available for this continuation. No live records,
database settings or permissions were changed, and generated report files
were not visually inspected. The available browser session returned HTTP 401
for `/api/client/team-performance`; that unauthenticated response does not
reproduce or identify the original authenticated screenshot failure.

## Scope and data

The report endpoint is `/api/client/team-performance`. Its server-side scope
is derived from each active Workspace membership, not a single user-wide
role:

- In Workspaces where the signed-in user is a Manager, the report may include
  active Workspace members and their assigned work.
- In Workspaces where the same user is only a Member, the report remains
  restricted to that user's records.
- Members without a Manager membership see only their own authorised records.
- Requested Workspace IDs are validated against the caller's memberships
  before service-role queries.

Available records include Workspace tasks and completion history, Work Tracker
actions, recurring-task occurrences, checklist run items and task checklist
steps. Linked Work Tracker actions are merged into their linked task when both
records are in scope, preventing duplicate task rows and counts. Existing
individual, team and department targets, target progress/review metadata,
attendance and attendance-correction review statuses are included when their
tables are available. When the task activity table is not installed, task
records still load and the page explicitly reports that historical completion
and status transitions are unavailable.

The report includes the Workspace role for each responsible Member, task
priority, assignment/start/target/completion dates, status, progress and
non-sensitive evidence references. Private attachment contents, storage paths
and direct file URLs are not exposed. Timestamp dates use
`Africa/Johannesburg`; date-only database fields are preserved.

Required query failures return a sanitized diagnostic source and database
code (for example, `assigned tasks/42501`) and log only those same fields.
Credentials, raw database messages and record contents are not returned.
This identifies the failing source on a subsequent authenticated request; it
does not establish the root cause without that request.

## Interface and reports

The page uses `WorkspacesNavigationShell`, matching the existing Global
navigation. Its six tabs are:

- **Dashboard:** compact summary cards, completion trend, status distribution,
  Workspace workload, active/completed/pending-review target counts,
  target/attendance counts and nearest open due dates.
- **Team Members:** searchable, sortable and paginated Workspace-membership
  rows with role-specific work counts and individual report actions.
- **Work Records:** searchable, sortable, paginated and column-selectable
  records, with source links and status/progress indicators.
- **Targets:** progress and review records; links to the retained Workspace
  Objectives workflow when the selected Workspace is one the caller manages.
- **Attendance:** authorised dates/categories and available correction-review
  status; private notes are excluded.
- **Reports:** full-team or individual Member PDF, Excel and Word exports,
  with category and applied-scope summaries.

Filters include a searchable multi-Workspace selector, Member, Workspace role,
department, team and all-history/week/month/quarter/year/custom date periods.
Full-team exports from a Member account are labelled and scoped to the
Member's own data. Reports do not create subjective rankings, work-ethic
scores or automatic performance judgments.

## Database activation and remaining limitations

Migration `supabase/migrations/20261212140000_employee_performance.sql`
remains prepared and unapplied. No remote migration was executed for this
work. The API reports source readiness and continues returning available
authorised task/work data when optional sources are absent.

Targets, attendance, departments, target-progress history and attendance
correction review remain schema-dependent. The retained Workspace Objectives
page provides existing target setup/progress workflows, but this change does
not add attendance-correction write/review controls. Those flows require
separate implementation and approval/testing. Live Manager/Member permissions,
cross-Workspace isolation, populated Development data, browser interaction and
actual PDF/Excel/Word downloads remain unverified.
