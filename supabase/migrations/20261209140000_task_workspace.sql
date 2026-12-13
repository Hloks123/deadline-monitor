CREATE UNIQUE INDEX IF NOT EXISTS workspace_document_versions_workspace_document_id_id
  ON public.workspace_document_versions (organisation_id, document_id, id);

ALTER TABLE public.organisation_tasks
  ADD COLUMN parent_task_id uuid,
  ADD COLUMN progress_percent smallint NOT NULL DEFAULT 0
    CHECK (progress_percent BETWEEN 0 AND 100),
  ADD CONSTRAINT organisation_tasks_parent_not_self_check
    CHECK (parent_task_id IS NULL OR parent_task_id <> id),
  ADD CONSTRAINT organisation_tasks_parent_workspace_fk
    FOREIGN KEY (organisation_id, parent_task_id)
    REFERENCES public.organisation_tasks (organisation_id, id)
    ON DELETE RESTRICT;

CREATE INDEX organisation_tasks_parent_task_idx
  ON public.organisation_tasks (organisation_id, parent_task_id, created_at);

CREATE TABLE public.organisation_task_workspace_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  author_id uuid NOT NULL,
  comment text NOT NULL CHECK (length(btrim(comment)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, author_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  UNIQUE (organisation_id, task_id, id)
);

CREATE INDEX organisation_task_workspace_comments_task_idx
  ON public.organisation_task_workspace_comments (organisation_id, task_id, created_at);

CREATE TABLE public.organisation_task_workspace_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  parent_item_id uuid,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 500),
  is_completed boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, task_id, parent_item_id)
    REFERENCES public.organisation_task_workspace_checklist_items
      (organisation_id, task_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, created_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, updated_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  UNIQUE (organisation_id, task_id, id),
  CHECK (parent_item_id IS NULL OR parent_item_id <> id),
  CHECK ((is_completed AND completed_at IS NOT NULL) OR (NOT is_completed AND completed_at IS NULL))
);

CREATE INDEX organisation_task_workspace_checklist_task_idx
  ON public.organisation_task_workspace_checklist_items
    (organisation_id, task_id, parent_item_id, sort_order, created_at);

CREATE TABLE public.organisation_task_workspace_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'created', 'edited', 'assigned', 'reassigned', 'status_changed',
    'progress_changed', 'document_uploaded', 'document_linked',
    'document_removed', 'checklist_changed', 'comment_added',
    'completed', 'approved', 'rejected', 'proof_submitted', 'voice_note_added'
  )),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 1 AND 500),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, actor_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX organisation_task_workspace_activity_task_idx
  ON public.organisation_task_workspace_activity (organisation_id, task_id, created_at DESC);

CREATE TABLE public.organisation_task_workspace_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  uploaded_by uuid NOT NULL,
  file_name text NOT NULL CHECK (length(btrim(file_name)) BETWEEN 1 AND 255),
  content_type text NOT NULL CHECK (content_type IN (
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/jpeg', 'image/png', 'image/gif', 'image/webp'
  )),
  file_size bigint NOT NULL CHECK (file_size BETWEEN 1 AND 52428800),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text,
  document_id uuid,
  document_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid,
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, uploaded_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, deleted_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, document_id)
    REFERENCES public.workspace_documents (organisation_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, document_id, document_version_id)
    REFERENCES public.workspace_document_versions (organisation_id, document_id, id) ON DELETE RESTRICT,
  UNIQUE (organisation_id, task_id, id),
  CHECK (
    (document_id IS NULL AND document_version_id IS NULL
      AND storage_path IS NOT NULL
      AND storage_path = organisation_id::text || '/' || task_id::text
        || '/attachments/' || id::text)
    OR
    (document_id IS NOT NULL AND document_version_id IS NOT NULL
      AND storage_path IS NULL)
  )
);

CREATE UNIQUE INDEX organisation_task_workspace_attachment_path_idx
  ON public.organisation_task_workspace_attachments (storage_path)
  WHERE storage_path IS NOT NULL;

CREATE UNIQUE INDEX organisation_task_workspace_linked_version_idx
  ON public.organisation_task_workspace_attachments
    (organisation_id, task_id, document_version_id)
  WHERE document_version_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX organisation_task_workspace_attachments_task_idx
  ON public.organisation_task_workspace_attachments
    (organisation_id, task_id, created_at)
  WHERE deleted_at IS NULL;

ALTER TABLE public.organisation_task_workspace_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_workspace_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_workspace_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_workspace_attachments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.organisation_task_workspace_comments,
  public.organisation_task_workspace_checklist_items,
  public.organisation_task_workspace_activity,
  public.organisation_task_workspace_attachments FROM anon, authenticated;

GRANT SELECT, INSERT ON public.organisation_task_workspace_comments TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.organisation_task_workspace_checklist_items,
  public.organisation_task_workspace_attachments TO service_role;
GRANT SELECT, INSERT ON public.organisation_task_workspace_activity TO service_role;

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
