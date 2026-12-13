# Workspace Work Tracker

## Current Development readiness

The linked Development project still lacks the schema from
`20261215100000_work_tracker_template_and_document_links.sql`. The feature
flag was not changed. The API now returns a sanitized 503 with
`WORK_TRACKER_SCHEMA_UNAVAILABLE` for known missing-schema errors, and every
mutation route checks the required template metadata, action-document table,
and tracker-event table before it can return an authorized writable context.
Unknown failures remain generic server errors with a sanitized diagnostic.

If initial data loading fails, the page does not display empty counts or
tables. Manager status comes from the authenticated Workspace context, and
Manager create controls remain visible but disabled with readiness guidance;
Members do not receive Manager controls. Automated coverage passed, but no
authenticated browser or live API request was available. No database write,
flag change, migration, or deployment was performed. The pending migration
was only statically reviewed; local SQL execution is blocked because the
Docker/Supabase probe did not return.

The server-backed Work Tracker is isolated behind
`NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED`. It is enabled in the local
Development runtime after the relevant migration chain and RLS were verified.
No deployed environment or Production setting was changed. The UI keeps its
existing local prototype path while the server-backed feature is off.

When enabled, the page also inventories legacy browser-local work and offers
an explicit secure JSON archive download. It does not import, overwrite, or
delete local records. The current legacy Workspace and user identity mapping
is included in the archive; owner/contact mappings must be reconciled before
any future import. Turning the local feature flag off restores the prototype
view without removing browser data.

The API uses the authenticated Workspace membership and the existing
`organisation_work_trackers`, `organisation_work_tracker_actions`,
`organisation_work_tracker_assignments`, and
`organisation_work_tracker_activity` tables. `client_administrator` is the
Workspace Manager role. Only Managers create trackers/actions and assign
members; members can see an action once when assigned and update its shared
status. Assignments are stored separately and all active assignees are grouped
on the action row. Assignment changes currently add/update members; removing
assignments are synchronized on save. The additive
`20261209181000_work_tracker_atomic_creation_and_checklist_step_comments.sql`
migration grants the service role the narrow delete permission required for
assignment cleanup.

The enhanced template card creates a tracker and imports its 23 action rows
from `Deadline_Monitor_Enhanced_Work_Tracker_Template.xlsx`. Original
responsibility text and timing are preserved; names in the workbook are not
automatically treated as Workspace accounts. The Work Tracker report reads
the server-backed action register when the feature flag is on and uses the
existing branded Excel, Word, and PDF export pipeline.

Managers can edit action details, target dates, progress, links, notes, and
status. Members can change the status of actions assigned to them. The action
history view is scoped to the same visible action IDs as the register.

Template creation is performed by a service-role-only database function so
the tracker, 23 actions, and activity history are committed in one database
transaction. The UI remains on its existing prototype implementation unless
the server-backed feature flag is explicitly enabled after Development schema
verification.

## Current Work Tracker interface and link handling

The server-backed page is organised into Overview, My Trackers, Actions,
Templates, and Reports & Downloads tabs. Overview cards are scoped to the
selected tracker or the caller's authorised records. The Tracker Register
supports search, status filtering, sorting, pagination, counts, edit/archive
controls, and a full-tracker download. The Actions tab shows one selected
tracker at a time and groups its actions into collapsible Workstreams. Compact
filters can be applied or cleared, and optional table columns can be toggled.
Action selection supports selected and filtered exports; full exports use all
server-loaded pages rather than only the current table page.

Template creation is preview-first. The preview lists the 23 actions and
workstreams, workspace, proposed name, owner and dates. The database function
uses a request key for replay safety and serializes template creation for each
Workspace. It detects a prior template tracker before creating another;
creating a second copy requires explicit confirmation. Tracker edits, archive
and restore operations are recorded in tracker events.

Task, folder and document pickers display names and relevant metadata rather
than database IDs. Picker results are scoped server-side to the selected
Workspace; Member task results are limited to tasks they created or are
assigned. Private documents are opened through the authenticated document
download endpoint, not public storage URLs. Actions can retain one task, one
folder and multiple document-version links independently. Removed or
unavailable links are presented without exposing their IDs.

The additive migration
`20261215100000_work_tracker_template_and_document_links.sql` defines the
template idempotency fields, action-to-document-version links, and tracker
event history. It has **not** been applied in this continuation. The updated
API therefore requires this migration before the new interface can be enabled
in a Development database. Applying it requires the normal migration approval
and verification workflow; no remote migration or database permission change
was performed here. Existing tracker/action/payroll records were not edited.

Current automated verification: `npm run test:phase5-work` passed 15/15,
`npm run test:payroll-exports` passed 12/12, focused ESLint passed, and
`npx tsc --noEmit` passed. No authenticated browser session, live database
restore, or generated PDF/Word visual inspection was performed for this
continuation.
