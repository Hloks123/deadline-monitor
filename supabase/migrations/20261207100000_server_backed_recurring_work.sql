CREATE UNIQUE INDEX responsible_people_organisation_identity
  ON public.responsible_people (organisation_id, id);

CREATE TABLE public.organisation_recurring_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL
    REFERENCES public.organisations (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  linked_record_id uuid,
  owner_responsible_person_id uuid,
  priority text NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  frequency text NOT NULL
    CHECK (frequency IN (
      'once', 'daily', 'weekdays', 'weekly', 'monthly', 'month_end',
      'quarterly', 'annually', 'custom'
    )),
  weekdays smallint[] NOT NULL DEFAULT ARRAY[]::smallint[]
    CHECK (
      cardinality(weekdays) <= 7
      AND weekdays <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]
    ),
  day_of_month smallint CHECK (day_of_month BETWEEN 1 AND 31),
  recurrence_interval smallint CHECK (recurrence_interval BETWEEN 1 AND 365),
  recurrence_interval_unit text
    CHECK (recurrence_interval_unit IN ('day', 'week', 'month', 'year')),
  start_date date NOT NULL,
  due_time time without time zone NOT NULL DEFAULT '17:00',
  timezone text NOT NULL DEFAULT 'Africa/Johannesburg'
    CHECK (length(btrim(timezone)) BETWEEN 1 AND 100),
  requires_completion_evidence boolean NOT NULL DEFAULT false,
  requires_consultant_review boolean NOT NULL DEFAULT false,
  client_visible boolean NOT NULL DEFAULT false,
  client_can_skip boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'cancelled', 'archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  FOREIGN KEY (organisation_id, linked_record_id)
    REFERENCES public.organisation_records (organisation_id, id)
    ON DELETE SET NULL (linked_record_id),
  FOREIGN KEY (organisation_id, owner_responsible_person_id)
    REFERENCES public.responsible_people (organisation_id, id)
    ON DELETE SET NULL (owner_responsible_person_id),
  CHECK (
    (frequency = 'custom'
      AND recurrence_interval IS NOT NULL
      AND recurrence_interval_unit IS NOT NULL)
    OR (frequency <> 'custom'
      AND recurrence_interval IS NULL
      AND recurrence_interval_unit IS NULL)
  ),
  CHECK (frequency <> 'weekly' OR cardinality(weekdays) > 0)
);

CREATE INDEX organisation_recurring_tasks_status_start_idx
  ON public.organisation_recurring_tasks (organisation_id, status, start_date);
CREATE INDEX organisation_recurring_tasks_owner_idx
  ON public.organisation_recurring_tasks
    (organisation_id, owner_responsible_person_id)
  WHERE owner_responsible_person_id IS NOT NULL;

CREATE TABLE public.organisation_task_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  recurring_task_id uuid NOT NULL,
  scheduled_for date NOT NULL,
  due_at timestamptz NOT NULL,
  timezone text NOT NULL
    CHECK (length(btrim(timezone)) BETWEEN 1 AND 100),
  owner_responsible_person_id uuid,
  status text NOT NULL DEFAULT 'upcoming'
    CHECK (status IN (
      'upcoming', 'due_today', 'in_progress', 'completed', 'skipped',
      'failed', 'overdue', 'cancelled'
    )),
  started_at timestamptz,
  completed_at timestamptz,
  completion_evidence text
    CHECK (completion_evidence IS NULL OR length(completion_evidence) <= 4000),
  skipped_reason text
    CHECK (skipped_reason IS NULL OR length(skipped_reason) <= 1000),
  failure_reason text
    CHECK (failure_reason IS NULL OR length(failure_reason) <= 1000),
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  UNIQUE (organisation_id, recurring_task_id, scheduled_for),
  FOREIGN KEY (organisation_id, recurring_task_id)
    REFERENCES public.organisation_recurring_tasks (organisation_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, owner_responsible_person_id)
    REFERENCES public.responsible_people (organisation_id, id)
    ON DELETE SET NULL (owner_responsible_person_id)
);

CREATE INDEX organisation_task_occurrences_due_idx
  ON public.organisation_task_occurrences
    (organisation_id, scheduled_for, status);
CREATE INDEX organisation_task_occurrences_task_idx
  ON public.organisation_task_occurrences
    (organisation_id, recurring_task_id, scheduled_for);

CREATE TABLE public.organisation_task_occurrence_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  occurrence_id uuid NOT NULL,
  actor_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  previous_status text NOT NULL
    CHECK (previous_status IN (
      'upcoming', 'due_today', 'in_progress', 'completed', 'skipped',
      'failed', 'overdue', 'cancelled'
    )),
  new_status text NOT NULL
    CHECK (new_status IN (
      'upcoming', 'due_today', 'in_progress', 'completed', 'skipped',
      'failed', 'overdue', 'cancelled'
    )),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, occurrence_id)
    REFERENCES public.organisation_task_occurrences (organisation_id, id)
    ON DELETE CASCADE
);

CREATE INDEX organisation_task_occurrence_events_history_idx
  ON public.organisation_task_occurrence_events
    (organisation_id, occurrence_id, created_at DESC);

CREATE FUNCTION public.record_task_occurrence_status_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.organisation_task_occurrence_events (
      organisation_id,
      occurrence_id,
      actor_id,
      previous_status,
      new_status,
      note
    )
    VALUES (
      NEW.organisation_id,
      NEW.id,
      NEW.updated_by,
      OLD.status,
      NEW.status,
      coalesce(NEW.skipped_reason, NEW.failure_reason, NEW.completion_evidence, '')
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organisation_recurring_tasks_set_updated_at
  BEFORE UPDATE ON public.organisation_recurring_tasks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER organisation_task_occurrences_set_updated_at
  BEFORE UPDATE ON public.organisation_task_occurrences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER organisation_task_occurrences_record_status_change
  AFTER UPDATE OF status ON public.organisation_task_occurrences
  FOR EACH ROW EXECUTE FUNCTION public.record_task_occurrence_status_change();

ALTER TABLE public.organisation_recurring_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_occurrence_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.organisation_recurring_tasks,
  public.organisation_task_occurrences,
  public.organisation_task_occurrence_events
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.organisation_recurring_tasks,
  public.organisation_task_occurrences
TO service_role;
GRANT SELECT, INSERT ON TABLE public.organisation_task_occurrence_events
TO service_role;

COMMENT ON TABLE public.organisation_recurring_tasks IS
  'Tenant-scoped recurring task definitions. Access is through server routes that verify active Workspace membership.';
COMMENT ON TABLE public.organisation_task_occurrences IS
  'Tenant-scoped generated occurrences with database-enforced per-task date idempotency.';
