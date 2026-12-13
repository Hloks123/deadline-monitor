BEGIN;

CREATE TABLE public.employee_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, name),
  UNIQUE (organisation_id, id)
);

CREATE TABLE public.employee_department_memberships (
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  department_id uuid NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, user_id, department_id),
  FOREIGN KEY (organisation_id, department_id)
    REFERENCES employee_departments(organisation_id, id)
);

CREATE UNIQUE INDEX employee_department_primary_member_unique
  ON public.employee_department_memberships (organisation_id, user_id)
  WHERE is_primary;

CREATE TABLE public.employee_individual_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  assigned_user_id uuid NOT NULL,
  department_id uuid,
  start_date date,
  due_date date,
  measurement_type text NOT NULL
    CHECK (measurement_type IN ('quantity','percentage','milestone','deliverable')),
  target_quantity numeric CHECK (target_quantity IS NULL OR target_quantity >= 0),
  current_quantity numeric CHECK (current_quantity IS NULL OR current_quantity >= 0),
  target_description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started','in_progress','submitted_for_review','completed','cancelled')),
  review_status text NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','approved','clarification_requested','rejected')),
  completion_date date,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  FOREIGN KEY (organisation_id, department_id)
    REFERENCES employee_departments(organisation_id, id)
);

CREATE TABLE public.employee_team_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  team_name text NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  responsible_user_id uuid NOT NULL,
  start_date date,
  due_date date,
  target_deliverable text NOT NULL DEFAULT '',
  progress numeric CHECK (progress IS NULL OR progress BETWEEN 0 AND 100),
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started','in_progress','submitted_for_review','completed','cancelled')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id)
);

CREATE TABLE public.employee_team_target_assignments (
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  target_id uuid NOT NULL,
  assigned_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, target_id, assigned_user_id),
  FOREIGN KEY (organisation_id, target_id)
    REFERENCES employee_team_targets(organisation_id, id)
);

CREATE TABLE public.employee_department_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  department_id uuid NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  responsible_user_id uuid NOT NULL,
  start_date date,
  due_date date,
  target_measurement text NOT NULL DEFAULT '',
  progress numeric CHECK (progress IS NULL OR progress BETWEEN 0 AND 100),
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started','in_progress','submitted_for_review','completed','cancelled')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  FOREIGN KEY (organisation_id, department_id)
    REFERENCES employee_departments(organisation_id, id)
);

CREATE TABLE public.employee_target_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('individual','team','department')),
  target_id uuid NOT NULL,
  submitted_by uuid NOT NULL,
  progress_note text NOT NULL DEFAULT '',
  completed_quantity numeric CHECK (completed_quantity IS NULL OR completed_quantity >= 0),
  completed_milestones integer CHECK (completed_milestones IS NULL OR completed_milestones >= 0),
  evidence_description text NOT NULL DEFAULT '',
  evidence_document_id uuid,
  review_status text NOT NULL DEFAULT 'submitted'
    CHECK (review_status IN ('submitted','approved','clarification_requested','rejected')),
  reviewer_id uuid,
  reviewed_at timestamptz,
  review_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.employee_attendance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  attendance_date date NOT NULL,
  attendance_category text NOT NULL
    CHECK (attendance_category IN ('present','absent','leave','remote','late','half_day')),
  leave_category text,
  recorded_hours numeric CHECK (recorded_hours IS NULL OR recorded_hours >= 0),
  notes text NOT NULL DEFAULT '',
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  UNIQUE (organisation_id, user_id, attendance_date)
);

CREATE TABLE public.employee_attendance_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  attendance_record_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  correction_reason text NOT NULL,
  proposed_category text,
  proposed_leave_category text,
  proposed_hours numeric,
  proposed_notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, attendance_record_id)
    REFERENCES employee_attendance_records(organisation_id, id)
);

CREATE TABLE public.employee_performance_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('individual','team','department')),
  target_id uuid NOT NULL,
  progress_id uuid,
  document_id uuid,
  evidence_description text NOT NULL DEFAULT '',
  uploaded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.employee_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_department_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_individual_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_team_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_team_target_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_department_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_target_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_attendance_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_performance_evidence ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
  public.employee_departments,
  public.employee_department_memberships,
  public.employee_individual_targets,
  public.employee_team_targets,
  public.employee_team_target_assignments,
  public.employee_department_targets,
  public.employee_target_progress,
  public.employee_attendance_records,
  public.employee_attendance_corrections,
  public.employee_performance_evidence
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.employee_departments,
  public.employee_department_memberships,
  public.employee_individual_targets,
  public.employee_team_targets,
  public.employee_team_target_assignments,
  public.employee_department_targets,
  public.employee_target_progress,
  public.employee_attendance_records,
  public.employee_attendance_corrections,
  public.employee_performance_evidence
TO service_role;

COMMIT;
