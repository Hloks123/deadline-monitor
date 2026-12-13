# Phase 6 Local Acceptance

**Assessment date:** 2026-12-13
**Target:** Isolated Development Supabase project `hcphsbandxcldjpyxxod`
**Decision:** **CONDITIONALLY ACCEPTED for local Development validation.**

## 1. Acceptance basis

This report covers the existing codebase and Phase 5 evidence. It does not
reopen resolved historical findings and does not authorize Production,
Preview, deployment, remote migration, or scheduler activation.

## 2. Completed evidence

- Phase 5 accepted Development functionality remains documented in
  `docs/phase5-final-acceptance.md`.
- Phase 5 Work Tracker Member flows, including tracker/action creation and
  action title editing, retain server-side ownership and Workspace checks.
- The document-link picker now excludes documents that do not have a ready
  uploaded version, preventing unavailable documents from being submitted.
- Authentication, account security, Workspace membership, Manager/Member
  permission, reports, audit history, recurring tasks, reminders and private
  document contracts are covered by the existing automated suites.
- The reminder scheduler remains disabled and has not been activated.
- No remote database writes, migrations, feature flag changes, business-record
  changes, deployments, commits or pushes were made.

## 3. Consolidated validation

| Check | Result |
|---|---|
| `npx tsc --noEmit` | PASS after the build completed and generated route types |
| `npm run lint` | PASS with no errors; one unused import in the Development reminder checker was removed |
| `npm run test:unit` | PASS, 535/535 |
| `npm run test:phase5-work` | PASS, 22/22 |
| `npm run test:global-phase5` | PASS, 16/16 |
| `npm run test:scheduler` | PASS, 18/18 |
| `npm run build` | PASS; Next.js generated the application successfully |

The initial concurrent TypeScript check encountered a transient generated
`.next/types/routes.js` condition while the build was writing route types.
It passed on a clean rerun after the build completed.

## 4. Work Tracker document selector

The known "The request could not be completed." selector error had a genuine
code-level presentation defect: documents without a ready `workspace_document_versions`
record could be returned by the picker and presented as selectable. The
backend already requires a ready version before linking a document, but the
UI did not consistently enforce that requirement.

Resolved:

- The picker API now omits documents with no latest ready version.
- The Work Tracker UI only accepts picker documents with a usable
  `version_id`.
- A focused Phase 5 Work regression test verifies the ready-version rule.
- Existing Workspace, authentication and ownership checks are unchanged.

The Work Tracker's pending migration remains a separate activation prerequisite.
The document selector fix does not apply or substitute for that migration.

## 5. Automation safety

The recurring-occurrence, task-reminder and personal-reminder processors use
bearer-protected server endpoints and database idempotency constraints. Existing
tests verify unauthorized request rejection, single RPC invocation, generic
error responses and duplicate-safe recurring occurrences.

Read-only review found retry, quiet-hour, and duplicate-prevention logic in
the task-reminder migrations. Personal-reminder processing joins
`organisation_memberships` but does not explicitly filter `m.active = true`;
the automatic task-reminder processor also needs active-membership verification
before live delivery. These are release-gate database/authorization findings,
not local scheduler defects to bypass.

No live scheduled job or processor was triggered.

## 5.1 Step 6.2 scheduler acceptance

Mock-only scheduler contracts now cover:

- Task reminder, personal reminder and recurring-occurrence processing.
- Missing bearer secret rejection for task, personal and recurring cron routes.
- Server-side processor/RPC selection.
- Generic database failure responses without SQL detail disclosure.
- A 60-second local execution interval.
- 30-second request timeout protection.
- Overlapping-run prevention.
- SIGINT/SIGTERM shutdown and timer clearing.
- Stopping after an endpoint failure.
- Separate reminder and recurring cron secret variables.
- Recurring occurrence processor idempotency through its existing
  `ON CONFLICT`/generation-run contracts.

The local scheduler remains disabled. `DM_ENABLE_REMINDER_SCHEDULER` is
checked and requires an explicit `YES`, and the scheduler process refuses
non-local hosts. The recurring endpoint is included without changing any
feature flag or invoking live cron processing.

Live deadline calculations, mailbox delivery, retry scheduling and
cross-Workspace recipient behavior remain unverified by browser or database
execution. Existing SQL migrations contain retry, quiet-hours,
deduplication and generation-run logic, but this mock-only acceptance does
not claim live delivery.

## 6. Security findings

Automated evidence supports the existing covered authorization contracts:

- Workspace-scoped reads and mutations require authenticated membership.
- Member edits remain restricted to owned trackers and created actions.
- Manager-only tracker status, assignment and review controls remain protected.
- Work Tracker action and document queries are Workspace-scoped.
- Private document and download paths retain authenticated Workspace checks.
- Cross-Workspace account, document and report cases are covered by automated
  suites where available.

Not live-verified:

- Full authenticated Manager/Member browser acceptance.
- Cross-Workspace behavior with actual Development records.
- Live notification delivery and recipient privacy.
- Actual PDF, Excel and ZIP visual/file inspection.
- Production and Preview configuration and isolation.

## 7. Outstanding limitations

- The three previously identified pending migrations remain unapplied and
  unapproved.
- Authenticated browser acceptance and live export inspection remain blocked
  or incomplete.
- Team Performance live attendance/target workflows remain unverified.
- Reminder active-membership SQL requires an approved migration review before
  live delivery acceptance.
- The existing protected Development backup is a historical snapshot and not a
  current migration rollback point.
- Production readiness remains unapproved.

## 8. Development acceptance decision

**Phase 6 local acceptance:** ACCEPTED WITH LIMITATIONS.

The implementation and automated local acceptance pass. The result is suitable
for continued isolated Development validation, but it is not Production
authorization.

## 9. Next release gate

1. Obtain approval and isolated validation for the three pending migrations.
2. Apply only the approved migrations through the normal Development process.
3. Complete authenticated Manager/Member browser workflows and document
  selector acceptance against synthetic records.
4. Complete live notification, export, and backup/restore evidence.
5. Re-run the consolidated validation after those migration or environment
   changes.
6. Obtain a separate authorized Production/Preview readiness review.
