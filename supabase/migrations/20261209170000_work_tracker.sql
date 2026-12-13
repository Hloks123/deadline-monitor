CREATE TABLE IF NOT EXISTS public.organisation_work_trackers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text,
  period_type text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  owner_id uuid,
  status text NOT NULL DEFAULT 'Active'
    CHECK (status IN ('Draft', 'Active', 'Completed', 'Archived')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  FOREIGN KEY (organisation_id, owner_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, created_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  CHECK (start_date <= end_date)
);

CREATE TABLE IF NOT EXISTS public.organisation_work_tracker_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  tracker_id uuid NOT NULL,
  action_number text,
  workstream text,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 500),
  original_timing text,
  target_date date,
  target_time time,
  priority text NOT NULL DEFAULT 'None'
    CHECK (priority IN ('High', 'Medium', 'Low', 'None')),
  status text NOT NULL DEFAULT 'Not Started'
    CHECK (status IN ('Not Started', 'In Progress', 'Waiting', 'On Hold', 'Under Review', 'Awaiting Confirmation', 'Completed', 'Skipped', 'Blocked', 'Overdue', 'Carry Forward')),
  progress_percent smallint NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  date_assigned date,
  actual_completion date,
  last_updated timestamptz NOT NULL DEFAULT now(),
  linked_task_id uuid,
  document_folder_id uuid,
  document_link text,
  dependencies_notes text,
  next_action text,
  review_required boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  FOREIGN KEY (organisation_id, tracker_id)
    REFERENCES public.organisation_work_trackers (organisation_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, linked_task_id)
    REFERENCES public.organisation_tasks (organisation_id, id) ON DELETE SET NULL (linked_task_id),
  FOREIGN KEY (organisation_id, document_folder_id)
    REFERENCES public.workspace_document_folders (organisation_id, id) ON DELETE SET NULL (document_folder_id),
  FOREIGN KEY (organisation_id, created_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, updated_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.organisation_work_tracker_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  action_id uuid NOT NULL,
  assigned_user_id uuid NOT NULL,
  role_on_action text NOT NULL DEFAULT 'Contributor'
    CHECK (role_on_action IN ('Lead', 'Contributor', 'Reviewer')),
  assignment_status text NOT NULL DEFAULT 'Not Started'
    CHECK (assignment_status IN ('Not Started', 'In Progress', 'Waiting', 'On Hold', 'Under Review', 'Completed')),
  assigned_date date,
  completed_date date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, action_id)
    REFERENCES public.organisation_work_tracker_actions (organisation_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, assigned_user_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT,
  UNIQUE (organisation_id, action_id, assigned_user_id)
);

CREATE TABLE IF NOT EXISTS public.organisation_work_tracker_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  action_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL,
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, action_id)
    REFERENCES public.organisation_work_tracker_actions (organisation_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, actor_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS organisation_work_tracker_actions_tracker_idx
  ON public.organisation_work_tracker_actions (organisation_id, tracker_id, target_date, status);
CREATE INDEX IF NOT EXISTS organisation_work_tracker_assignments_user_idx
  ON public.organisation_work_tracker_assignments (organisation_id, assigned_user_id, action_id);
CREATE INDEX IF NOT EXISTS organisation_work_tracker_activity_action_idx
  ON public.organisation_work_tracker_activity (organisation_id, action_id, created_at DESC);

ALTER TABLE public.organisation_work_trackers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_work_tracker_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_work_tracker_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_work_tracker_activity ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.organisation_work_trackers,
  public.organisation_work_tracker_actions,
  public.organisation_work_tracker_assignments,
  public.organisation_work_tracker_activity FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.organisation_work_trackers,
  public.organisation_work_tracker_actions,
  public.organisation_work_tracker_assignments TO service_role;
GRANT SELECT, INSERT ON public.organisation_work_tracker_activity TO service_role;
