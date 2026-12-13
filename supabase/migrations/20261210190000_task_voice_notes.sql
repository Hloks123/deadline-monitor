-- Additive, Development review only. Do not apply remotely without approval.
ALTER TABLE public.organisation_tasks
ADD CONSTRAINT organisation_tasks_workspace_id_unique
UNIQUE (organisation_id, id);
CREATE TABLE public.organisation_task_voice_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  created_by uuid NOT NULL,
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  content_type text NOT NULL CHECK (content_type IN ('audio/webm','audio/ogg','audio/mp4','audio/wav')),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  storage_path text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY (organisation_id, task_id)
REFERENCES public.organisation_tasks (organisation_id, id)
ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, created_by) REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);
CREATE INDEX organisation_task_voice_notes_task_idx ON public.organisation_task_voice_notes (organisation_id, task_id, created_at DESC);
ALTER TABLE public.organisation_task_voice_notes ENABLE ROW LEVEL SECURITY;
-- Access only through server-authorized service-role handlers. No direct client grants.
REVOKE ALL ON public.organisation_task_voice_notes FROM anon, authenticated;
