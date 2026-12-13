CREATE TABLE public.organisation_task_workspace_checklists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  target_date date NOT NULL,
  responsible_person_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, task_id, id),
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, created_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, updated_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE public.organisation_task_workspace_checklist_package_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  checklist_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 500),
  instructions text NOT NULL DEFAULT '' CHECK (length(instructions) <= 2000),
  deadline date NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  status text NOT NULL DEFAULT 'Not Started'
    CHECK (status IN ('Not Started', 'In Progress', 'Completed', 'Reopened')),
  completed_at timestamptz,
  reopened_at timestamptz,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, task_id, checklist_id, id),
  UNIQUE (organisation_id, task_id, checklist_id, position),
  FOREIGN KEY (organisation_id, task_id, checklist_id)
    REFERENCES public.organisation_task_workspace_checklists
      (organisation_id, task_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, created_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, updated_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  CHECK (
    (status = 'Completed' AND completed_at IS NOT NULL)
    OR (status <> 'Completed' AND completed_at IS NULL)
  )
);

CREATE TABLE public.organisation_task_workspace_checklist_package_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  checklist_id uuid NOT NULL,
  author_id uuid NOT NULL,
  comment text NOT NULL CHECK (length(btrim(comment)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, task_id, checklist_id)
    REFERENCES public.organisation_task_workspace_checklists
      (organisation_id, task_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, author_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE public.organisation_task_workspace_checklist_package_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  checklist_id uuid NOT NULL,
  step_id uuid,
  uploaded_by uuid NOT NULL,
  file_name text NOT NULL CHECK (length(btrim(file_name)) BETWEEN 1 AND 255),
  content_type text NOT NULL CHECK (content_type IN (
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/jpeg', 'image/png', 'image/gif', 'image/webp'
  )),
  file_size bigint NOT NULL CHECK (file_size BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid,
  FOREIGN KEY (organisation_id, task_id, checklist_id)
    REFERENCES public.organisation_task_workspace_checklists
      (organisation_id, task_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, task_id, checklist_id, step_id)
    REFERENCES public.organisation_task_workspace_checklist_package_steps
      (organisation_id, task_id, checklist_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, uploaded_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, deleted_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  UNIQUE (storage_path),
  CHECK (
    storage_path = organisation_id::text || '/' || task_id::text ||
      '/checklists/' || checklist_id::text || '/' || id::text
  )
);

CREATE TABLE public.organisation_task_workspace_checklist_package_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  checklist_id uuid NOT NULL,
  step_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  previous_status text NOT NULL
    CHECK (previous_status IN ('Not Started', 'In Progress', 'Completed', 'Reopened')),
  new_status text NOT NULL
    CHECK (new_status IN ('Not Started', 'In Progress', 'Completed', 'Reopened')),
  changed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, task_id, checklist_id, step_id)
    REFERENCES public.organisation_task_workspace_checklist_package_steps
      (organisation_id, task_id, checklist_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, actor_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX organisation_task_workspace_checklists_task_idx
  ON public.organisation_task_workspace_checklists (organisation_id, task_id, target_date, created_at);
CREATE INDEX organisation_task_workspace_checklist_package_steps_idx
  ON public.organisation_task_workspace_checklist_package_steps
    (organisation_id, task_id, checklist_id, position);
CREATE INDEX organisation_task_workspace_checklist_package_comments_idx
  ON public.organisation_task_workspace_checklist_package_comments
    (organisation_id, task_id, checklist_id, created_at);
CREATE INDEX organisation_task_workspace_checklist_package_attachments_idx
  ON public.organisation_task_workspace_checklist_package_attachments
    (organisation_id, task_id, checklist_id, created_at)
  WHERE deleted_at IS NULL;
CREATE INDEX organisation_task_workspace_checklist_package_history_idx
  ON public.organisation_task_workspace_checklist_package_history
    (organisation_id, task_id, checklist_id, step_id, changed_at DESC);

CREATE TRIGGER organisation_task_workspace_checklists_set_updated_at
  BEFORE UPDATE ON public.organisation_task_workspace_checklists
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER organisation_task_workspace_checklist_package_steps_set_updated_at
  BEFORE UPDATE ON public.organisation_task_workspace_checklist_package_steps
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE FUNCTION public.record_task_checklist_package_status_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.organisation_task_workspace_checklist_package_history (
      organisation_id, task_id, checklist_id, step_id, actor_id,
      previous_status, new_status
    )
    VALUES (
      NEW.organisation_id, NEW.task_id, NEW.checklist_id, NEW.id, NEW.updated_by,
      OLD.status, NEW.status
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organisation_task_workspace_checklist_package_status_history
  AFTER UPDATE OF status ON public.organisation_task_workspace_checklist_package_steps
  FOR EACH ROW EXECUTE FUNCTION public.record_task_checklist_package_status_change();

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'organisation_task_workspace_checklists',
    'organisation_task_workspace_checklist_package_steps',
    'organisation_task_workspace_checklist_package_comments',
    'organisation_task_workspace_checklist_package_attachments',
    'organisation_task_workspace_checklist_package_history'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated',
      table_name
    );
  END LOOP;
END;
$$;

GRANT SELECT, INSERT, UPDATE ON
  public.organisation_task_workspace_checklists,
  public.organisation_task_workspace_checklist_package_steps,
  public.organisation_task_workspace_checklist_package_attachments
TO service_role;
GRANT SELECT, INSERT ON
  public.organisation_task_workspace_checklist_package_comments,
  public.organisation_task_workspace_checklist_package_history
TO service_role;
REVOKE ALL ON FUNCTION public.record_task_checklist_package_status_change()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_task_checklist_package_status_change()
  TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'workspace-task-attachments'
      AND name = 'workspace-task-attachments'
      AND public = false
  ) THEN
    RAISE EXCEPTION 'Private workspace task attachment bucket is unavailable';
  END IF;
END;
$$;

COMMENT ON TABLE public.organisation_task_workspace_checklist_package_history IS
  'Append-only completion and reopen history for task checklist package steps.';
