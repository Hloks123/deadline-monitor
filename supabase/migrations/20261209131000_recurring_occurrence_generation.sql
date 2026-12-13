BEGIN;

CREATE TABLE public.organisation_task_generation_cursors (
  organisation_id uuid NOT NULL,
  recurring_task_id uuid NOT NULL,
  generated_through_date date NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, recurring_task_id),
  FOREIGN KEY (organisation_id, recurring_task_id)
    REFERENCES public.organisation_recurring_tasks (organisation_id, id)
    ON DELETE CASCADE
);

CREATE TABLE public.organisation_task_generation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  recurring_task_id uuid NOT NULL,
  through_date date NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
  occurrences_created integer NOT NULL DEFAULT 0 CHECK (occurrences_created >= 0),
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[0-9A-Z]{5}$'),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (organisation_id, id),
  UNIQUE (organisation_id, recurring_task_id, through_date),
  FOREIGN KEY (organisation_id, recurring_task_id)
    REFERENCES public.organisation_recurring_tasks (organisation_id, id)
    ON DELETE CASCADE,
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

ALTER TABLE public.organisation_task_generation_cursors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_generation_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organisation_task_generation_cursors,
  public.organisation_task_generation_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.organisation_task_generation_cursors,
  public.organisation_task_generation_runs TO service_role;

CREATE FUNCTION public.generate_organisation_task_occurrences(target_at timestamptz)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  task_row record;
  cursor_date date;
  generation_through_date date;
  local_today date;
  scheduled_date date;
  run_id uuid;
  created_count integer := 0;
  run_created integer;
  sql_state text;
BEGIN
  IF target_at IS NULL THEN
    RAISE EXCEPTION 'target timestamp is required' USING ERRCODE = '22023';
  END IF;

  FOR task_row IN
    SELECT task.*
    FROM public.organisation_recurring_tasks AS task
    WHERE task.status = 'active'
    ORDER BY task.organisation_id, task.id
    FOR UPDATE OF task SKIP LOCKED
  LOOP
    INSERT INTO public.organisation_task_generation_cursors (
      organisation_id, recurring_task_id, generated_through_date
    )
    VALUES (
      task_row.organisation_id, task_row.id, task_row.start_date - 1
    )
    ON CONFLICT (organisation_id, recurring_task_id) DO NOTHING;

    SELECT cursor.generated_through_date
    INTO cursor_date
    FROM public.organisation_task_generation_cursors AS cursor
    WHERE cursor.organisation_id = task_row.organisation_id
      AND cursor.recurring_task_id = task_row.id
    FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    local_today := (target_at AT TIME ZONE task_row.timezone)::date;
    generation_through_date := LEAST(local_today + 30, cursor_date + 366);
    IF generation_through_date <= cursor_date THEN
      CONTINUE;
    END IF;

    INSERT INTO public.organisation_task_generation_runs AS current_run (
      organisation_id, recurring_task_id, through_date, status
    )
    VALUES (
      task_row.organisation_id, task_row.id, generation_through_date, 'running'
    )
    ON CONFLICT (organisation_id, recurring_task_id, through_date)
    DO UPDATE SET
      status = 'running',
      attempt_count = current_run.attempt_count + 1,
      safe_error_code = NULL,
      completed_at = NULL,
      started_at = now()
    RETURNING id INTO run_id;

    BEGIN
      run_created := 0;
      FOR scheduled_date IN
        SELECT series.day::date
        FROM generate_series(
          cursor_date + 1,
          generation_through_date,
          interval '1 day'
        ) AS series(day)
      LOOP
        IF scheduled_date < task_row.start_date THEN
          CONTINUE;
        END IF;

        IF (CASE task_row.frequency
          WHEN 'once' THEN scheduled_date = task_row.start_date
          WHEN 'daily' THEN true
          WHEN 'weekdays' THEN extract(isodow FROM scheduled_date) BETWEEN 1 AND 5
          WHEN 'weekly' THEN extract(dow FROM scheduled_date)::smallint = ANY(task_row.weekdays)
          WHEN 'monthly' THEN
            extract(day FROM scheduled_date) = LEAST(
              COALESCE(task_row.day_of_month, extract(day FROM task_row.start_date)::integer),
              extract(day FROM (date_trunc('month', scheduled_date)::date + interval '1 month - 1 day')::date)::integer
            )
          WHEN 'month_end' THEN
            scheduled_date = (date_trunc('month', scheduled_date)::date + interval '1 month - 1 day')::date
          WHEN 'quarterly' THEN
            (
              ((extract(year FROM scheduled_date)::integer - extract(year FROM task_row.start_date)::integer) * 12)
              + extract(month FROM scheduled_date)::integer
              - extract(month FROM task_row.start_date)::integer
            ) % 3 = 0
            AND extract(day FROM scheduled_date) = LEAST(
              extract(day FROM task_row.start_date)::integer,
              extract(day FROM (date_trunc('month', scheduled_date)::date + interval '1 month - 1 day')::date)::integer
            )
          WHEN 'annually' THEN
            extract(month FROM scheduled_date) = extract(month FROM task_row.start_date)
            AND extract(day FROM scheduled_date) = LEAST(
              extract(day FROM task_row.start_date)::integer,
              extract(day FROM (date_trunc('month', scheduled_date)::date + interval '1 month - 1 day')::date)::integer
            )
          WHEN 'custom' THEN
            CASE task_row.recurrence_interval_unit
              WHEN 'day' THEN
                (scheduled_date - task_row.start_date) % task_row.recurrence_interval = 0
              WHEN 'week' THEN
                ((scheduled_date - task_row.start_date) / 7) % task_row.recurrence_interval = 0
              WHEN 'month' THEN
                (
                  ((extract(year FROM scheduled_date)::integer - extract(year FROM task_row.start_date)::integer) * 12)
                  + extract(month FROM scheduled_date)::integer
                  - extract(month FROM task_row.start_date)::integer
                ) % task_row.recurrence_interval = 0
                AND extract(day FROM scheduled_date) = LEAST(
                  extract(day FROM task_row.start_date)::integer,
                  extract(day FROM (date_trunc('month', scheduled_date)::date + interval '1 month - 1 day')::date)::integer
                )
              WHEN 'year' THEN
                (extract(year FROM scheduled_date)::integer - extract(year FROM task_row.start_date)::integer)
                  % task_row.recurrence_interval = 0
                AND extract(month FROM scheduled_date) = extract(month FROM task_row.start_date)
                AND extract(day FROM scheduled_date) = LEAST(
                  extract(day FROM task_row.start_date)::integer,
                  extract(day FROM (date_trunc('month', scheduled_date)::date + interval '1 month - 1 day')::date)::integer
                )
              ELSE false
            END
          ELSE false
        END) THEN
          INSERT INTO public.organisation_task_occurrences (
            organisation_id,
            recurring_task_id,
            scheduled_for,
            due_at,
            timezone,
            owner_responsible_person_id,
            status,
            updated_by
          )
          VALUES (
            task_row.organisation_id,
            task_row.id,
            scheduled_date,
            (scheduled_date::timestamp + task_row.due_time) AT TIME ZONE task_row.timezone,
            task_row.timezone,
            task_row.owner_responsible_person_id,
            CASE
              WHEN scheduled_date < local_today THEN 'overdue'
              WHEN scheduled_date = local_today THEN 'due_today'
              ELSE 'upcoming'
            END,
            task_row.updated_by
          )
          ON CONFLICT (organisation_id, recurring_task_id, scheduled_for) DO NOTHING;
          IF FOUND THEN
            run_created := run_created + 1;
          END IF;
        END IF;
      END LOOP;

      UPDATE public.organisation_task_generation_cursors AS cursor
      SET generated_through_date = generation_through_date,
          updated_at = now()
      WHERE cursor.organisation_id = task_row.organisation_id
        AND cursor.recurring_task_id = task_row.id;
      UPDATE public.organisation_task_generation_runs AS run
      SET status = 'completed',
          occurrences_created = run_created,
          safe_error_code = NULL,
          completed_at = now()
      WHERE run.id = run_id
        AND run.organisation_id = task_row.organisation_id;
      created_count := created_count + run_created;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS sql_state = RETURNED_SQLSTATE;
      UPDATE public.organisation_task_generation_runs AS run
      SET status = 'failed',
          safe_error_code = sql_state,
          completed_at = NULL
      WHERE run.id = run_id
        AND run.organisation_id = task_row.organisation_id;
    END;
  END LOOP;

  RETURN created_count;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_organisation_task_occurrences(timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_organisation_task_occurrences(timestamptz)
  TO service_role;

COMMIT;
