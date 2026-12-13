# Deadline Monitor Controlled Production Deployment Plan

**Status:** Preparation only - **NO-GO for deployment**
**Assessment date:** 2026-12-13
**Isolated Development reference:** `hcphsbandxcldjpyxxod`

This document defines prerequisites and stop/go gates. It does not authorize a
deployment, migration, scheduler activation, or production configuration
change.

## Upgrade baseline

This is a **Version 1 to Version 2 upgrade of the existing live application**
at `https://deadlinemonitor.co.za`. It is not a first-time deployment and must
not create or recreate a Production application or database.

Repository evidence:

- `origin/main` and `pre-workspace-redesign` resolve to
  `cb0f72f8b29a8bdcbf1454a75897666b8df41e38`, described as the stable
  pre-Workspace redesign baseline.
- `production-before-phase1-hotfix` resolves to
  `b11bf5d4709ce751953bef21009d05e488dbc2a6`.
- The current working branch is `workspace-redesign` at
  `8d578ac`, with substantial tracked modifications and untracked Version 2
  files.
- The live domain currently serves a Deadline Monitor login portal and
  accessible public/authentication content. This proves the domain is live,
  but not that it is built from `origin/main` or an exact Vercel deployment.

The exact Vercel deployment source, branch, git SHA and Production Supabase
ref remain external evidence. Repository ref `qxvtiscaafjqjfxanlpo` is
declared Production metadata; it must be verified against live Vercel/Supabase
configuration before use.

## Version 2 release checkpoint

Current repository state:

- Branch: `workspace-redesign`
- Current commit: `8d578ac`
- Staged changes: none
- Tracked files modified: 54
- Untracked files/directories: 194 entries
- Version 2 source changes are not frozen into an authorized release commit.
- Working-tree changes must be preserved and excluded from an accidental
  production release until explicitly reviewed and packaged.

The release artifact must be built from an approved reviewed commit or a
separate explicit source freeze. It must not be assembled by an unreviewed
copy of the current dirty worktree.

Preserve this checkpoint before freeze:

1. Record the exact source commit and all included/unincluded files.
2. Record migration file hashes and migration order.
3. Record package/dependency lock state.
4. Record build, lint and test evidence against the exact freeze commit.
5. Copy only the approved artifact to the release branch after written
   authorization.
6. Do not commit, push or merge as part of upgrade preparation.

## 1. Deployment objectives

Production deployment must preserve:

- Cookie-authenticated Supabase access.
- Separate Production Supabase project isolation.
- Workspace, role, ownership and private-document boundaries.
- Private task, document and payslip Storage buckets.
- Feature-flag rollback capability.
- Audit history and migration traceability.
- Existing business records and issued payslips.

## 2. Configuration inventory

No Vercel project link or `vercel.json` is present in this repository. No
Production configuration or Preview configuration has been reviewed. A
separate, authorized read-only Vercel/Supabase configuration review is
required before deployment.

### Supabase application variables

Configure in the server and browser environments by purpose, never by copying
Development credentials:

| Variable | Scope | Production requirement |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Browser and server | Separate Production Supabase URL only |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser | Production publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only | Production service-role secret; never browser or Git |
| `NEXT_PUBLIC_SITE_URL` | Browser/server | Exact approved Production canonical HTTPS origin |

### Feature flags

All feature flags should be reviewed rather than inherited from Development:

- `NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED`
- `NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED`
- `NEXT_PUBLIC_PHASE5_TASK_DOCUMENT_FOLDERS_ENABLED`
- `NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED`
- `NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED`
- `NEXT_PUBLIC_PHASE5_TASK_CHECKLIST_PACKAGES_ENABLED`
- `NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED`
- `NEXT_PUBLIC_PHASE5_VOICE_NOTES_ENABLED`
- `NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED`
- `NEXT_PUBLIC_PHASE5_GLOBAL_NOTIFICATIONS_ENABLED`
- `PHASE5_TASK_CHECKLIST_PACKAGES_ENABLED`
- `PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED`

Unknown or unverified flags must remain disabled. Development values must not
be assumed to describe Production acceptance.

### Scheduler variables

- `TASK_REMINDERS_CRON_SECRET`
- `RECURRING_TASKS_CRON_SECRET`
- `DM_ENABLE_REMINDER_SCHEDULER`
- `DM_REMINDER_LOCAL_URL`

The host scheduler must remain disabled until separately approved. The local
`DM_ENABLE_REMINDER_SCHEDULER` activation gate must never be set to `YES` for
a Production deployment batch. `DM_REMINDER_LOCAL_URL` must never point at a
hosted Production origin.

No secret value or credential is included in this plan.

## 3. Database isolation and migrations

Before deployment:

1. Identify and authorize the exact Production Supabase project reference.
2. Confirm it differs from the Development reference.
3. Review auth, URL, redirect and storage configuration for the Production
   project.
4. Run a read-only migration comparison between local migrations and the
   authorized Production project.
5. Approve each migration, RLS policy, grant and SQL function separately.
6. Rehearse migrations and rollback in an isolated disposable database.
7. Create a fresh current backup and physical/PITR recovery evidence.
8. Verify private storage buckets before application activation:
   - `workspace-documents`
   - `workspace-payslips`
   - `workspace-task-attachments`

The 55 Development migrations matched remote Development history. That evidence
does not prove Production migration state or Production schema safety.

Do not use `supabase db reset`, data-manipulating tenant scripts, or a
Development migration command against Production.

### Version 1 to Version 2 migration review

Version 1 baseline comparison:

- `pre-workspace-redesign` contains 15 migration files.
- The committed Version 2 head adds 20 Workspace, document and membership
  migrations relative to that baseline.
- Later Development-only migrations are uncommitted work in this repository,
  including recurring tasks, task capabilities, Work Tracker, payroll,
  payslips, voice/reminders and the Team Performance/notifications migrations.

Do not apply the full Development migration list by assumption. The Production
upgrade must compare:

1. Production migration history.
2. Exact migrations already present in the live database.
3. Version 2 migrations missing from Production.
4. Migration dependencies and out-of-order risk.
5. Additive versus destructive schema changes.
6. Existing users, organisations, memberships and Storage objects.
7. RLS, grants, functions and bucket requirements.

Production migration approval must be migration-by-migration. The first
upgrade batch is not necessarily the complete 55-migration Development
history. The live Production baseline may already contain part of it.

### Migration batch matrix

The following is a compatibility review, not an approved Production migration
list.

| Batch | Candidate migrations | Primary compatibility risk | Production review |
|---|---|---|---|
| Workspace and monitored records | 20261123184500 through 20261202190000 | Membership separation, active-member RLS and role checks may change access | Mandatory live history and RLS comparison |
| Private documents and folders | 20261205180000 through 20261206210000 | Private bucket, object policies, folders and document metadata | Mandatory bucket/object and data reconciliation |
| Recurring tasks/checklists | 20261207100000 through 20261208100000 | Task generation and checklist relation compatibility | Apply only if Version 2 feature is released |
| Task capabilities/reminders | 20261208220000 through 20261210201000 | Cron processors, notification tables, retry and membership joins | Keep schedulers disabled; approve SQL separately |
| Task workspace/storage | 20261209140000 through 20261209180000 | Task-folder/document links, voice/checklist package storage | Reconcile existing task and attachment rows |
| Payslip/payroll | 20261209003000 through 20261209130000 | New private payslip buckets, catalogue and version data | Preserve issued payslips and storage objects |
| Work Tracker | 20261209170000, 20261209181000, 20261215100000 | New tracker tables/metadata, document links and template function | Apply only if Work Tracker is released; verify replacement function |
| Team Performance | 20261212140000 | Department/target/attendance tables and RLS | Apply only if feature is activated |
| Global Notifications | 20261214120000 | Archive/preferences columns and service-role grants | Apply only if notification preferences are released |

The 20 migrations from `20261123184500` through `20261202190000` and
`20261205180000` through `20261206210000` are already committed relative to
the pre-Workspace baseline. The 21 later migrations, including Phase 5 Work
Tracker, payroll, reminders and Team Performance changes, are untracked in the
current worktree.

Do not derive a Production migration list from the Development migration count.
It must be derived from:

1. Live Production migration history.
2. Live schema/object inventory.
3. Existing feature activation.
4. Application code compatibility.
5. Approved data and rollback reconciliation.

## 4. Authentication and authorization

Configure and verify:

- Supabase publishable and service-role keys for the exact Production project.
- Canonical Production origin and auth redirect allowlist.
- Password recovery and callback URLs.
- Secure cookies and HTTPS-only deployment.
- Active `organisation_memberships` and profile state.
- Manager, Member and platform Administrator role separation.
- Workspace-scoped server mutations.
- Private object paths and Storage policies.

The service-role key must exist only in server-side configuration and must
never be added to a `NEXT_PUBLIC_*` variable or source file.

## 5. Storage

Production Storage prerequisites:

- `workspace-documents`: private, 50 MB limit.
- `workspace-payslips`: private, 50 MB limit.
- `workspace-task-attachments`: private, 25 MB limit.
- RLS/object policies checked for authenticated Workspace access.
- Download routes must revalidate Workspace membership and ready version
  metadata.
- Cross-Workspace object paths must be rejected.

No live private-file smoke test should use real employee, customer or payslip
data. Use only newly authorized synthetic objects.

## 6. Scheduler configuration

Do not enable hosted schedulers as part of application deployment. Before a
future approved activation:

1. Verify all cron secrets are separately generated in Production.
2. Verify task, personal and recurring endpoints use exact server secrets.
3. Verify active-membership behavior in live SQL.
4. Verify quiet hours, retries, duplicate prevention and idempotency.
5. Configure a low-frequency local/controlled first run.
6. Inspect delivery and failure logs before recurrence.
7. Preserve overlap and timeout protections.

No browser code may supply tenant scope or cron secrets.

## 7. Controlled deployment sequence

Execute only after every GO criterion is approved:

1. Obtain written authorization for an exact Production project and release.
2. Freeze business changes for the deployment window.
3. Capture a fresh approved Production backup and verify recovery metadata.
4. Capture current migration and schema inventory.
5. Approve and apply migrations one batch at a time.
6. Verify migration history and required table/function/bucket/RLS checks.
7. Build and test the release artifact locally or in an isolated CI runner.
8. Configure Production variables and canonical auth URLs.
9. Deploy application code only after database prerequisites pass.
10. Run synthetic read-only smoke tests.
11. Run synthetic role and private-storage smoke tests.
12. Verify exports without real financial data.
13. Keep schedulers disabled.
14. Monitor application errors and authorization failures.
15. Obtain explicit approval before scheduled-job activation.

## 8. Smoke-test checklist

Post-deployment smoke tests must use synthetic accounts and data:

- Sign-in and sign-out.
- Password recovery redirect.
- Manager access to the approved Production Workspace.
- Member access and ownership restrictions.
- Cross-Workspace denial.
- Work Tracker read and authorized synthetic mutation.
- Documents list and private-version download.
- Excel/PDF/Word/ZIP response integrity.
- Audit History record creation.
- Cron endpoints return unauthorized when secrets are absent or wrong.
- Cron processors remain inactive when scheduler configuration is absent.
- No debug, credential or SQL detail appears in responses.

Do not open or modify real payroll records during smoke testing.

## 9. Rollback procedure

Application rollback:

1. Stop deployment promotion and disable affected feature flags.
2. Redirect traffic to the previous approved application artifact.
3. Preserve logs and migration evidence.
4. Do not restore an older database snapshot over newly changed business data
   unless an authorized data reconciliation has been approved.
5. Verify authentication, login, protected routes and private downloads.
6. Re-enable features only after root-cause resolution.

Database rollback:

- No migration in this repository should be assumed to have a down script.
- Schema, RLS and function changes require migration-specific rollback SQL
  approved before execution.
- Current backup, storage inventory and migration list must support the exact
  rollback decision.
- Do not use Development snapshots as Production rollback evidence.

## 10. GO / NO-GO criteria

### NO-GO remains required when

- The exact Production project and Vercel configuration are unverified.
- Auth redirects or Storage configuration are unapproved.
- Migration target and RLS/grant state are unverified.
- A current Production backup/PITR/recovery rehearsal is unavailable.
- Live authenticated Manager/Member acceptance is incomplete.
- Live private-storage and cross-Workspace acceptance is incomplete.
- Live notification/retry acceptance is incomplete.
- PDF/Excel/Word/ZIP authenticated generation is incomplete.
- Scheduler authorization and active-membership behavior are unverified.
- The worktree or release artifact lacks a reviewable state.

### GO may be considered only after

- Production configuration is separately reviewed and approved.
- Production isolation and auth are verified.
- Migration state and dependencies are approved.
- Fresh backup and rollback evidence exist.
- Synthetic live acceptance passes.
- Export and storage downloads pass.
- The scheduler remains intentionally disabled.
- Sign-off owners approve deployment and monitoring.

## 14. Version 1 to Version 2 upgrade safeguards

This section replaces any first-time deployment implication.

### Preserve Version 1

Preserve:

- The live domain and existing Vercel project.
- Existing Supabase project and its data.
- Existing auth users and identities.
- Organisations, Workspaces and memberships.
- Monitored records, tasks, deadlines and recurring work.
- Documents and private Storage objects.
- Payroll records and issued payslips.
- Audit history and application settings.
- The exact deployed Version 1 git SHA and migration history.

No existing record may be deleted or overwritten as part of an upgrade.
Migrations must be additive or data-compatible unless separately approved
after reconciliation.

### Version 2 change families

At minimum, review before deployment:

- Workspace redesign and role/navigation changes.
- Documents and private-folder/upload lifecycle.
- Task/checklist/work Tracker and assignment changes.
- Payslip and payroll catalogue/storage hardening.
- Global accounts, notifications and Team Performance.
- Recurring occurrence and reminder processors.
- Voice notes and personal reminder delivery.
- New environment feature flags and cron secrets.

### Upgrade release sequence

1. Preserve the live Version 1 deployment SHA and application artifact.
2. Obtain and verify a fresh Production backup and recovery rehearsal.
3. Record exact Production migration history and live schema.
4. Compare the Version 2 migration list to Production; select only missing
   and required migrations.
5. Approve migration dependency, RLS, grants, Storage and data compatibility.
6. Verify existing Vercel project branch, variables, domain and auth redirects.
7. Deploy the reviewed Version 2 artifact to the existing project.
8. Run synthetic read-only and authorized smoke tests.
9. Keep all schedulers disabled.
10. Preserve rollback ownership and the Version 1 artifact.

### Upgrade rollback

Rollback to Version 1 must first preserve new audit, document and migration
records. The application artifact may roll back before database rollback, but
database rollback is not safe unless the exact migration/down dependencies are
approved and data reconciliation is complete.

If migration or data rollback is not safe, keep the application in maintenance
or retain the new artifact while investigating; never guess or restore an older
Development snapshot over Production.

### Version 2 source freeze and rollback

Before deployment:

1. Do not freeze the dirty worktree as an implicit release.
2. Require an approved source commit containing the exact application,
   migrations and configuration inventory.
3. Record the live Version 1 git SHA and Vercel artifact ID.
4. Record the live Production migration list and backup.
5. Keep an application rollback artifact for the exact Version 1 deployment.
6. Keep migration rollback SQL or a documented no-data-loss non-reversible
   decision for every applied migration.

Application rollback should occur before database rollback unless an approved
dependency requires otherwise. Database rollback must preserve:

- Existing auth identities.
- Organisation and membership rows.
- Tasks/deadlines/recurring records.
- Documents and private Storage objects.
- Payroll, payslip and audit history.
- Feature flags and application settings.

## 11. Outstanding approvals

- Production Supabase project reference.
- Production Vercel variables and domain.
- Auth redirect allowlist.
- Migration batch and dependency order.
- RLS/grant and private-storage sign-off.
- Live synthetic Manager/Member acceptance.
- Export and notification acceptance.
- Backup/PITR or approved recovery alternative.
- Scheduler activation policy.
- Deployment authorization and rollback owner.
- Verified live Version 1 Vercel project, branch and deployment SHA.
- Approved frozen Version 2 source commit/artifact.
- Minimum Production migration batch and rollback/data reconciliation.
- Production live RLS, role, membership and private-bucket sign-off.

**Current decision: NO-GO for Production. Deployment is not authorized.**

## 12. Executable pre-deployment runbook

This runbook is a controlled sequence. It stops unless each gate is satisfied.
It contains no credential values and performs no migration or deployment.

### 12.1 Pre-deployment safeguards

1. Freeze feature scope and business changes for the release window.
2. Confirm the exact authorized Production project reference and canonical
   HTTPS domain in writing.
3. Confirm the Production reference differs from
   `hcphsbandxcldjpyxxod`.
4. Confirm the worktree and release artifact are reviewable. Do not reset,
   clean or delete existing work.
5. Confirm the local build, lint and test evidence matches the exact reviewed
   artifact.
6. Confirm every scheduler and hosted cron setting is disabled.
7. Confirm no Development service-role key or Development publishable URL is
   present in the Production configuration.

### 12.2 Read-only environment isolation checks

The following checks must run only after written environment authorization:

```powershell
npx supabase migration list --remote=<AUTHORIZED-PRODUCTION-REF>
npx supabase projects list
npx supabase backups list --remote=<AUTHORIZED-PRODUCTION-REF>
npx vercel env ls
npx vercel project ls
```

Stop if:

- The project reference does not match the approved Production reference.
- Migration history is not exportable for review.
- Canonical domain, auth redirects or Supabase URLs do not match the approval.
- Production Storage bucket or backup/PITR evidence is unavailable.

Do not replace the placeholder values with credential-bearing values in a
repository file or log.

### 12.3 Backup and recovery gate

Before application promotion:

1. Obtain a fresh approved Production logical/physical backup.
2. Record timestamp, project ref, migration versions and Storage inventory.
3. Verify backup checksums and access scope.
4. Verify PITR or an approved recovery alternative.
5. Rehearse restore only in an isolated disposable environment.
6. Compare schema, RLS, memberships, policies, Storage metadata and migrations.
7. Record rollback owner and rollback decision deadline.

Development snapshots are not Production recovery evidence.

### 12.4 Migration approval gate

No migration may execute until all items pass:

- Exact target project is approved and isolated.
- Migration list comparison is reviewed.
- Each migration SQL, RLS, grant and function change is approved.
- Migration dependencies and application compatibility are approved.
- Rollback SQL is approved or the migration is formally recorded as
  non-reversible.
- A disposable isolated rehearsal has passed.
- A fresh backup is available.

The implementation and application release must stop on migration mismatch,
SQL error or unexpected RLS/role change.

### 12.5 Deployment sequence

Execute only after all GO criteria are signed:

1. Record approved project ref, artifact commit/hash and approvers.
2. Freeze changes and capture a fresh backup.
3. Capture migration and schema inventory.
4. Approve migration batch and rollback owner.
5. Apply only the approved migration batch.
6. Verify migration history and required schema/RLS/buckets.
7. Configure reviewed Production environment variables.
8. Deploy only the reviewed application artifact.
9. Keep all schedulers disabled.
10. Run synthetic post-deployment smoke tests.
11. Record monitoring evidence and authorization failures.
12. Obtain explicit approval before any later scheduler activation.

### 12.6 Post-deployment smoke tests

Use only synthetic accounts and records:

1. Sign-in, sign-out and password-recovery redirect.
2. Manager and Member access to the approved synthetic Workspace.
3. Cross-Workspace denial.
4. Work Tracker synthetic read and authorized mutation.
5. Private document listing and ready-version download.
6. PDF, Excel, Word and ZIP generation/download integrity.
7. Audit History event creation.
8. Wrong or missing cron-secret rejection.
9. Confirm no scheduler job executes unexpectedly.
10. Confirm no credential or SQL detail appears in responses or logs.

Stop and rollback if authentication, authorization, isolation, private
Storage or migration verification fails.

### 12.7 Rollback procedure

1. Stop the deployment promotion.
2. Disable affected feature flags.
3. Preserve application logs and deployment/migration evidence.
4. Promote the previous approved artifact if application rollback is required.
5. Do not restore an older database snapshot over new records without approved
   data reconciliation.
6. Apply only approved migration rollback SQL.
7. Reverify auth, protected routes, RLS, private downloads and exports.
8. Record the root cause and closure owner.

## 13. Final authorization checklist

All boxes must be checked by the named approval owner:

- [ ] Exact Production Supabase project confirmed.
- [ ] Production Vercel project/domain confirmed.
- [ ] Production auth redirects and secret scopes confirmed.
- [ ] Production migration target and dependency list approved.
- [ ] Migration rollback SQL or formal non-reversibility decision approved.
- [ ] Current Production backup/PITR/recovery alternative verified.
- [ ] Production RLS, role, membership and private-bucket review passed.
- [ ] Synthetic Manager/Member/cross-Workspace acceptance passed.
- [ ] Synthetic private-document acceptance passed.
- [ ] Required PDF/Excel/Word/ZIP acceptance passed.
- [ ] Scheduler activation remains disabled or has separate approval.
- [ ] Deployment owner and rollback owner named.
- [ ] Monitoring, stop and rollback authority confirmed.

Any unchecked item means **NO-GO**.
