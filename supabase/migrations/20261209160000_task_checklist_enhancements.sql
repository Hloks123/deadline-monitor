ALTER TABLE public.organisation_task_workspace_checklist_items
  ADD COLUMN IF NOT EXISTS target_completion_date date,
  ADD COLUMN IF NOT EXISTS checklist_name text,
  ADD COLUMN IF NOT EXISTS step_instructions text,
  ADD COLUMN IF NOT EXISTS individual_target_date date,
  ADD COLUMN IF NOT EXISTS responsible_person_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Not Started'
    CHECK (status IN (
      'Not Started', 'In Progress', 'Waiting', 'Completed', 'Blocked',
      'Skipped', 'Reopened'
    )),
  ADD COLUMN IF NOT EXISTS progress_percent smallint NOT NULL DEFAULT 0
    CHECK (progress_percent BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS reopened_at timestamptz;

CREATE TABLE IF NOT EXISTS public.organisation_task_workspace_checklist_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  checklist_item_id uuid NOT NULL,
  author_id uuid NOT NULL,
  comment text NOT NULL CHECK (length(btrim(comment)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, task_id, checklist_item_id)
    REFERENCES public.organisation_task_workspace_checklist_items
      (organisation_id, task_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, author_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS organisation_task_workspace_checklist_comments_idx
  ON public.organisation_task_workspace_checklist_comments
    (organisation_id, task_id, checklist_item_id, created_at);

ALTER TABLE public.organisation_task_workspace_checklist_comments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organisation_task_workspace_checklist_comments FROM anon, authenticated;
GRANT SELECT, INSERT ON public.organisation_task_workspace_checklist_comments TO service_role;

CREATE TABLE IF NOT EXISTS public.organisation_task_workspace_checklist_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  checklist_item_id uuid NOT NULL,
  uploaded_by uuid NOT NULL,
  document_id uuid,
  document_version_id uuid,
  storage_path text,
  file_name text NOT NULL,
  content_type text NOT NULL,
  file_size bigint NOT NULL,
  sha256 text,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY (organisation_id, task_id, checklist_item_id)
    REFERENCES public.organisation_task_workspace_checklist_items
      (organisation_id, task_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, uploaded_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS organisation_task_workspace_checklist_attachments_idx
  ON public.organisation_task_workspace_checklist_attachments
    (organisation_id, task_id, checklist_item_id, created_at)
  WHERE deleted_at IS NULL;

ALTER TABLE public.organisation_task_workspace_checklist_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organisation_task_workspace_checklist_attachments FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.organisation_task_workspace_checklist_attachments TO service_role;
