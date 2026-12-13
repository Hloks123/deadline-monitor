-- Additive Development review only. Do not apply remotely without approval.
BEGIN;

ALTER TABLE public.organisation_task_notifications
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

ALTER TABLE public.organisation_task_reminder_preferences
  ADD COLUMN IF NOT EXISTS task_assignments_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS manager_reviews_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS comments_mentions_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS work_tracker_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS personal_reminders_enabled boolean NOT NULL DEFAULT true;

GRANT SELECT ON TABLE
  public.responsible_people,
  public.workspace_invitations
TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.organisation_task_voice_notes,
  public.organisation_personal_task_reminders,
  public.organisation_personal_reminder_deliveries
TO service_role;

COMMIT;
