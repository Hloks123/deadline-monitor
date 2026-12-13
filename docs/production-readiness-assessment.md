# Production Readiness Assessment

**Assessment date:** 2026-12-12
**Target:** Isolated Development Supabase project `hcphsbandxcldjpyxxod`
**Decision:** **NO-GO for Production.** This is preparation only, not
authorization to deploy, migrate, or change Production.

## 1. Executive summary

Core automated checks pass, and the configured local Supabase URL and CLI link
match the specified Development project. Read-only inspection found 52
migrations in sync and three pending. The pending Work Tracker schema is
required by code currently enabled in the local Development runtime; catalog
checks confirm that required objects are absent. The Work Tracker API therefore
has a confirmed schema/API incompatibility. Team Performance targets and
attendance schema and notification preference/archive columns are also absent.

Authenticated Manager/Member acceptance was blocked because the available
browser session was signed out. Notification delivery, protected-page
performance, actual export inspection, account recovery settings, and
Production/Preview configuration were not verified. Do not release or start
Phase 6.

## Latest consolidated remediation status

The code-level blockers that could be addressed without changing a database
were corrected locally:

- Work Tracker known missing-table/column/function errors return a sanitized
  `503 WORK_TRACKER_SCHEMA_UNAVAILABLE`; Manager mutations preflight required
  schema before a writable context is returned. A load failure no longer
  presents empty counts as zero, and Manager controls are visibly disabled.
- Workspace Objectives GET and POST now preflight its ten migration relations.
  Target, team, department and attendance assignments verify active
  Workspace members, including Manager-only responsibility assignments.
- Global Notifications uses a dark navy header and accessible Global
  breadcrumb.
- The pending Work Tracker migration's function replacement is now enclosed
  in `BEGIN`/`COMMIT`.

Automated validation after these changes: unit 534/534, Phase 5 Work 20/20,
Global Phase 5 16/16, Team Performance contract tests 5/5, TypeScript, full
ESLint, and production build all passed. These checks do not replace SQL
execution or authenticated live acceptance.

The local Docker/Supabase status probe remained silent beyond its wait and
was stopped. Disposable database restore and SQL validation therefore remain
**BLOCKED**; the migration changes were not applied anywhere. The latest
Development history still has the three pending migrations listed above.
No new remote backup was created. The existing backup is a historical
snapshot, not a current migration recovery point.

Reminder endpoint code requires the configured bearer secret and local
feature gates, but no scheduler definition was found in the repository and
hosted scheduler configuration was not inspected. The reminder processors'
active-membership behavior needs a database-level correction before scheduled
delivery is accepted: the task reminder processor relies on membership
foreign keys but does not check `active`, and the personal reminder processor
joins memberships without filtering `active`. Any correction requires an
approved additive migration and verification. No schedule was activated.

## 2. Environment safety and scope

| Check | Result | Evidence |
|---|---|---|
| Current branch and worktree | PASS / preserved | Branch is `workspace-redesign`; numerous pre-existing modified and untracked files remain untouched except the targeted lint-warning cleanup and requested documentation. |
| Development Supabase ref | PASS | `supabase/.temp/project-ref` is `hcphsbandxcldjpyxxod`. |
| Configured Supabase URL | PASS | Host is `hcphsbandxcldjpyxxod.supabase.co`; its ref matches the requested Development project. No URL credentials or key values were printed. |
| CLI link target | PASS with note | CLI identified `deadline-monitor-dev-isolated` and the same ref. Its output also labels the project environment `production`; no different project ref was queried. Confirm this provider label before future environment-sensitive work; do not infer Vercel or application Production settings from it. |
| Remote operations | PASS / read-only only | Migration history and system catalog `SELECT` queries targeted the exact Development ref. No writes or migration commands were run. |
| Production and Preview | NOT TESTED | Not accessed, queried, or modified. |
| Deploy, commit, push | PASS / not performed | None performed. |

The Development feature flags in local `.env.local` are enabled for server-
backed My Work, task workspace and document folders, Work Tracker, task
lifecycle/capabilities, checklist packages, voice notes, and personal
reminders. These are local runtime values; no flag was changed. In particular,
the Work Tracker flag is enabled while its required pending migration is
absent, which is a release blocker.

## 3. Automated validation

| Command | Result |
|---|---|
| `npm run test:unit` | PASS, 532/532 |
| `npm run test:phase5-work` | PASS, 15/15 |
| `npm run test:global-phase5` | PASS, 15/15 |
| `npm run test:account-security` | PASS, 7/7 |
| `npm run test:payroll-exports` | PASS, 12/12 |
| `npx tsc --noEmit` | PASS |
| `npm run lint` | PASS, warning-free after removing one unused test variable |
| `npm run build` | PASS, Next.js generated 55 static pages |
| `git diff --check` | PASS; only existing line-ending warnings were reported |

These are local automated results. They do not prove authenticated live
authorization, email-provider configuration, scheduled delivery, data
integrity in every feature, or actual export appearance.

## 4. Authenticated live acceptance

**Status: BLOCKED.** The available browser session was signed out. The
`/team-performance` page rendered its Global shell, tabs, and a
sign-in-required/loading state; it did not expose authenticated records.
No credentials were requested, authentication was not bypassed, and no
unauthorized test was presented as a Manager/Member acceptance test.

The following require an authorized Development Manager and Member session:

- Workspace switching and Manager/Member role differences.
- Team Performance aggregation, filters, targets, attendance and reports.
- Work Tracker data, mutations, pagination, pickers and exports.
- Notification recipient selection, persistence, snooze/stop/restart and
  end-to-end delivery.
- My Work, task/checklist, documents/private storage and reminder workflows.
- Payroll permissions, import, saved history and downloads.
- Cross-Workspace isolation and account recovery.

## 5. Work Tracker incident

**Status: FAIL for current Development activation; migration is pending.**

- **Endpoint:** `GET /api/client/work-tracker?workspace=<workspace-id>`.
- **Expected code path:** After authorization, the route selects
  `organisation_work_trackers.template_key`, then queries
  `organisation_work_tracker_action_documents` and
  `organisation_work_tracker_events`.
- **Verified Development schema:** `template_key`, both new tables, and the
  updated `create_enhanced_work_tracker` signature are absent. The base
  `workspace_document_versions` table exists.
- **Server response behavior:** `workTrackerFailure` maps backend query errors
  to the sanitized `safeBackendFailure()` response, HTTP 500, with
  “The request could not be completed. Try again or contact support.”
- **Exact live database error code:** NOT OBSERVED. There was no authenticated
  request, so no specific PostgREST/PostgreSQL code is claimed.
- **Conclusion:** The pending migration is a confirmed prerequisite and the
  enabled code/schema combination is incompatible. The absence was confirmed
  with read-only Development catalog queries rather than inferred from the
  migration list alone. Do not work around this by changing remote grants or
  applying the migration without approval.

Before any activation, approve and validate
`20261215100000_work_tracker_template_and_document_links.sql`, then use an
authorized test Workspace to capture the actual endpoint status, sanitized
server diagnostic, and database error code if it still fails.

## 6. Migration inventory

The linked CLI history showed 52 local versions matching remote and the
following three pending. No migration was applied during this assessment.

| Migration | Purpose and dependencies | Remote status / privileges | Compatibility, rollback, approval |
|---|---|---|---|
| `20261212140000_employee_performance.sql` | Adds departments, individual/team/department targets, progress, attendance, correction and evidence tables. Depends on the existing `organisations` tenant foundation and Workspace identity model. | NOT APPLIED. Enables RLS, revokes `PUBLIC`, `anon`, and `authenticated`, grants CRUD to `service_role`. Read-only checks confirmed `employee_departments` and `employee_attendance_records` are absent. | Additive; no existing rows are updated by the migration. No down migration. Dropping these tables later would destroy created data. Approval and isolated SQL/RLS review required. |
| `20261214120000_global_notification_centre.sql` | Adds notification archive and category preference columns; grants service-role access to existing responsibility, invitation, voice-note and reminder tables. Depends on those base tables. | NOT APPLIED. Existing notification and preference tables exist, but `archived_at` and `task_assignments_enabled` are absent. Grants are scoped to named tables and `service_role`. | Adds nullable/defaulted columns and grants; no existing records are deleted. No down migration; removing columns would discard state. Approval and dependency/grant review required. |
| `20261215100000_work_tracker_template_and_document_links.sql` | Adds tracker template/idempotency metadata, action-document-version links, tracker event history, and replaces the template creation function. Depends on base Work Tracker, memberships, workspace documents and document versions. | NOT APPLIED. New column, tables and function signature are absent; `workspace_document_versions` exists. New tables have RLS enabled, deny direct `anon`/`authenticated` access, and grant the necessary operations to `service_role`; function execution is service-role-only. | Existing rows are not rewritten; function signature changes and APIs require the new schema. No down migration. Dropping new relations later can destroy generated link/event data. Approval and local SQL/API review required. |

The applied 52-migration baseline includes the prior task, checklist,
recurrence, reminder, payroll-hardening and base Work Tracker migrations.
Approval status for all three pending migrations is **NOT APPROVED**. Do not
execute them remotely as part of this assessment.

## 7. Notifications and reliability

**Status: BLOCKED / NOT LIVE-VERIFIED.** Automated notification-contract tests
passed. There was no authenticated synthetic event-to-inbox delivery test.
No hosted scheduler was activated. The existing reminder processor is not
scheduled; retry, duplicate prevention, quiet-hours behavior, recipient
membership and end-to-end delivery remain unverified. The Global Notification
Centre migration is pending, and the new archive/category-preference columns
are absent.

Do not treat a successful API response or local unit test as proof that a
notification was delivered. Test only with approved synthetic accounts and
without sending to real business users.

## 8. Performance and reliability

**Status: NOT TESTED for authenticated feature workloads.** No representative
synthetic dataset was inserted, and no protected-page/API latency, database
latency, large-table rendering, memory use, or export duration was measured.
No measurements are invented. The successful production build is a build
check, not a runtime performance result.

## 9. Security and Workspace isolation

| Area | Result |
|---|---|
| Automated authorization and account-security contracts | PASS for covered unit/API mocks; see test totals above. |
| Development ref confinement for live read-only checks | PASS; exact specified ref used. |
| Live Manager/Member API authorization | BLOCKED; no authenticated browser session. |
| Cross-Workspace reads/writes and report export isolation | NOT TESTED live. |
| Payroll Company-only enforcement | Automated contracts exist; current live role/workspace paths were not tested in this assessment. |
| Private documents and voice-note object access | Automated coverage exists; live storage behavior not tested. |
| Error sanitization | Work Tracker backend errors use a generic 500 response; exact authenticated diagnostic was unavailable. |
| Production security/configuration | NOT TESTED; Production and Preview were not accessed. |

Do not run `test-tenant-isolation.mjs`, destructive penetration tests, or
write-based cross-tenant probes.

## 10. Payslip and report exports

**Automated:** ZIP/Excel and payroll-import contracts passed.
**Visual/file inspection:** PARTIAL / BLOCKED.

The workspace contains synthetic design preview PNGs, but those are not the
generated PDFs. One workspace `Design_3_FINAL.pdf` (Executive) rendered in the
browser; the visible first-page area showed the company heading, fictional
employee details and the start of the Earnings table. The narrow viewer had a
horizontal scrollbar and only part of the page was visible, so the complete
layout, amounts, footer and pagination were not verified. Other existing PDF
tabs were blank or blocked as untrusted local files. The Modern and Classic
PDFs, ZIP contents and Excel workbook were not visually/manual inspected.
Do not mark all-design export acceptance PASS based on preview images or unit
tests.

## 11. Production configuration

**Status: BLOCKED / NOT VERIFIED.** Production Supabase ref, Vercel variables,
domains, Preview settings, auth redirect allowlists, storage, scheduler and
backup configuration were not accessed. The Development URL and local
`.env.local` do not establish Production configuration. Obtain a separately
authorized read-only Production/Preview configuration review before release.

## 12. Backup and rollback readiness

The existing Development snapshot
`%LOCALAPPDATA%\deadline-monitor\backups\development-hcphsbandxcldjpyxxod\20261210T070043Z`
is outside Git. Its `SHA256SUMS.txt` check had **zero mismatches**. The
snapshot directory ACL grants Full Control only to the current user and
SYSTEM. The backup/recovery documentation records a successful isolated
restore, but this snapshot predates the current Development schema and must
not be restored over the migrated Development database as a routine rollback.

Use the documented isolated restore and rollback procedures:
[`development-backup-recovery.md`](./development-backup-recovery.md) and
[`phase5-development-rollback.md`](./phase5-development-rollback.md). No
Production backup or restore was attempted. Before any future release, obtain
a fresh, approved Development recovery point, confirm its integrity and
restore procedure, and prepare an application/feature-flag rollback plan.

## 13. Release blockers and remediation order

1. **Keep the release NO-GO.** No deploy, commit, push, Production change or
   Phase 6 work is authorized by this assessment.
2. Obtain approval for each pending migration; validate SQL, RLS, grants,
   dependency order and rollback in an isolated local database first.
3. Resolve the enabled Work Tracker flag/schema mismatch. After approved
   migration activation, verify the authenticated GET/API failure details and
   test Manager/Member flows without modifying existing business records.
4. Activate and test Team Performance targets/attendance only after its
   migration is approved and verified.
5. Complete synthetic end-to-end notifications, including recipient privacy,
   scheduled processing, retries, deduplication and quiet hours; do not
   activate a Production scheduler during testing.
6. Complete authorized Manager/Member and cross-Workspace acceptance for
   tasks, documents, Work Tracker, payroll, reports and account recovery.
7. Inspect actual generated PDF, Excel and ZIP files, including all three
   payslip designs and long-list pagination.
8. Measure protected-page and API performance with approved synthetic data.
9. Perform a separate, explicitly authorized read-only Production/Preview
   configuration and isolation review.
10. Rehearse approved backup/restore and application rollback procedures
    before a controlled release decision.

## 14. Final recommendation

**NO-GO.** Automated tests and the local build pass, but a pending migration
breaks the current enabled Work Tracker schema contract; other required
migrations are pending; authenticated Manager/Member acceptance and
notification delivery are unverified; complete export verification is
unfinished; and
Production configuration/isolation has not been verified. This assessment
does not authorize deployment or remote migrations.
