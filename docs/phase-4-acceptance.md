# Phase 4 acceptance

Status: **Security-complete; ready for owner acceptance** (6 December 2026).

## Verification

- On `workspace-redesign`, 97 focused Documents, Reports, Audit and Workspace access tests passed; TypeScript, lint and build passed. API access tests use mocked services unless stated otherwise.
- Previous rollback-only SQL tests in the approved isolated development project covered fictional nested-folder deletion and restoration, two version records, link preservation, Manager and Member folder operations, repeat requests, expiry and cross-Workspace denial. Those tests were not repeated for this report.
- Previous authenticated browser verification with fictional data exercised folder and subfolder creation, two uploaded versions, recursive deletion and restoration, version history and downloads, document count, and Folder Library availability.
- Scanning 42 changed files found no common credential signatures or obvious temporary filenames. This scan is not proof that all changes are secret-free.
- Unauthenticated localhost requests for audit, document lists, versions, links, download, upload and link changes were rejected with HTTP 401. The audit request without a Workspace was rejected with HTTP 400. These checks do not establish authenticated role or Workspace isolation.
- Read-only inspection of the approved isolated development project confirmed audit-table RLS policies and the monitored-record audit foreign key. This metadata inspection is not an authenticated integration test.
- An existing development Manager session loaded the Audit History page and displayed events. This does not verify monitored-record audit events, filters, Member access or cross-Workspace denial; further browser checks were interrupted by user activity.
- The outstanding tracked and untracked changes were reviewed, including the recursive migration, tests and CSS. Findings and migration limitations are listed below.
- Folder moves now preserve a selected parent, selected descendants and their documents; 14 focused Explorer tests passed.
- Both audit sources use ID-based cursor pagination. Regression tests verify that pre-existing events remain present and are not duplicated when events are inserted between pages. Events inserted behind the cursor may require Refresh; these requests do not provide a database snapshot.
- The omitted tests are in the standard suite: 355 tests passed. TypeScript, lint and build passed.
- A development Manager session received a Workspace access-denied response when requesting the other fictional Workspace's monitored-record audit endpoint. Further authenticated checks were interrupted by user activity. A read-only development database role check was not executed: the CLI rejected the required `SET ROLE` under its read-only guard.
- A subsequent scan of 45 changed files found no common credential signatures or obvious temporary filenames. The recursive migration hash matches the previously approved development migration. This does not prove the worktree is secret-free or establish production rollback safety.
- Read-only inspection of the isolated development project verified active fictional Manager and Member memberships in Test Company Workspace, an active isolated Member in Test Project Workspace, and a fictional Administrator with no active Workspace memberships.
- In the signed-in fictional Member's external development browser, the previously created fictional nested folder and document were visible. Requests to the other fictional Workspace's documents, monitored-record audit and download endpoints returned Workspace access-denied messages. HTTP status codes were not inspected.
- In the owner-confirmed isolated Member session, requests for the other fictional Workspace's documents and both audit sources returned Workspace access-denied messages. Requesting the known other-Workspace version under the isolated Member's own Workspace returned "Document version unavailable." HTTP status codes were not inspected.
- The owner-confirmed fictional Administrator session showed that operational Workspace access was not assigned; document-list and known-version download requests for Test Company Workspace returned Workspace access-denied messages. HTTP status codes were not inspected.
- The fictional Manager opened the existing nested fictional folder and saw its document. Requests for the other fictional Workspace's documents and document audit returned Workspace access-denied messages. The Manager's own monitored-record audit endpoint returned three events from the isolated development database. HTTP status codes were not inspected.
- An anonymous public-object URL request for the known fictional version returned HTTP 400 with a `NoSuchBucket` response; without an API key this does not establish authenticated storage RLS isolation.
- Direct Storage RLS and folder/document permission suites passed against an isolated disposable local Supabase stack after all Phase 4 migrations were applied locally. The suites verified private bucket configuration, Manager/Member visibility, direct storage upload denial, cross-Workspace document/object denial, guessed or cross-Workspace folder operations, inactive-membership denial, and Administrator-without-membership denial.
- `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run test:unit` and the two isolated document/recycle SQL suites passed in the final Phase 4 review.

## Outstanding

- Final browser acceptance may verify Reports filters and Audit History presentation; the isolated database and route security checks have passed.
- Optional browser-only checks remain: duplicate review, upload retry/recovery, folder upload, drag-and-drop and paste. These do not indicate a confirmed security blocker.
- Audit settings remain unimplemented. Browser-local work is not a shared or server-enforced confidentiality boundary.
- The recursive migration's lock impact on production-sized tables and rollback procedure remain unverified.
- Audit pagination is not a transactionally consistent snapshot. New events inserted behind a cursor during a load may not appear until Refresh.

## Phase 5 implementation prerequisites

1. Secure server-backed My Work with current-user, creator-only and Manager administration rules.
2. Server-backed checklists with Workspace-scoped persistence and history.
3. Server-backed recurring tasks and occurrence records.
4. Optional Owner and Responsible Person fields.
5. Zero, one or multiple active responsible people per task.
6. Creator and Workspace Manager assignment authority with Member permissions unchanged.
7. Workspace-scoped RLS, API and Storage isolation.
8. Data reconciliation/migration for browser-local prototypes and existing task history.
9. Recurring automation with idempotent occurrence generation.
10. Reminder generation, delivery retry tracking and safe failure reporting.

Preserve the existing compact Windows-style Documents, Records, Work and Assignment interfaces; do not redesign working modules unless server integration requires it.

## Deferred Phase 5 requirements

- Server-backed, Workspace-scoped checklists and recurring work, preserving history, recurrence and completion rules.
- Optional owner and zero, one or multiple responsible active Workspace members; support later additions and removals.
- Unassigned work is visible only to its creator. A Manager cannot administer another user's unassigned item until it is shared.
- The creator or a Workspace Manager may change assignments on work they can access. Company assignment authority remains Manager-only.
- Enforce membership and isolation server-side. Preserve existing browser-local work separately unless a safe migration is explicitly designed.
