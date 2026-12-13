BEGIN;

INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
VALUES (
  'ee000000-0000-4000-8000-000000000001',
  'authenticated',
  'authenticated',
  'checklist-manager@example.invalid',
  '{}',
  now(),
  now()
);
INSERT INTO public.profiles (id, display_name, active)
VALUES ('ee000000-0000-4000-8000-000000000001', 'Checklist Manager', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organisations (id, name, status)
VALUES
  ('ee100000-0000-4000-8000-000000000001', 'Checklist test A', 'active'),
  ('ee100000-0000-4000-8000-000000000002', 'Checklist test B', 'active');
INSERT INTO public.organisation_memberships (organisation_id, user_id, role, active)
VALUES (
  'ee100000-0000-4000-8000-000000000001',
  'ee000000-0000-4000-8000-000000000001',
  'client_administrator',
  true
);
INSERT INTO public.organisation_checklist_templates (
  id, organisation_id, name, created_by, updated_by
)
VALUES (
  'ee200000-0000-4000-8000-000000000001',
  'ee100000-0000-4000-8000-000000000001',
  'Monthly close',
  'ee000000-0000-4000-8000-000000000001',
  'ee000000-0000-4000-8000-000000000001'
);
INSERT INTO public.organisation_checklist_template_items (
  id, organisation_id, template_id, position, title
)
VALUES (
  'ee300000-0000-4000-8000-000000000001',
  'ee100000-0000-4000-8000-000000000001',
  'ee200000-0000-4000-8000-000000000001',
  0,
  'Reconcile monthly totals'
);
INSERT INTO public.organisation_checklist_runs (
  id, organisation_id, template_id, scheduled_for, template_name,
  created_by, updated_by
)
VALUES (
  'ee400000-0000-4000-8000-000000000001',
  'ee100000-0000-4000-8000-000000000001',
  'ee200000-0000-4000-8000-000000000001',
  '2026-12-01',
  'Monthly close',
  'ee000000-0000-4000-8000-000000000001',
  'ee000000-0000-4000-8000-000000000001'
);
INSERT INTO public.organisation_checklist_run_items (
  id, organisation_id, run_id, template_item_id, position, title,
  created_by, updated_by
)
VALUES (
  'ee500000-0000-4000-8000-000000000001',
  'ee100000-0000-4000-8000-000000000001',
  'ee400000-0000-4000-8000-000000000001',
  'ee300000-0000-4000-8000-000000000001',
  0,
  'Reconcile monthly totals',
  'ee000000-0000-4000-8000-000000000001',
  'ee000000-0000-4000-8000-000000000001'
);

UPDATE public.organisation_checklist_run_items
SET status = 'Completed',
    updated_by = 'ee000000-0000-4000-8000-000000000001',
    progress_notes = 'Verified in the fictional fixture'
WHERE id = 'ee500000-0000-4000-8000-000000000001';

DO $test$
DECLARE
  created_template_id uuid;
  created_run_id uuid;
  repeated_run_id uuid;
BEGIN
  created_template_id := public.create_organisation_checklist_template(
    'ee100000-0000-4000-8000-000000000001',
    'ee000000-0000-4000-8000-000000000001',
    'RPC template',
    '',
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'position', 0,
        'title', 'RPC item',
        'client_can_skip', false,
        'priority', 'Medium'
      )
    )
  );
  created_run_id := public.create_organisation_checklist_run(
    'ee100000-0000-4000-8000-000000000001',
    'ee000000-0000-4000-8000-000000000001',
    created_template_id,
    '2026-12-08',
    NULL
  );
  repeated_run_id := public.create_organisation_checklist_run(
    'ee100000-0000-4000-8000-000000000001',
    'ee000000-0000-4000-8000-000000000001',
    created_template_id,
    '2026-12-08',
    NULL
  );
  IF created_run_id IS DISTINCT FROM repeated_run_id
    OR (
      SELECT count(*) FROM public.organisation_checklist_run_items
      WHERE organisation_id = 'ee100000-0000-4000-8000-000000000001'
        AND run_id = created_run_id
    ) <> 1 THEN
    RAISE EXCEPTION 'Checklist run generation was not idempotent';
  END IF;

  IF NOT (
    SELECT relrowsecurity
    FROM pg_catalog.pg_class
    WHERE oid = 'public.organisation_checklist_templates'::regclass
  ) OR NOT (
    SELECT relrowsecurity
    FROM pg_catalog.pg_class
    WHERE oid = 'public.organisation_checklist_completions'::regclass
  ) THEN
    RAISE EXCEPTION 'Checklist tables must have RLS enabled';
  END IF;

  IF has_table_privilege('authenticated', 'public.organisation_checklist_templates', 'SELECT')
    OR has_table_privilege('authenticated', 'public.organisation_checklist_completions', 'SELECT') THEN
    RAISE EXCEPTION 'Authenticated users must not bypass the authorized server API';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.organisation_checklist_templates', 'INSERT')
    OR NOT has_table_privilege('service_role', 'public.organisation_checklist_completions', 'INSERT') THEN
    RAISE EXCEPTION 'Server role privileges are missing';
  END IF;
  IF has_function_privilege(
    'authenticated',
    'public.create_organisation_checklist_template(uuid,uuid,text,text,jsonb)',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    'service_role',
    'public.create_organisation_checklist_run(uuid,uuid,uuid,date,uuid)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Checklist RPC permissions are incorrect';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_checklist_completions
    WHERE organisation_id = 'ee100000-0000-4000-8000-000000000001'
      AND run_item_id = 'ee500000-0000-4000-8000-000000000001'
      AND actor_id = 'ee000000-0000-4000-8000-000000000001'
      AND previous_status = 'Not Started'
      AND new_status = 'Completed'
  ) THEN
    RAISE EXCEPTION 'Checklist completion history was not recorded';
  END IF;

  BEGIN
    INSERT INTO public.organisation_checklist_runs (
      organisation_id, template_id, scheduled_for, template_name,
      created_by, updated_by
    )
    VALUES (
      'ee100000-0000-4000-8000-000000000002',
      'ee200000-0000-4000-8000-000000000001',
      '2026-12-02',
      'Cross-Workspace run',
      'ee000000-0000-4000-8000-000000000001',
      'ee000000-0000-4000-8000-000000000001'
    );
    RAISE EXCEPTION 'Cross-Workspace checklist template reference was allowed';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.organisation_checklist_run_items (
      organisation_id, run_id, position, title, created_by, updated_by
    )
    VALUES (
      'ee100000-0000-4000-8000-000000000002',
      'ee400000-0000-4000-8000-000000000001',
      1,
      'Cross-Workspace item',
      'ee000000-0000-4000-8000-000000000001',
      'ee000000-0000-4000-8000-000000000001'
    );
    RAISE EXCEPTION 'Cross-Workspace checklist run reference was allowed';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END;
$test$;

ROLLBACK;
