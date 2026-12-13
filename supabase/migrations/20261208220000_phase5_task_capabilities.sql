CREATE UNIQUE INDEX organisation_tasks_workspace_identity
  ON public.organisation_tasks (organisation_id, id);

ALTER TABLE public.organisation_tasks
  ADD COLUMN requires_completion_evidence boolean NOT NULL DEFAULT false,
  ADD COLUMN voice_note_path text,
  ADD COLUMN voice_note_name text,
  ADD COLUMN voice_note_content_type text,
  ADD COLUMN voice_note_size bigint,
  ADD CONSTRAINT organisation_tasks_voice_note_fields_check CHECK (
    (voice_note_path IS NULL AND voice_note_name IS NULL
      AND voice_note_content_type IS NULL AND voice_note_size IS NULL)
    OR
    (voice_note_path IS NOT NULL
      AND pg_catalog.char_length(voice_note_path)
        > pg_catalog.char_length(organisation_id::text || '/voice/')
      AND voice_note_name IS NOT NULL
      AND pg_catalog.char_length(pg_catalog.btrim(voice_note_name))
        BETWEEN 1 AND 255
      AND voice_note_content_type IS NOT NULL
      AND voice_note_content_type IN (
        'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav'
      )
      AND voice_note_size IS NOT NULL
      AND voice_note_size BETWEEN 1 AND 15728640
      AND voice_note_path LIKE organisation_id::text || '/voice/%')
  );

ALTER TABLE public.organisations
  ADD COLUMN branding_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD CONSTRAINT organisations_branding_settings_object_check
    CHECK (pg_catalog.jsonb_typeof(branding_settings) = 'object'),
  ADD CONSTRAINT organisations_branding_settings_color_check CHECK (
    (NOT (branding_settings ? 'primaryColor')
      OR (branding_settings ->> 'primaryColor') ~ '^#[0-9A-Fa-f]{6}$')
    AND
    (NOT (branding_settings ? 'accentColor')
      OR (branding_settings ->> 'accentColor') ~ '^#[0-9A-Fa-f]{6}$')
  ),
  ADD CONSTRAINT organisations_branding_logo_path_check CHECK (
    NOT (branding_settings ? 'logoStoragePath')
    OR (branding_settings ->> 'logoStoragePath')
      LIKE id::text || '/branding/%'
  );

CREATE TABLE public.organisation_task_proof_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  submitted_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted', 'approved', 'rejected')),
  rejection_reason text NOT NULL DEFAULT ''
    CHECK (length(rejection_reason) <= 1000),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, task_id, id),
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, submitted_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id)
    ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, reviewed_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id)
    ON DELETE RESTRICT,
  CHECK (
    (status = 'submitted' AND reviewed_by IS NULL
      AND reviewed_at IS NULL AND rejection_reason = '')
    OR
    (status = 'approved' AND reviewed_by IS NOT NULL
      AND reviewed_at IS NOT NULL AND rejection_reason = '')
    OR
    (status = 'rejected' AND reviewed_by IS NOT NULL
      AND reviewed_at IS NOT NULL AND length(btrim(rejection_reason)) > 0)
  )
);

CREATE INDEX organisation_task_proof_submissions_task_idx
  ON public.organisation_task_proof_submissions
    (organisation_id, task_id, created_at DESC);

CREATE UNIQUE INDEX organisation_task_one_pending_proof_submission
  ON public.organisation_task_proof_submissions (organisation_id, task_id)
  WHERE status = 'submitted';

CREATE TABLE public.organisation_task_proof_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  submission_id uuid NOT NULL,
  uploaded_by uuid NOT NULL,
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL CHECK (length(btrim(file_name)) BETWEEN 1 AND 255),
  content_type text NOT NULL CHECK (content_type IN (
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/jpeg', 'image/png', 'image/gif', 'image/webp'
  )),
  file_size bigint NOT NULL CHECK (file_size BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, task_id, submission_id)
    REFERENCES public.organisation_task_proof_submissions
      (organisation_id, task_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, uploaded_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id)
    ON DELETE RESTRICT,
  CHECK (
    storage_path = organisation_id::text || '/' || task_id::text || '/'
      || submission_id::text || '/' || id::text
  )
);

CREATE INDEX organisation_task_proof_files_submission_idx
  ON public.organisation_task_proof_files
    (organisation_id, task_id, submission_id);

CREATE TABLE public.organisation_task_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN (
    'task_assigned', 'task_updated', 'assignment_rejected',
    'proof_submitted', 'proof_approved', 'proof_rejected',
    'task_reminder', 'task_overdue'
  )),
  event_key text NOT NULL CHECK (length(btrim(event_key)) BETWEEN 1 AND 200),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  message text NOT NULL DEFAULT '' CHECK (length(message) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (organisation_id, task_id, recipient_id, event_key),
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, recipient_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX organisation_task_notifications_recipient_idx
  ON public.organisation_task_notifications
    (organisation_id, recipient_id, created_at DESC);

CREATE TABLE public.organisation_task_reminder_preferences (
  organisation_id uuid NOT NULL,
  user_id uuid NOT NULL,
  reminders_enabled boolean NOT NULL DEFAULT true,
  overdue_enabled boolean NOT NULL DEFAULT true,
  reminder_time time NOT NULL DEFAULT '09:00',
  timezone text NOT NULL DEFAULT 'Africa/Johannesburg'
    CHECK (length(btrim(timezone)) BETWEEN 1 AND 100),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, user_id),
  FOREIGN KEY (organisation_id, user_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id)
    ON DELETE CASCADE
);

CREATE TRIGGER organisation_task_reminder_preferences_set_updated_at
  BEFORE UPDATE ON public.organisation_task_reminder_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.organisation_task_proof_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_proof_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_reminder_preferences ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.organisation_task_proof_submissions,
  public.organisation_task_proof_files,
  public.organisation_task_notifications,
  public.organisation_task_reminder_preferences
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.organisation_task_proof_submissions,
  public.organisation_task_proof_files,
  public.organisation_task_notifications,
  public.organisation_task_reminder_preferences
TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES (
  'workspace-task-attachments',
  'workspace-task-attachments',
  false,
  26214400
)
ON CONFLICT (id) DO NOTHING;

DO $bucket_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM storage.buckets
    WHERE id = 'workspace-task-attachments'
      AND name = 'workspace-task-attachments'
      AND public = false
      AND file_size_limit = 26214400
  ) THEN
    RAISE EXCEPTION 'Task attachment bucket already exists with incompatible settings'
      USING ERRCODE = '55000';
  END IF;
END;
$bucket_check$;

CREATE FUNCTION public.enforce_task_proof_approval()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.requires_completion_evidence
    AND NEW.status = 'completed'
    AND OLD.status <> 'completed'
    AND NOT EXISTS (
      SELECT 1
      FROM public.organisation_task_proof_submissions AS submission
      WHERE submission.organisation_id = NEW.organisation_id
        AND submission.task_id = NEW.id
        AND submission.status = 'approved'
    )
  THEN
    RAISE EXCEPTION 'task proof must be approved before completion'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_task_proof_approval()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER organisation_tasks_require_approved_proof
  BEFORE UPDATE OF status ON public.organisation_tasks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_task_proof_approval();

CREATE FUNCTION public.notify_organisation_task_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE event_time text;
BEGIN
  event_time := pg_catalog.to_char(
    NEW.updated_at AT TIME ZONE 'UTC',
    'YYYYMMDDHH24MISS.US'
  );

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.organisation_task_notifications (
      organisation_id, task_id, recipient_id, kind, event_key, title, message
    )
    VALUES (
      NEW.organisation_id, NEW.id, NEW.assigned_to, 'task_assigned',
      'task-assigned:' || NEW.id::text, 'New task assigned',
      'A Workspace Manager assigned you a task.'
    )
    ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
    RETURN NEW;
  END IF;

  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    INSERT INTO public.organisation_task_notifications (
      organisation_id, task_id, recipient_id, kind, event_key, title, message
    )
    VALUES (
      NEW.organisation_id, NEW.id, NEW.assigned_to, 'task_assigned',
      'task-reassigned:' || event_time, 'Task assigned to you',
      'A Workspace Manager assigned you a task.'
    )
    ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
  ELSIF NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.organisation_task_notifications (
      organisation_id, task_id, recipient_id, kind, event_key, title, message
    )
    VALUES (
      NEW.organisation_id, NEW.id, NEW.created_by, 'assignment_rejected',
      'assignment-rejected:' || event_time, 'Task assignment rejected',
      pg_catalog.left(coalesce(NEW.response_note, ''), 1000)
    )
    ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
  ELSIF (
    NEW.title IS DISTINCT FROM OLD.title
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.due_date IS DISTINCT FROM OLD.due_date
    OR NEW.priority IS DISTINCT FROM OLD.priority
  ) THEN
    INSERT INTO public.organisation_task_notifications (
      organisation_id, task_id, recipient_id, kind, event_key, title, message
    )
    VALUES (
      NEW.organisation_id, NEW.id, NEW.assigned_to, 'task_updated',
      'task-updated:' || event_time, 'Task updated',
      'A Workspace Manager updated your task.'
    )
    ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_organisation_task_change()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER organisation_tasks_notify_changes
  AFTER INSERT OR UPDATE ON public.organisation_tasks
  FOR EACH ROW EXECUTE FUNCTION public.notify_organisation_task_change();

CREATE FUNCTION public.review_organisation_task_proof(
  target_workspace uuid,
  actor uuid,
  target_task uuid,
  target_submission uuid,
  decision text,
  decision_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  task_row public.organisation_tasks%ROWTYPE;
  submission_row public.organisation_task_proof_submissions%ROWTYPE;
  clean_reason text := pg_catalog.btrim(coalesce(decision_reason, ''));
BEGIN
  IF decision IS NULL
    OR decision NOT IN ('approved', 'rejected')
    OR pg_catalog.length(clean_reason) > 1000
    OR (decision = 'rejected' AND clean_reason = '')
  THEN
    RAISE EXCEPTION 'invalid proof review decision'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    JOIN public.organisation_memberships AS membership
      ON membership.user_id = profile.id
    JOIN public.organisations AS organisation
      ON organisation.id = membership.organisation_id
    WHERE profile.id = actor
      AND profile.active
      AND membership.organisation_id = target_workspace
      AND membership.active
      AND membership.role = 'client_administrator'
      AND organisation.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Workspace Manager access required'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO task_row
  FROM public.organisation_tasks
  WHERE organisation_id = target_workspace
    AND id = target_task
    AND created_by = actor
    AND requires_completion_evidence
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'task not found or not reviewable'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO submission_row
  FROM public.organisation_task_proof_submissions
  WHERE organisation_id = target_workspace
    AND task_id = target_task
    AND id = target_submission
    AND status = 'submitted'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'proof submission is not awaiting review'
      USING ERRCODE = '40001';
  END IF;

  IF decision = 'approved'
    AND task_row.status NOT IN ('accepted', 'in_progress')
  THEN
    RAISE EXCEPTION 'task is not eligible for completion'
      USING ERRCODE = '40001';
  END IF;

  UPDATE public.organisation_task_proof_submissions
  SET status = decision,
      rejection_reason = CASE WHEN decision = 'rejected' THEN clean_reason ELSE '' END,
      reviewed_by = actor,
      reviewed_at = now()
  WHERE organisation_id = target_workspace
    AND task_id = target_task
    AND id = target_submission;

  IF decision = 'approved' THEN
    UPDATE public.organisation_tasks
    SET status = 'completed'
    WHERE organisation_id = target_workspace
      AND id = target_task;
  END IF;

  INSERT INTO public.organisation_task_notifications (
    organisation_id, task_id, recipient_id, kind, event_key, title, message
  )
  VALUES (
    target_workspace,
    target_task,
    submission_row.submitted_by,
    CASE WHEN decision = 'approved' THEN 'proof_approved' ELSE 'proof_rejected' END,
    'proof-' || decision || ':' || target_submission::text,
    CASE WHEN decision = 'approved' THEN 'Completion proof approved' ELSE 'Completion proof rejected' END,
    CASE WHEN decision = 'rejected' THEN clean_reason ELSE 'Your task was marked completed.' END
  )
  ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;

  RETURN pg_catalog.jsonb_build_object(
    'taskId', task_row.id,
    'taskStatus', CASE WHEN decision = 'approved' THEN 'completed' ELSE task_row.status END,
    'submissionId', target_submission,
    'status', decision
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_organisation_task_proof(
  uuid, uuid, uuid, uuid, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_organisation_task_proof(
  uuid, uuid, uuid, uuid, text, text
) TO service_role;

CREATE FUNCTION public.register_organisation_task_proof(
  target_workspace uuid,
  actor uuid,
  target_task uuid,
  target_submission uuid,
  submitted_files jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  task_row public.organisation_tasks%ROWTYPE;
  file_entry jsonb;
  files_count integer := 0;
BEGIN
  IF submitted_files IS NULL
    OR pg_catalog.jsonb_typeof(submitted_files) <> 'array'
  THEN
    RAISE EXCEPTION 'invalid proof files'
      USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.jsonb_array_length(submitted_files) < 1
    OR pg_catalog.jsonb_array_length(submitted_files) > 5
  THEN
    RAISE EXCEPTION 'invalid proof files'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    JOIN public.organisation_memberships AS membership
      ON membership.user_id = profile.id
    JOIN public.organisations AS organisation
      ON organisation.id = membership.organisation_id
    WHERE profile.id = actor
      AND profile.active
      AND membership.organisation_id = target_workspace
      AND membership.active
      AND membership.role = 'client_user'
      AND organisation.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Workspace Member access required'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO task_row
  FROM public.organisation_tasks
  WHERE organisation_id = target_workspace
    AND id = target_task
    AND assigned_to = actor
    AND requires_completion_evidence
    AND status IN ('accepted', 'in_progress')
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'task not found or not eligible for proof'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organisation_task_proof_submissions AS submission
    WHERE submission.organisation_id = target_workspace
      AND submission.task_id = target_task
      AND submission.status IN ('submitted', 'approved')
  ) THEN
    RAISE EXCEPTION 'proof is already awaiting review or approved'
      USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.organisation_task_proof_submissions (
    id, organisation_id, task_id, submitted_by
  )
  VALUES (target_submission, target_workspace, target_task, actor);

  FOR file_entry IN
    SELECT item.value FROM pg_catalog.jsonb_array_elements(submitted_files) AS item(value)
  LOOP
    IF pg_catalog.jsonb_typeof(file_entry) <> 'object'
      OR COALESCE(file_entry ->> 'id', '') !~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      OR COALESCE(file_entry ->> 'fileName', '') = ''
      OR COALESCE(file_entry ->> 'contentType', '') NOT IN (
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'image/jpeg', 'image/png', 'image/gif', 'image/webp'
      )
      OR COALESCE((file_entry ->> 'fileSize')::bigint, 0) NOT BETWEEN 1 AND 10485760
      OR COALESCE(file_entry ->> 'sha256', '') !~ '^[0-9a-f]{64}$'
    THEN
      RAISE EXCEPTION 'invalid proof file metadata'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.organisation_task_proof_files (
      id, organisation_id, task_id, submission_id, uploaded_by,
      storage_path, file_name, content_type, file_size, sha256
    )
    VALUES (
      (file_entry ->> 'id')::uuid,
      target_workspace,
      target_task,
      target_submission,
      actor,
      target_workspace::text || '/' || target_task::text || '/'
        || target_submission::text || '/' || (file_entry ->> 'id'),
      pg_catalog.left(file_entry ->> 'fileName', 255),
      file_entry ->> 'contentType',
      (file_entry ->> 'fileSize')::bigint,
      file_entry ->> 'sha256'
    );
    files_count := files_count + 1;
  END LOOP;

  IF files_count = 0 THEN
    RAISE EXCEPTION 'proof submission requires at least one file'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.organisation_task_notifications (
    organisation_id, task_id, recipient_id, kind, event_key, title, message
  )
  VALUES (
    target_workspace, target_task, task_row.created_by, 'proof_submitted',
    'proof-submitted:' || target_submission::text,
    'Task proof submitted for review',
    'A Member submitted completion evidence for your task.'
  )
  ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;

  RETURN pg_catalog.jsonb_build_object(
    'submissionId', target_submission,
    'fileCount', files_count,
    'status', 'submitted'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_organisation_task_proof(
  uuid, uuid, uuid, uuid, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_organisation_task_proof(
  uuid, uuid, uuid, uuid, jsonb
) TO service_role;

CREATE FUNCTION public.process_organisation_task_reminders(target_at timestamptz)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  task_row record;
  member_preferences record;
  manager_preferences record;
  target_local timestamp without time zone;
  target_date date;
  days_before integer;
  created_count integer := 0;
  affected_count integer;
BEGIN
  IF target_at IS NULL THEN
    RAISE EXCEPTION 'target timestamp is required' USING ERRCODE = '22023';
  END IF;

  FOR task_row IN
    SELECT task.*
    FROM public.organisation_tasks AS task
    WHERE task.due_date IS NOT NULL
      AND task.status NOT IN ('completed', 'rejected')
      AND task.due_date <= (target_at AT TIME ZONE 'UTC')::date + 4
  LOOP
    SELECT COALESCE(preferences.reminders_enabled, true) AS reminders_enabled,
      COALESCE(preferences.overdue_enabled, true) AS overdue_enabled,
      COALESCE(preferences.reminder_time, '09:00'::time) AS reminder_time,
      COALESCE(preferences.timezone, 'Africa/Johannesburg') AS timezone
    INTO member_preferences
    FROM (SELECT 1) AS defaults
    LEFT JOIN public.organisation_task_reminder_preferences AS preferences
      ON preferences.organisation_id = task_row.organisation_id
      AND preferences.user_id = task_row.assigned_to;

    target_local := target_at AT TIME ZONE member_preferences.timezone;
    target_date := target_local::date;
    days_before := task_row.due_date - target_date;

    IF target_local::time >= member_preferences.reminder_time
      AND target_date < task_row.due_date
      AND member_preferences.reminders_enabled
      AND (
        (task_row.priority = 'high' AND days_before IN (1, 3))
        OR (task_row.priority = 'medium' AND days_before = 1)
      )
    THEN
      INSERT INTO public.organisation_task_notifications (
        organisation_id, task_id, recipient_id, kind, event_key, title, message
      )
      VALUES (
        task_row.organisation_id, task_row.id, task_row.assigned_to,
        'task_reminder',
        'reminder:' || task_row.due_date::text || ':' || days_before::text,
        'Task deadline approaching',
        'A task assigned to you is due soon.'
      )
      ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
      GET DIAGNOSTICS affected_count = ROW_COUNT;
      created_count := created_count + affected_count;
    ELSIF target_local::time >= member_preferences.reminder_time
      AND target_date = task_row.due_date
      AND member_preferences.reminders_enabled
    THEN
      INSERT INTO public.organisation_task_notifications (
        organisation_id, task_id, recipient_id, kind, event_key, title, message
      )
      VALUES (
        task_row.organisation_id, task_row.id, task_row.assigned_to,
        'task_reminder',
        'reminder:' || task_row.due_date::text || ':0',
        'Task due today',
        'A task assigned to you is due today.'
      )
      ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
      GET DIAGNOSTICS affected_count = ROW_COUNT;
      created_count := created_count + affected_count;
    ELSIF target_date > task_row.due_date THEN
      IF target_local::time >= member_preferences.reminder_time
        AND member_preferences.overdue_enabled
      THEN
        INSERT INTO public.organisation_task_notifications (
          organisation_id, task_id, recipient_id, kind, event_key, title, message
        )
        VALUES (
          task_row.organisation_id, task_row.id, task_row.assigned_to,
          'task_overdue',
          'overdue:' || target_date::text,
          'Task is overdue',
          'A task assigned to you is overdue.'
        )
        ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
        GET DIAGNOSTICS affected_count = ROW_COUNT;
        created_count := created_count + affected_count;
      END IF;
      SELECT COALESCE(preferences.overdue_enabled, true) AS overdue_enabled,
        COALESCE(preferences.reminder_time, '09:00'::time) AS reminder_time,
        COALESCE(preferences.timezone, 'Africa/Johannesburg') AS timezone
      INTO manager_preferences
      FROM (SELECT 1) AS defaults
      LEFT JOIN public.organisation_task_reminder_preferences AS preferences
        ON preferences.organisation_id = task_row.organisation_id
        AND preferences.user_id = task_row.created_by;
      target_local := target_at AT TIME ZONE manager_preferences.timezone;
      IF target_local::date > task_row.due_date
        AND target_local::time >= manager_preferences.reminder_time
        AND manager_preferences.overdue_enabled
      THEN
      INSERT INTO public.organisation_task_notifications (
        organisation_id, task_id, recipient_id, kind, event_key, title, message
      )
      VALUES (
        task_row.organisation_id, task_row.id, task_row.created_by,
        'task_overdue',
        'manager-overdue:' || target_local::date::text,
        'Task is overdue',
        'A task assigned by you is overdue.'
      )
      ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
      GET DIAGNOSTICS affected_count = ROW_COUNT;
      created_count := created_count + affected_count;
      END IF;
    END IF;
  END LOOP;
  RETURN created_count;
END;
$$;

REVOKE ALL ON FUNCTION public.process_organisation_task_reminders(timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_organisation_task_reminders(timestamptz)
  TO service_role;
