# Phase 5 task capabilities

The server-backed task, proof, voice-note, notification, reminder, and payslip APIs use:

```env
NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED=true
```

For local Development, this umbrella flag is enabled only after the Development migration history and schema were verified. Workspace branding and report branding no longer depend on this flag; their APIs still require existing authenticated Workspace authorization. Regression tests cover branding and reports with this flag set to `false`. The Development runtime settings are local in `.env.local`; no deployment or Production settings were changed.

The expanded task statuses, priority-based reminder lifecycle, reminder audit fields, quiet-hours settings, and re-enable action are separately gated by:

```env
NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED=true
```

This flag is enabled in the local Development runtime after `20261209132000_task_reminder_lifecycle.sql` was applied and verified on project `hcphsbandxcldjpyxxod`. The first reminder is delivered at its configured notification time. Repetition is High every 5 minutes, Medium hourly and Low every 5 hours; opening pauses repetition, and Snooze resumes it after 15 minutes, 1 hour or 5 hours. Stop disables repetition; completion or cancellation ends reminders. Reminders remain in-app with a gentle message tone. No browser push, external delivery service or hosted scheduler is activated.

The reminder processor is exposed as `POST /api/cron/task-reminders`. It is not scheduled. Do not configure an external scheduler without separate authorization.

Task attachments and logos use the private `workspace-task-attachments` bucket. Client access is streamed through Workspace-authorized server routes; authenticated users are not granted direct object access.

The dedicated task workspace (task detail page, independent attachments and My Documents links, checklist items, comments, subtasks, progress, and append-only activity) is separately gated by:

```env
NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED=true
```

`20261209140000_task_workspace.sql` and the dependent document-folder migration are applied to the isolated Development project. The resulting server-only tables have RLS enabled, are not directly selectable by `authenticated`, and are available through the service-role API. The private task attachment bucket is verified. The local Development flag is enabled; no deploy occurred.

Task rows link to `/client/work/tasks/[taskId]`. When the workspace flag is off or its schema is unavailable, the task page shows safe existing task details and disables workspace-only actions. Existing task edit/status APIs keep their current authorization checks. Members can work only on tasks assigned to them; task-detail editing and reassignment remain restricted to the creating Workspace Manager.

Task document-folder linking is separately gated by:

```env
NEXT_PUBLIC_PHASE5_TASK_DOCUMENT_FOLDERS_ENABLED=true
```

The migration adds a Workspace-scoped folder reference without moving or copying existing documents. Existing private attachments remain unchanged.

Multiple task checklist packages are gated separately by
`PHASE5_TASK_CHECKLIST_PACKAGES_ENABLED=true` (server) and
`NEXT_PUBLIC_PHASE5_TASK_CHECKLIST_PACKAGES_ENABLED=true` (client). Verify
`20261209180000_task_checklist_packages.sql` and the follow-up
`20261209181000_work_tracker_atomic_creation_and_checklist_step_comments.sql`
before enabling them. Both server and client flags are enabled locally after
the schema was verified. Each checklist has a required target date; each step
has a required deadline, optional private attachments, step comments, and
append-only completion/reopen history. Excel, Word, PDF, and Print remain in
the task's Checklist section.

## Development activation and legacy browser data

The eight outstanding migrations from `20261209131000` through
`20261209181000` were applied after local restore validation;
`20261209130000` was already present. The local Development runtime enables
the existing per-feature flags for My Work, task workspace/documents, Work
Tracker, checklist enhancements/packages, and reminder lifecycle. Broad
capability gating remains only for task APIs that depend on it, not branding.

My Work and Work Tracker show a scoped inventory of legacy browser schedules,
occurrences, trackers, and checklist items, with an explicit JSON archive
download. The inventory includes source Workspace and signed-in user IDs and
does not write or delete browser storage. There is no automatic import:
owner/contact identity ambiguities remain a manual reconciliation requirement.
Store the archive securely and reconcile it before any future import.
