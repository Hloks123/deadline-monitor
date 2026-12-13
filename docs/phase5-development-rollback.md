# Phase 5 Development rollback guidance

The eight outstanding migrations from `20261209131000` through
`20261209181000` were applied to the explicitly designated Development
project; `20261209130000` was already applied. The existing per-feature flags
are enabled only in the local `.env.local` Development runtime. No deployment
or Production settings were changed.

## Safe deactivation

1. Disable the relevant server and client feature flags in the local
   Development runtime and restart it.
2. Confirm affected pages and APIs show the existing disabled state.
3. Keep the additive schema and private objects in place while investigating;
   disabling code paths does not delete tracker, checklist, history, or file
   data.
4. Before any schema rollback, export and reconcile records created while the
   feature was enabled. Do not drop tables, truncate rows, or remove private
   objects as part of routine rollback.

## Migration order

Apply and verify dependencies before feature flags:

1. `20261208220000_phase5_task_capabilities.sql`
2. `20261209130000_payslip_identity_and_storage_hardening.sql`
3. `20261209131000_recurring_occurrence_generation.sql` and
   `20261209132000_task_reminder_lifecycle.sql` (for task/reminder dependencies).
4. `20261209140000_task_workspace.sql`
5. `20261209150000_task_document_folders.sql`
6. `20261209160000_task_checklist_enhancements.sql`
7. `20261209170000_work_tracker.sql`
8. `20261209180000_task_checklist_packages.sql`
9. `20261209181000_work_tracker_atomic_creation_and_checklist_step_comments.sql`

The last migration adds a service-role-only template creation function, the
service-role delete grant needed to synchronize removed assignments, and a
nullable step reference for checklist comments. It does not update or delete
existing records. The nullable reference preserves earlier checklist-level
comments.

## Schema reversal

There is no automatic destructive down migration. If a rollback is required
after activation, first disable the flags and retain the data-bearing schema.
Only consider reversing empty schema after a verified backup, a query proving
the affected tables contain no user-created rows or dependent private objects,
and separate Development authorization. The saved backup predates this
migration batch and is not a direct rollback for the live Development
database. Do not restore it over the migrated database without explicit
recovery authorization and a reconciliation plan. If a future migration fails,
check its remote history and partial objects before any retry.
