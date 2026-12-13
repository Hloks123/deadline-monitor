# Deadline Monitor Authoritative Production Release Gates

**Status:** Preparation checklist - **NO-GO for Production**
**Assessment date:** 2026-12-13
**Development target:** `hcphsbandxcldjpyxxod`

This checklist consolidates the Phase 5 final acceptance, Phase 6 release
readiness evidence and the Production deployment plan. It is not deployment
authorization.

## Upgrade baseline

**This is a Version 1 to Version 2 upgrade of the existing live application,
not a first-time Production deployment.**

Verified repository evidence:

- Live domain `https://deadlinemonitor.co.za` serves the Deadline Monitor
  login portal and public application content.
- `origin/main` and `pre-workspace-redesign` resolve to the stable
  pre-Workspace redesign baseline `cb0f72f`.
- `production-before-phase1-hotfix` identifies an earlier controlled-pilot
  baseline.
- The current branch is `workspace-redesign` at `8d578ac`, with substantial
  tracked and untracked Version 2 source work.

The exact Vercel git SHA/branch and exact live Production Supabase ref remain
unverified against the existing project. Repository ref
`qxvtiscaafjqjfxanlpo` is Production-declared metadata, not sufficient by
itself to authorize a database or application upgrade.

## 1. Decision model

No gate may be marked completed from historical status alone. Every gate uses
one of these states:

- **PASS** - evidence is fresh and sufficient.
- **PASS WITH LIMITATION** - verified locally but not sufficient alone for
  Production.
- **BLOCKED** - evidence is missing or access is unavailable.
- **CONFIRMED DEFECT** - reproducible code or data defect; no confirmed defect
  currently remains in the reviewed release-gate evidence.
- **APPROVAL REQUIRED** - owner or environment approval is explicitly needed.

## 2. Gate status summary

| Gate | State | Evidence/remaining requirement |
|---|---|---|
| Source/build validation | PASS | 535 unit tests, 22 Work tests, 16 Global tests, 18 scheduler tests, TypeScript, ESLint and build passed |
| Version 2 source freeze | BLOCKED | Branch and commit identified; 54 tracked modifications and 194 untracked entries remain, so no reviewed release commit is frozen |
| Live Version 1 deployment identity | APPROVAL REQUIRED | Live domain is reachable; exact Vercel project/branch/git SHA remains unverified |
| Production migration compatibility | APPROVAL REQUIRED | Live Production migration history is unavailable; Development candidates require feature-by-feature comparison |
| Development migration history | PASS | Fresh check: 55 local/remote versions matched |
| Development migration files | PASS WITH LIMITATION | Migration files exist and Development history matches; live catalog/RLS refresh remains blocked |
| Work Tracker Member flow | PASS WITH LIMITATION | Earlier authenticated Development evidence and automated ownership/edit checks; browser automation currently blocked |
| Development backup checksum | PASS | Both checksum manifests: zero missing and zero mismatches |
| Development isolated restore | PASS WITH LIMITATION | 2026-12-10 snapshot restored successfully historically; snapshot predates later migrations |
| Export file integrity | PASS WITH LIMITATION | Three PDFs and XLSX are present; no Word/ZIP artifact was found |
| Export visual acceptance | BLOCKED | Design 3 inspected; Designs 1/2 and authenticated output remain incomplete |
| Manager/Member live acceptance | BLOCKED | Visible Manager session exists, but browser automation cannot share it |
| Workspace isolation live acceptance | BLOCKED | Requires authenticated synthetic cross-Workspace evidence |
| Private document live acceptance | BLOCKED | Requires authenticated synthetic private download evidence |
| Fresh RLS/membership/catalog acceptance | BLOCKED | Remote inspect is blocked by Development network-ban state |
| Scheduler mock acceptance | PASS WITH LIMITATION | Authorization, timeout, overlap, shutdown and duplicate contracts pass; no live delivery |
| Scheduler live acceptance | BLOCKED / APPROVAL REQUIRED | Active-membership, deadline, retry and delivery behavior remains unverified |
| Production project isolation | APPROVAL REQUIRED | Exact Production reference and isolation evidence are absent |
| Production Vercel configuration | APPROVAL REQUIRED | No repository Vercel link/configuration is available |
| Production auth redirects | APPROVAL REQUIRED | No approved canonical domain or redirect allowlist |
| Production storage | APPROVAL REQUIRED | Private bucket design exists; live Production buckets require review |
| Production migration state | APPROVAL REQUIRED | Development migration match does not describe Production |
| Production backup/PITR | APPROVAL REQUIRED | Remote backup inventory is absent and PITR is disabled |
| Release smoke tests | BLOCKED | Require approved Production or isolated synthetic environment |
| Production rollback rehearsal | APPROVAL REQUIRED | Development snapshot cannot be used as Production rollback evidence |

## 3. Completed gates

The following checks do not need rerunning unless a code or environment change
requires it:

1. 535 unit tests passed.
2. 22 Phase 5 Work tests passed.
3. 16 Global Phase 5 tests passed.
4. 18 scheduler tests passed.
5. TypeScript passed.
6. ESLint passed.
7. Production build passed.
8. Fresh Development migration history matched all 55 local/remote versions.
9. The two existing backup checksum manifests passed with zero mismatches.
10. The older Development logical snapshot has historical isolated-restore
   evidence with 86 tables and 847 records.
11. Existing synthetic PDF and XLSX artifacts are present and their integrity
   was checked.
12. Scheduler remains disabled and explicit activation protection exists.
13. No source secret values or credentials were added to release documents.
14. No deployment, migration, scheduler activation, business-record or
   Production/Preview change occurred.

## 4. Confirmed defects

No unresolved confirmed implementation defect is identified by the consolidated
evidence. Previously fixed items remain:

- Work Tracker document-picker ready-version mismatch.
- Work Tracker action target-time `HH:MM:SS` edit rejection.

Neither defect should be reopened for a status-only release gate. If a future
live test reproduces a new defect, it must be recorded with exact route, role,
Workspace, payload category and backend code before implementation.

## 5. Missing evidence

### Development-local evidence

The following may be completed locally using synthetic accounts and existing
artifacts:

- Share the authenticated Manager browser context with automation.
- Verify live Manager and Member Work Tracker permissions.
- Verify live cross-Workspace denial and private-document download.
- Generate and inspect synthetic PDF, Excel, Word and ZIP exports.
- Inspect authenticated export output and Workspace branding.
- Complete synthetic notification inbox and retry UI acceptance.
- Complete synthetic reminder/recurrent-task calculations.
- Recheck the visible local application once browser context sharing is fixed.

No real business or financial records may be used.

### Authorized Production access required

The following require explicit Production or separately authorized access:

- Exact Production Supabase project reference.
- Production Vercel variables and canonical domain.
- Production auth redirect allowlist.
- Production migration comparison and SQL approval.
- Production RLS, role, membership and private-bucket review.
- Production backup/PITR and recovery rehearsal.
- Production scheduler configuration and secret policy.
- Production account, export and private-file smoke tests.
- Production deployment and rollback authorization.

## 6. Explicit approvals required

Before a release gate can be closed, written approval or sign-off is required
for:

1. Production project identity and isolation.
2. Production Vercel/domain/auth configuration.
3. Migration batch, dependency order and rollback SQL.
4. RLS, grants and private-storage policies.
5. Synthetic account and export acceptance scope.
6. Notification/retry live test scope.
7. Production backup and PITR/recovery rehearsal.
8. Scheduler activation and monitoring policy.
9. Deployment owner and rollback owner.

No approval may be inferred from the current Development project label,
which is identified as `deadline-monitor-dev-isolated` even though the CLI
labels the environment field `production`.

## 7. Correct gate order

Complete the gates in this order:

1. Approve and verify exact Production project identity.
2. Freeze feature scope and feature flags.
3. Approve and capture a current Production backup/recovery point.
4. Compare migration state and approve migration/rollback order.
5. Rehearse migrations and rollback in a disposable isolated database.
6. Verify auth redirects and private Storage configuration.
7. Verify RLS, memberships, Manager/Member permissions and service-role scope.
8. Complete synthetic authenticated Manager/Member browser acceptance.
9. Complete synthetic private-document and export acceptance.
10. Verify reminder/retry/idempotency behavior without activation where
    possible.
11. Obtain production configuration and operational sign-off.
12. Build, review and promote a release artifact.
13. Run only approved post-deployment synthetic smoke tests.
14. Keep schedulers disabled until separately approved.
15. Record deployment result, rollback state and remaining limitations.

Steps 1-3 must not be combined with code deployment or migration execution.

## 8. Local acceptance gates

Locally available now:

- Static source review.
- Unit and Phase 5/Global/scheduler tests.
- Build and lint review.
- Migration source review.
- Synthetic PDF/XLSX integrity review.
- Backup checksum verification.
- Scheduler disabled-by-default contract review.
- Deployment and rollback documentation review.

Locally blocked:

- Authenticated browser role acceptance without context sharing.
- Live RLS/catalog queries due to Development network-ban state.
- Live notification delivery.
- Synthetic Word/ZIP artifact generation.
- Live private file operations.
- Production environment review.

## 9. Production NO-GO criteria

The release remains NO-GO if any of the following is true:

- Production project or Vercel configuration is unverified.
- Canonical auth redirects or cookies are unverified.
- Migration target, RLS, grants or private buckets are unverified.
- A current Production backup and rollback rehearsal is unavailable.
- Authenticated Manager/Member and cross-Workspace acceptance is incomplete.
- Private document/download acceptance is incomplete.
- Authenticated export acceptance is incomplete.
- Live notification/retry/active-membership acceptance is incomplete.
- Scheduler activation, secret policy or monitoring is unapproved.
- Any unresolved defect affects authentication, authorization, isolation,
  private files, calculations or exports.

## 10. Production conditional GO criteria

Conditional GO may be considered only when all of the following are true:

- Exact Production project and deployment target are approved.
- Production configuration and redirects are verified.
- Migration and rollback plans are approved and rehearsed.
- Backup/recovery evidence is current and tested.
- RLS, role, membership and private-bucket checks pass.
- Synthetic Manager/Member, cross-Workspace and private-file acceptance passes.
- Required export formats pass integrity and visual review.
- Notification/retry behavior passes approved synthetic acceptance.
- No unresolved release-blocking defect remains.
- Scheduler activation remains disabled unless separately approved.
- Deployment and rollback owners provide written sign-off.

## 11. Final recommendation

**Current decision: NO-GO for Production deployment.**

**Development decision: Continue isolated synthetic validation only.**

No deployment, migration or scheduler action is recommended at this stage.
The next action is to obtain the exact Production project/Vercel approval and
share the authenticated synthetic browser context for live Development role
acceptance. After those two inputs are available, complete only the gates
marked BLOCKED rather than rerunning completed tests.

## 12. Batch 6.5.3 local-gate resolution

### Resolved locally

| Gate | Final state | Evidence |
|---|---|---|
| Synthetic export file integrity | PASS WITH LIMITATION | Three existing synthetic PDFs have valid PDF 1.3 headers and distinct sizes/hashes; the Work Tracker XLSX has 5 sheets and a 205-row Work Tracker sheet |
| Synthetic export format coverage | BLOCKED | No synthetic Word or ZIP artifact exists; authenticated export generation was not run |
| Security automated regression coverage | PASS WITH LIMITATION | Existing 535 unit tests and targeted role, ownership, Workspace and private-document suites cover the implementation; live role and storage behavior remains unverified |
| Scheduler safety | PASS WITH LIMITATION | 18 scheduler tests pass for authorization, timeout, overlap, shutdown and generic failure behavior; live processing remains disabled |
| Backup integrity | PASS | Both existing checksum manifests have zero missing files and zero mismatches |
| Build and repository configuration | PASS WITH LIMITATION | TypeScript, ESLint and production build pass; no Vercel project link or `vercel.json` exists |
| Migration/configuration inventory | PASS WITH LIMITATION | 55 Development migrations match local/remote history; Production migration state is unverified |

### Export verification result

The existing synthetic exports were reviewed from repository artifacts:

- Design 1 PDF: valid PDF 1.3 binary, integrity checked.
- Design 2 PDF: valid PDF 1.3 binary, integrity checked.
- Design 3 PDF: valid PDF 1.3 binary and visually inspected for company
  heading, employee information, earnings/deductions, branding and NET PAY.
- Work Tracker XLSX: valid workbook structure with 5 sheets.
- Preview PNG files exist for all three designs.
- No synthetic DOCX or ZIP artifact is present.

This resolves binary-integrity and partial visual evidence. It does not
replace authenticated generation, complete Design 1/2 visual acceptance or
Word/ZIP file acceptance.

### Security and scheduler result

The reviewed automated evidence supports authentication requirements,
Workspace membership checks, Member ownership restrictions, Manager-only
controls, private document lookup/download metadata and generic cron failure
responses. It does not prove live role behavior, live Storage access or live
cross-Workspace data isolation.

The reminder, personal-reminder and recurring-occurrence processors remain
disabled. No live cron endpoint or notification was invoked.

### External and browser gates

The following gates cannot be resolved by repository or local artifact work:

- Authenticated Manager/Member browser actions.
- Live cross-Workspace and private-document operations.
- Fresh remote RLS, membership and private-bucket catalog evidence.
- Authenticated Word/ZIP/PDF/Excel generation and complete visual review.
- Live notification delivery, retries and active-member filtering.
- Production Supabase/Vercel configuration and auth redirects.
- Production backup/PITR/recovery rehearsal.
- Production migration target and rollback approval.

The visible browser has a signed-in Test Workspace Manager, but automation
cannot share that browser context. No credentials or session tokens were
requested. Repeated browser attempts are not appropriate.

## 13. Final Production GO/NO-GO matrix

| Category | Result |
|---|---|
| Source/build quality | PASS WITH LIMITATION |
| Development migration evidence | PASS WITH LIMITATION |
| Automated authorization/security | PASS WITH LIMITATION |
| Scheduler safety | PASS WITH LIMITATION |
| Backup checksum/recovery evidence | PASS WITH LIMITATION |
| Synthetic export integrity | PASS WITH LIMITATION |
| Live authenticated access | BLOCKED |
| Live RLS/private-storage inspection | BLOCKED |
| Live export acceptance | BLOCKED |
| Live notification/retry acceptance | BLOCKED |
| Production environment | APPROVAL REQUIRED |
| Production database/recovery | APPROVAL REQUIRED |
| Deployment/rollback authorization | APPROVAL REQUIRED |
| **Final decision** | **NO-GO** |

## 14. Required approvals

1. Exact Production Supabase project and isolation reference.
2. Production Vercel project, domain and auth redirect allowlist.
3. Production database migration and rollback plan.
4. Production RLS, role, membership and private-bucket review.
5. A current Production backup/PITR or approved recovery alternative.
6. Synthetic authenticated Manager/Member and private-file acceptance scope.
7. Synthetic export and notification live-test scope.
8. Scheduler activation and monitoring approval.
9. Deployment owner and rollback owner sign-off.

## 15. Final Batch 6.5.3 recommendation

The safe local gates are resolved or explicitly limited:

- Completed: source/build, automated security/scheduler coverage, backup
  checksum integrity, migration inventory, and synthetic export integrity.
- Blocked: authenticated live browser workflows and fresh remote RLS/data
  inspection.
- Approval required: Production environment, database, backup, storage,
  rollback and scheduler decisions.

**Production GO/NO-GO: NO-GO.**

**Exact next action:** obtain approved Production configuration and recovery
access, plus an automation-safe authenticated synthetic Development browser
context. Complete only the gates marked BLOCKED or APPROVAL REQUIRED; do not
rerun already passing automated suites.

## 16. Mandatory unresolved release blockers

Only the following remain mandatory for Production deployment:

1. Exact Production project and Vercel/domain isolation must be authorized
   and documented.
2. Production auth redirects and secret scopes must be verified.
3. A current Production backup/PITR or approved recovery alternative must
   exist and be reproducible.
4. Production migration target and rollback dependencies must be approved.
5. Production RLS, membership, private-bucket and service-role boundaries
   must pass live or approved read-only review.
6. Synthetic authenticated Manager/Member/cross-Workspace acceptance must pass.
7. Authenticated private-document and required export acceptance must pass.
8. Live notification/retry and active-membership behavior must pass approved
   synthetic acceptance if schedulers are in the release scope.
9. Deployment and rollback owners must sign the authorization checklist.

## 17. Verified requirements

Verified and not required to be rerun:

- Development build, lint and automated test evidence.
- Development migration history: 55 local/55 remote versions matched.
- Development backup checksum manifests: zero missing/mismatched entries.
- Scheduler disabled-by-default controls and mock authorization contracts.
- Existing synthetic PDF/XLSX integrity evidence.
- Deployment plan, rollback structure and stop/go criteria.

## 18. Missing evidence

- Production project and Vercel configuration.
- Production live RLS/membership/private-storage evidence.
- Production backup/PITR/recovery rehearsal.
- Authenticated synthetic browser acceptance.
- Complete authenticated export and notification acceptance.

## 19. Final Phase 6.5.4 GO/NO-GO

**Production GO/NO-GO: NO-GO.**

**Deployment preparation status: COMPLETE.**

The executable pre-deployment runbook and final authorization checklist are
prepared. The remaining blockers require external environment access or
explicit approvals; none has been resolved by assumption.

**Exact next action:** obtain written authorization for the exact Production
Supabase/Vercel targets and recovery point, then execute only the preflight
gates in the deployment plan. Do not deploy, migrate or activate schedulers
until every authorization checklist item is signed.

## 20. Phase 6.5.5 final read-only preflight

### Verified metadata

- Supabase CLI metadata lists two accessible projects:
  - `qxvtiscaafjqjfxanlpo` - `deadline-monitor-development`
  - `hcphsbandxcldjpyxxod` - `deadline-monitor-dev-isolated`
- `hcphsbandxcldjpyxxod` is confirmed as the linked Development project.
- No additional authorized Production Supabase project was identified in the
  available account metadata.
- The CLI target is labeled `environment=production` for the isolated
  Development project, but this is a provider target label, not authorization
  to treat the project as Production or inspect Production data.
- Vercel CLI credentials were unavailable. No project, domain, environment or
  environment-variable metadata was obtained.
- Two local Docker Supabase stacks are running; these are local/restored
  environments and do not establish Production configuration.
- Fresh migration-history verification for `hcphsbandxcldjpyxxod` returned
  55 local/remote version matches.
- Fresh read-only backup inventory for `hcphsbandxcldjpyxxod` returned WAL-G
  enabled, PITR disabled and no physical backup entries.
- Fresh checksum verification passed for both local protected Development
  backup manifests:
  - 2026-12-10 snapshot: 13 entries, 0 missing, 0 mismatched.
  - 2026-12-12 snapshot: 3 entries, 0 missing, 0 mismatched.

### Mandatory security gates

Verified by existing automated evidence:

- Authentication and Workspace membership checks.
- Member ownership restrictions.
- Manager-only administrative control contracts.
- Private-document lookup/download metadata checks.
- Service-role server isolation and cron bearer-secret contracts.
- Scheduler disabled-by-default and overlap/timeout protection.

Not satisfied by live evidence:

- Authenticated Manager/Member browser acceptance.
- Live cross-Workspace isolation.
- Live private-document download acceptance.
- Fresh remote RLS/membership/private-bucket inspection.
- Live notification and active-membership behavior.
- Production auth redirect, domain and secret configuration.

### Approvals still missing

1. Exact authorized Production Supabase project reference.
2. Authorized Production Vercel project and domain metadata.
3. Production auth redirect and secret-scope approval.
4. Production migration and rollback approval.
5. Production RLS, role, membership and private-bucket approval.
6. Current Production backup/PITR or approved recovery alternative.
7. Synthetic live role, private-file and export acceptance scope.
8. Scheduler activation and monitoring approval.
9. Deployment and rollback owner sign-off.

### Final preflight decision

**Verified release gates:** Development migration history, automated
authorization/scheduler/build evidence, and local backup/checksum evidence.

**Final GO/NO-GO:** **NO-GO for Production.**

**Exact next action:** obtain written authorization and read-only metadata for
the exact Production Supabase/Vercel targets, plus an approved recovery point.
Do not deploy, migrate, activate schedulers or remove network restrictions
until the authorization checklist is complete.

## 21. Phase 6.5.6 Version 1 to Version 2 upgrade readiness

### Version 1 baseline findings

- The live domain is reachable and serves the Deadline Monitor login portal.
- Repository `origin/main` and `pre-workspace-redesign` identify the
  pre-Workspace redesign baseline.
- `production-before-phase1-hotfix` is an earlier repository baseline.
- The exact live Vercel deployment SHA, branch and Vercel project identity
  are not yet verified.
- The exact live Production Supabase ref and migration history are not yet
  verified. Repository-declared ref `qxvtiscaafjqjfxanlpo` is not sufficient
  evidence for Production identity.

### Version 2 baseline findings

- Current development branch: `workspace-redesign`.
- Current source baseline includes substantial Workspace redesign,
  documents/folders, task workspaces, recurring tasks, reminders,
  notifications, Work Tracker, payroll/payslip, Team Performance and reports
  changes.
- Much of the Version 2 source and migration set is uncommitted/untracked.
- The release artifact must be reconstructed from an approved reviewed commit,
  not from an arbitrary dirty worktree.

### Database upgrade findings

- The pre-Workspace baseline contains 15 migration files.
- The committed Version 2 baseline contains 20 additional Workspace/document
  migrations relative to that baseline.
- Later Development migrations add recurring work, task capabilities,
  document/payroll/payslip hardening, Work Tracker, reminders and notification/
  Team Performance schema.
- The live Production migration history has not been compared to Version 2.
- Only migrations genuinely missing from and compatible with Production should
  be selected.

### Data protection requirements

Before migration approval:

- Inventory existing auth users and identities.
- Inventory organisations, memberships and roles.
- Inventory tasks, deadlines and recurring definitions/occurrences.
- Inventory workspace documents and private Storage objects.
- Inventory payroll, payslip and issued-document records.
- Inventory audit history and application settings.
- Preserve the exact live Version 1 artifact and migration history.
- Do not delete or overwrite existing records.

### Vercel upgrade findings

No Vercel project/configuration metadata was available in the repository or
authorized CLI session. The existing Vercel project must be verified for:

- Production branch and deployed git SHA.
- Existing environment variables and secrets.
- Canonical domain `deadlinemonitor.co.za`.
- Supabase URL/publishable/service-role separation.
- Auth redirect allowlist.
- Private Storage configuration.
- Scheduler/cron configuration and disabled state.

Do not create a second Vercel project.

### Mandatory upgrade blockers

1. Verify exact live Vercel project, branch and deployed Version 1 git SHA.
2. Verify the existing Production Supabase ref; do not assume
   `qxvtiscaafjqjfxanlpo`.
3. Capture fresh Production backup and recovery evidence.
4. Compare Production migration history against the Version 2 migration list.
5. Approve required migrations and rollback/data reconciliation.
6. Verify RLS, roles, memberships and private Storage against live Production.
7. Freeze a reviewed, committed Version 2 artifact.
8. Verify authenticated synthetic smoke tests and required exports.
9. Obtain deployment, migration and rollback owner sign-off.
10. Keep schedulers disabled.

### Upgrade readiness decision

**Upgrade preparation: NO-GO for deployment.**

**Upgrade code baseline: PREPARATION/NOT FROZEN.**

The existing live application and Version 2 codebase are identified, but the
live Vercel SHA, live Production database ref/history and current backup
cannot yet be verified. The upgrade must not proceed until those external
evidentiary gates are satisfied.

**Exact next action:** obtain authorized read-only access to the existing
Vercel project and Production Supabase project. Confirm the deployed Version 1
SHA and Production ref, capture a fresh recovery point, and compare migration
history before any upgrade approval.

## 22. Step 2 final upgrade readiness

### Version 2 checkpoint state

- Branch: `workspace-redesign`.
- Commit: `8d578ac`.
- Staged changes: none.
- Tracked modified files: 54.
- Untracked files/directories: 194 entries.
- The source is substantial and partially uncommitted.
- The upgrade artifact is **not frozen** and must not be inferred from the
  dirty worktree.

### Required source checkpoint

Before any deployment authorization:

1. Review and approve all tracked/untracked Version 2 source changes.
2. Create an explicit source freeze through a separately authorized commit or
   approved release artifact workflow.
3. Record the freeze commit, package lock, migration list and test/build
   evidence.
4. Preserve the existing worktree unchanged until that freeze is complete.

No commit or push is authorized by this preparation.

### Database compatibility

The migration upgrade is not a single bulk application:

- Production migration history must be compared with all candidate migrations.
- The 20 Workspace/document migrations committed after the
  pre-Workspace baseline require live RLS, membership and Storage review.
- The 21 later Phase 5 migrations require feature-by-feature approval.
- Missing migrations must be approved and rehearsed in dependency order.
- Existing data must be inventoried and preserved.
- No migration, data reset or destructive tenant script is authorized.

### Rollback readiness

Readiness is partial:

- Existing Version 1 repository baselines and a live domain are identified.
- The exact live Version 1 Vercel artifact and git SHA are not verified.
- Application rollback requires preserving the exact Version 1 deployment
  artifact.
- Database rollback requires backup/PITR or migration-specific approved
  reconciliation; no down-migration assumption is valid.
- Existing Development snapshots are not Production rollback evidence.

### Mandatory blockers

1. Freeze and review the exact Version 2 source artifact.
2. Verify exact live Vercel project, branch and Version 1 artifact SHA.
3. Verify exact live Production Supabase project and migration history.
4. Capture a fresh Production backup and recovery rehearsal.
5. Approve the minimum migration batch and rollback SQL.
6. Verify RLS, roles, memberships, private buckets and existing data.
7. Complete approved synthetic authenticated and export smoke tests.
8. Obtain deployment, migration and rollback owner sign-off.
9. Keep every scheduler disabled.

### Step 2 upgrade readiness decision

**Version 2 checkpoint: NOT FROZEN.**

**Production compatibility: BLOCKED pending live schema/migration comparison.**

**Rollback readiness: PARTIAL.**

**Final upgrade decision: NO-GO for deployment.**

**Exact next action:** authorize a source freeze and obtain read-only access to
the existing Vercel project and Production Supabase project. Confirm live
Version 1 SHA/ref, capture recovery evidence and compare migration history
before choosing or applying any migration batch.
