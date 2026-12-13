CREATE TABLE public.organisation_checklist_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL
    REFERENCES public.organisations (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id)
);

CREATE TABLE public.organisation_checklist_template_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  template_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 500),
  responsible_person_id uuid,
  target_date date,
  target_time time without time zone,
  client_can_skip boolean NOT NULL DEFAULT false,
  priority text NOT NULL DEFAULT 'Medium'
    CHECK (priority IN ('High', 'Medium', 'Low')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  UNIQUE (organisation_id, template_id, position),
  FOREIGN KEY (organisation_id, template_id)
    REFERENCES public.organisation_checklist_templates (organisation_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, responsible_person_id)
    REFERENCES public.responsible_people (organisation_id, id)
    ON DELETE SET NULL (responsible_person_id)
);

CREATE TABLE public.organisation_checklist_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  template_id uuid NOT NULL,
  scheduled_for date NOT NULL,
  template_name text NOT NULL CHECK (length(btrim(template_name)) BETWEEN 1 AND 160),
  assigned_to_responsible_person_id uuid,
  status text NOT NULL DEFAULT 'Active'
    CHECK (status IN ('Active', 'Completed', 'Cancelled', 'Archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  UNIQUE (organisation_id, template_id, scheduled_for),
  FOREIGN KEY (organisation_id, template_id)
    REFERENCES public.organisation_checklist_templates (organisation_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, assigned_to_responsible_person_id)
    REFERENCES public.responsible_people (organisation_id, id)
    ON DELETE SET NULL (assigned_to_responsible_person_id)
);

CREATE TABLE public.organisation_checklist_run_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  run_id uuid NOT NULL,
  template_item_id uuid,
  position integer NOT NULL CHECK (position >= 0),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 500),
  responsible_person_id uuid,
  target_date date,
  target_time time without time zone,
  status text NOT NULL DEFAULT 'Not Started'
    CHECK (status IN (
      'Not Started', 'In Progress', 'Scheduled', 'Awaiting Confirmation',
      'Completed', 'Skipped', 'Blocked', 'Overdue', 'Carry Forward'
    )),
  client_can_skip boolean NOT NULL DEFAULT false,
  priority text NOT NULL DEFAULT 'Medium'
    CHECK (priority IN ('High', 'Medium', 'Low')),
  progress_notes text NOT NULL DEFAULT '' CHECK (length(progress_notes) <= 2000),
  next_action text NOT NULL DEFAULT '' CHECK (length(next_action) <= 1000),
  completion_evidence text NOT NULL DEFAULT ''
    CHECK (length(completion_evidence) <= 4000),
  reminder_preference text NOT NULL DEFAULT 'In-app only'
    CHECK (reminder_preference IN ('In-app only', 'Email and in-app', 'No reminder')),
  completed_at timestamptz,
  blocked_reason text NOT NULL DEFAULT '' CHECK (length(blocked_reason) <= 1000),
  carry_forward_reason text NOT NULL DEFAULT ''
    CHECK (length(carry_forward_reason) <= 1000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  UNIQUE (organisation_id, run_id, id),
  UNIQUE (organisation_id, run_id, position),
  FOREIGN KEY (organisation_id, run_id)
    REFERENCES public.organisation_checklist_runs (organisation_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, template_item_id)
    REFERENCES public.organisation_checklist_template_items (organisation_id, id)
    ON DELETE SET NULL (template_item_id),
  FOREIGN KEY (organisation_id, responsible_person_id)
    REFERENCES public.responsible_people (organisation_id, id)
    ON DELETE SET NULL (responsible_person_id)
);

CREATE TABLE public.organisation_checklist_completions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  run_id uuid NOT NULL,
  run_item_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  previous_status text NOT NULL
    CHECK (previous_status IN (
      'Not Started', 'In Progress', 'Scheduled', 'Awaiting Confirmation',
      'Completed', 'Skipped', 'Blocked', 'Overdue', 'Carry Forward'
    )),
  new_status text NOT NULL
    CHECK (new_status IN (
      'Not Started', 'In Progress', 'Scheduled', 'Awaiting Confirmation',
      'Completed', 'Skipped', 'Blocked', 'Overdue', 'Carry Forward'
    )),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, run_id, run_item_id)
    REFERENCES public.organisation_checklist_run_items
      (organisation_id, run_id, id)
    ON DELETE CASCADE
);

CREATE INDEX organisation_checklist_templates_active_idx
  ON public.organisation_checklist_templates (organisation_id, active, name);
CREATE INDEX organisation_checklist_runs_assignee_idx
  ON public.organisation_checklist_runs
    (organisation_id, assigned_to_responsible_person_id, scheduled_for);
CREATE INDEX organisation_checklist_run_items_run_idx
  ON public.organisation_checklist_run_items
    (organisation_id, run_id, position);
CREATE INDEX organisation_checklist_completions_history_idx
  ON public.organisation_checklist_completions
    (organisation_id, run_item_id, created_at DESC);

CREATE TRIGGER organisation_checklist_templates_set_updated_at
  BEFORE UPDATE ON public.organisation_checklist_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER organisation_checklist_template_items_set_updated_at
  BEFORE UPDATE ON public.organisation_checklist_template_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER organisation_checklist_runs_set_updated_at
  BEFORE UPDATE ON public.organisation_checklist_runs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER organisation_checklist_run_items_set_updated_at
  BEFORE UPDATE ON public.organisation_checklist_run_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE FUNCTION public.record_checklist_status_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.organisation_checklist_completions (
      organisation_id,
      run_id,
      run_item_id,
      actor_id,
      previous_status,
      new_status,
      note
    )
    VALUES (
      NEW.organisation_id,
      NEW.run_id,
      NEW.id,
      NEW.updated_by,
      OLD.status,
      NEW.status,
      NEW.progress_notes
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organisation_checklist_run_items_record_status_change
  AFTER UPDATE OF status ON public.organisation_checklist_run_items
  FOR EACH ROW EXECUTE FUNCTION public.record_checklist_status_change();

CREATE FUNCTION public.create_organisation_checklist_template(
  target_organisation_id uuid,
  actor_id uuid,
  template_name text,
  template_description text,
  template_items jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  template_id uuid;
  item jsonb;
  item_position integer;
  responsible_person_id uuid;
  item_title text;
  item_date date;
  item_time time without time zone;
  item_priority text;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_memberships AS membership
    JOIN public.profiles AS profile ON profile.id = membership.user_id
    JOIN public.organisations AS organisation
      ON organisation.id = membership.organisation_id
    WHERE membership.organisation_id = target_organisation_id
      AND membership.user_id = actor_id
      AND membership.active
      AND membership.role = 'client_administrator'
      AND profile.active
      AND organisation.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Workspace Manager membership is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF template_name IS NULL
    OR pg_catalog.length(pg_catalog.btrim(template_name)) NOT BETWEEN 1 AND 160
    OR template_description IS NULL
    OR pg_catalog.length(template_description) > 2000
    OR pg_catalog.jsonb_typeof(template_items) IS DISTINCT FROM 'array'
    OR pg_catalog.jsonb_array_length(template_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid checklist template'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  INSERT INTO public.organisation_checklist_templates (
    organisation_id, name, description, created_by, updated_by
  )
  VALUES (
    target_organisation_id, pg_catalog.btrim(template_name),
    pg_catalog.btrim(template_description), actor_id, actor_id
  )
  RETURNING id INTO template_id;

  FOR item IN SELECT value FROM pg_catalog.jsonb_array_elements(template_items)
  LOOP
    IF pg_catalog.jsonb_typeof(item -> 'title') IS DISTINCT FROM 'string'
      OR pg_catalog.length(pg_catalog.btrim(item ->> 'title')) NOT BETWEEN 1 AND 500
      OR pg_catalog.jsonb_typeof(item -> 'position') IS DISTINCT FROM 'number'
      OR (item ->> 'position') !~ '^[0-9]{1,6}$' THEN
      RAISE EXCEPTION 'Invalid checklist template item'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    item_title := pg_catalog.btrim(item ->> 'title');
    item_position := (item ->> 'position')::integer;
    item_priority := coalesce(item ->> 'priority', 'Medium');
    responsible_person_id := NULL;
    item_date := NULL;
    item_time := NULL;

    IF item_priority NOT IN ('High', 'Medium', 'Low')
      OR (
        item ? 'client_can_skip'
        AND pg_catalog.jsonb_typeof(item -> 'client_can_skip') <> 'boolean'
      ) THEN
      RAISE EXCEPTION 'Invalid checklist template item options'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF item ? 'responsible_person_id'
      AND item ->> 'responsible_person_id' IS NOT NULL THEN
      IF (item ->> 'responsible_person_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Invalid checklist owner'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
      responsible_person_id := (item ->> 'responsible_person_id')::uuid;
      IF NOT EXISTS (
        SELECT 1 FROM public.responsible_people AS person
        WHERE person.organisation_id = target_organisation_id
          AND person.id = responsible_person_id
          AND person.active
      ) THEN
        RAISE EXCEPTION 'Checklist owner is outside the Workspace'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
    END IF;

    IF item ? 'target_date' AND item ->> 'target_date' IS NOT NULL THEN
      IF (item ->> 'target_date') !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RAISE EXCEPTION 'Invalid checklist target date'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
      item_date := (item ->> 'target_date')::date;
    END IF;

    IF item ? 'target_time' AND item ->> 'target_time' IS NOT NULL THEN
      IF (item ->> 'target_time') !~ '^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$' THEN
        RAISE EXCEPTION 'Invalid checklist target time'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
      item_time := (item ->> 'target_time')::time;
    END IF;

    INSERT INTO public.organisation_checklist_template_items (
      organisation_id, template_id, position, title,
      responsible_person_id, target_date, target_time,
      client_can_skip, priority
    )
    VALUES (
      target_organisation_id, template_id, item_position, item_title,
      responsible_person_id, item_date, item_time,
      coalesce((item ->> 'client_can_skip')::boolean, false),
      item_priority
    );
  END LOOP;

  RETURN template_id;
END;
$$;

CREATE FUNCTION public.create_organisation_checklist_run(
  target_organisation_id uuid,
  actor_id uuid,
  target_template_id uuid,
  target_date date,
  target_responsible_person_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  run_id uuid;
  template_name text;
BEGIN
  IF target_date IS NULL THEN
    RAISE EXCEPTION 'Checklist date is required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_memberships AS membership
    JOIN public.profiles AS profile ON profile.id = membership.user_id
    JOIN public.organisations AS organisation
      ON organisation.id = membership.organisation_id
    WHERE membership.organisation_id = target_organisation_id
      AND membership.user_id = actor_id
      AND membership.active
      AND membership.role = 'client_administrator'
      AND profile.active
      AND organisation.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Workspace Manager membership is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF target_responsible_person_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.responsible_people AS person
      WHERE person.organisation_id = target_organisation_id
        AND person.id = target_responsible_person_id
        AND person.active
    ) THEN
    RAISE EXCEPTION 'Checklist assignee is outside the Workspace'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      target_organisation_id::text || ':' ||
      target_template_id::text || ':' ||
      target_date::text,
      9417
    )
  );

  SELECT template.name INTO template_name
  FROM public.organisation_checklist_templates AS template
  WHERE template.organisation_id = target_organisation_id
    AND template.id = target_template_id
    AND template.active
  FOR SHARE;

  IF template_name IS NULL THEN
    RAISE EXCEPTION 'Checklist template not found'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT run.id INTO run_id
  FROM public.organisation_checklist_runs AS run
  WHERE run.organisation_id = target_organisation_id
    AND run.template_id = target_template_id
    AND run.scheduled_for = target_date;

  IF run_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.organisation_checklist_runs AS run
      WHERE run.id = run_id
        AND run.assigned_to_responsible_person_id
          IS DISTINCT FROM target_responsible_person_id
    ) THEN
      RAISE EXCEPTION 'Checklist run already exists with another assignee'
        USING ERRCODE = 'unique_violation';
    END IF;
    RETURN run_id;
  END IF;

  INSERT INTO public.organisation_checklist_runs (
    organisation_id, template_id, scheduled_for, template_name,
    assigned_to_responsible_person_id, created_by, updated_by
  )
  VALUES (
    target_organisation_id, target_template_id, target_date, template_name,
    target_responsible_person_id, actor_id, actor_id
  )
  RETURNING id INTO run_id;

  INSERT INTO public.organisation_checklist_run_items (
    organisation_id, run_id, template_item_id, position, title,
    responsible_person_id, target_date, target_time,
    client_can_skip, priority, created_by, updated_by
  )
  SELECT
    item.organisation_id, run_id, item.id, item.position, item.title,
    item.responsible_person_id, item.target_date, item.target_time,
    item.client_can_skip, item.priority, actor_id, actor_id
  FROM public.organisation_checklist_template_items AS item
  WHERE item.organisation_id = target_organisation_id
    AND item.template_id = target_template_id
  ORDER BY item.position;

  RETURN run_id;
END;
$$;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'organisation_checklist_templates',
    'organisation_checklist_template_items',
    'organisation_checklist_runs',
    'organisation_checklist_run_items',
    'organisation_checklist_completions'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated',
      table_name
    );
  END LOOP;
END;
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.organisation_checklist_templates,
  public.organisation_checklist_template_items,
  public.organisation_checklist_runs,
  public.organisation_checklist_run_items
TO service_role;
GRANT SELECT, INSERT ON TABLE public.organisation_checklist_completions
TO service_role;
REVOKE ALL ON FUNCTION public.create_organisation_checklist_template(
  uuid, uuid, text, text, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_organisation_checklist_template(
  uuid, uuid, text, text, jsonb
) TO service_role;
REVOKE ALL ON FUNCTION public.create_organisation_checklist_run(
  uuid, uuid, uuid, date, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_organisation_checklist_run(
  uuid, uuid, uuid, date, uuid
) TO service_role;

COMMENT ON TABLE public.organisation_checklist_completions IS
  'Append-only Workspace-scoped checklist status history; written atomically by the run-item status trigger.';
