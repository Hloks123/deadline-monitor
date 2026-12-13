BEGIN;

INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
VALUES
  ('ed000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'recurring-a@example.invalid', '{}', now(), now()),
  ('ed000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'recurring-b@example.invalid', '{}', now(), now());
INSERT INTO public.profiles (id, display_name, active)
VALUES
  ('ed000000-0000-4000-8000-000000000001', 'Recurring A', true),
  ('ed000000-0000-4000-8000-000000000002', 'Recurring B', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organisations (id, name, status)
VALUES
  ('ed100000-0000-4000-8000-000000000001', 'Recurring test A', 'active'),
  ('ed100000-0000-4000-8000-000000000002', 'Recurring test B', 'active');
INSERT INTO public.responsible_people (id, organisation_id, name)
VALUES
  ('ed200000-0000-4000-8000-000000000001', 'ed100000-0000-4000-8000-000000000001', 'Person A'),
  ('ed200000-0000-4000-8000-000000000002', 'ed100000-0000-4000-8000-000000000002', 'Person B');

INSERT INTO public.organisation_recurring_tasks (
  id, organisation_id, name, frequency, start_date,
  owner_responsible_person_id, created_by, updated_by
)
VALUES (
  'ed300000-0000-4000-8000-000000000001',
  'ed100000-0000-4000-8000-000000000001',
  'Monthly reconciliation', 'monthly', '2026-01-31',
  'ed200000-0000-4000-8000-000000000001',
  'ed000000-0000-4000-8000-000000000001',
  'ed000000-0000-4000-8000-000000000001'
);

INSERT INTO public.organisation_task_occurrences (
  organisation_id, recurring_task_id, scheduled_for, due_at, timezone,
  owner_responsible_person_id
)
VALUES (
  'ed100000-0000-4000-8000-000000000001',
  'ed300000-0000-4000-8000-000000000001',
  '2026-01-31', '2026-01-31 15:00:00+00', 'Africa/Johannesburg',
  'ed200000-0000-4000-8000-000000000001'
);

DO $generation_test$
DECLARE
  created_count integer;
  repeated_count integer;
BEGIN
  IF NOT (
    SELECT relrowsecurity
    FROM pg_catalog.pg_class
    WHERE oid = 'public.organisation_task_generation_cursors'::regclass
  ) OR NOT (
    SELECT relrowsecurity
    FROM pg_catalog.pg_class
    WHERE oid = 'public.organisation_task_generation_runs'::regclass
  ) THEN
    RAISE EXCEPTION 'Occurrence generation state tables must have RLS enabled';
  END IF;

  IF has_function_privilege(
    'authenticated',
    'public.generate_organisation_task_occurrences(timestamptz)',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    'service_role',
    'public.generate_organisation_task_occurrences(timestamptz)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Occurrence generation must be service-role only';
  END IF;

  created_count := public.generate_organisation_task_occurrences(
    '2026-02-28 07:00:00+00'::timestamptz
  );
  repeated_count := public.generate_organisation_task_occurrences(
    '2026-02-28 07:00:00+00'::timestamptz
  );

  IF created_count < 1 OR repeated_count <> 0 THEN
    RAISE EXCEPTION 'Occurrence generation must create once and remain idempotent';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_task_occurrences
    WHERE organisation_id = 'ed100000-0000-4000-8000-000000000001'
      AND recurring_task_id = 'ed300000-0000-4000-8000-000000000001'
      AND scheduled_for = '2026-02-28'
  ) THEN
    RAISE EXCEPTION 'Monthly generation did not clamp to February month-end';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_task_generation_cursors
    WHERE organisation_id = 'ed100000-0000-4000-8000-000000000001'
      AND recurring_task_id = 'ed300000-0000-4000-8000-000000000001'
      AND generated_through_date = '2026-03-30'
  ) THEN
    RAISE EXCEPTION 'Generation cursor did not advance to the bounded horizon';
  END IF;
END;
$generation_test$;

DO $test$
BEGIN
  IF NOT (
    SELECT relrowsecurity
    FROM pg_catalog.pg_class
    WHERE oid = 'public.organisation_recurring_tasks'::regclass
  ) OR NOT (
    SELECT relrowsecurity
    FROM pg_catalog.pg_class
    WHERE oid = 'public.organisation_task_occurrences'::regclass
  ) THEN
    RAISE EXCEPTION 'Recurring work tables must have RLS enabled';
  END IF;

  IF has_table_privilege('authenticated', 'public.organisation_recurring_tasks', 'SELECT')
    OR has_table_privilege('authenticated', 'public.organisation_task_occurrences', 'SELECT') THEN
    RAISE EXCEPTION 'Authenticated users must not bypass the authorized server API';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.organisation_recurring_tasks', 'SELECT')
    OR NOT has_table_privilege('service_role', 'public.organisation_task_occurrences', 'INSERT') THEN
    RAISE EXCEPTION 'Server role privileges are missing';
  END IF;

  UPDATE public.organisation_task_occurrences
  SET status = 'completed',
      updated_by = 'ed000000-0000-4000-8000-000000000001'
  WHERE organisation_id = 'ed100000-0000-4000-8000-000000000001'
    AND recurring_task_id = 'ed300000-0000-4000-8000-000000000001'
    AND scheduled_for = '2026-01-31';

  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_task_occurrence_events
    WHERE organisation_id = 'ed100000-0000-4000-8000-000000000001'
      AND occurrence_id = (
        SELECT id FROM public.organisation_task_occurrences
        WHERE organisation_id = 'ed100000-0000-4000-8000-000000000001'
          AND recurring_task_id = 'ed300000-0000-4000-8000-000000000001'
          AND scheduled_for = '2026-01-31'
      )
      AND actor_id = 'ed000000-0000-4000-8000-000000000001'
      AND previous_status = 'upcoming'
      AND new_status = 'completed'
  ) THEN
    RAISE EXCEPTION 'Occurrence status history was not recorded';
  END IF;

  BEGIN
    INSERT INTO public.organisation_task_occurrences (
      organisation_id, recurring_task_id, scheduled_for, due_at, timezone
    )
    VALUES (
      'ed100000-0000-4000-8000-000000000001',
      'ed300000-0000-4000-8000-000000000001',
      '2026-01-31', '2026-01-31 15:00:00+00', 'Africa/Johannesburg'
    );
    RAISE EXCEPTION 'Duplicate generated occurrence was allowed';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.organisation_task_occurrences (
      organisation_id, recurring_task_id, scheduled_for, due_at, timezone
    )
    VALUES (
      'ed100000-0000-4000-8000-000000000002',
      'ed300000-0000-4000-8000-000000000001',
      '2026-02-28', '2026-02-28 15:00:00+00', 'Africa/Johannesburg'
    );
    RAISE EXCEPTION 'Cross-Workspace recurring task reference was allowed';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;

  BEGIN
    UPDATE public.organisation_recurring_tasks
    SET owner_responsible_person_id = 'ed200000-0000-4000-8000-000000000002'
    WHERE id = 'ed300000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Cross-Workspace owner reference was allowed';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END;
$test$;

ROLLBACK;
