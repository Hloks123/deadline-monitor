-- Additive Development-only migration. Do not apply until reviewed and approved.
-- Requires the existing organisation_tasks composite key from Phase 5.
CREATE TABLE public.organisation_personal_task_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  user_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  next_reminder_at timestamptz NOT NULL,
  timezone text NOT NULL DEFAULT 'Africa/Johannesburg' CHECK (length(timezone) BETWEEN 1 AND 100),
  repeat_rule text NOT NULL DEFAULT 'once' CHECK (repeat_rule IN ('once','daily','weekly','monthly')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','stopped','deleted')),
  last_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, task_id, user_id, id),
  FOREIGN KEY (organisation_id, task_id) REFERENCES public.organisation_tasks (organisation_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, user_id) REFERENCES public.organisation_memberships (organisation_id,user_id) ON DELETE CASCADE
);
CREATE INDEX personal_reminders_due_idx ON public.organisation_personal_task_reminders (next_reminder_at) WHERE status = 'active';
CREATE INDEX personal_reminders_owner_idx ON public.organisation_personal_task_reminders (organisation_id,user_id,task_id);
ALTER TABLE public.organisation_personal_task_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organisation_personal_task_reminders FROM anon, authenticated;
-- Private service-role access only. The existing automatic reminder tables and processor are unchanged.
