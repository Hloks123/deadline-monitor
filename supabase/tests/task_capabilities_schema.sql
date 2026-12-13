BEGIN;

INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
VALUES
  ('ef000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'phase5-manager@example.invalid', '{}', now(), now()),
  ('ef000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'phase5-member@example.invalid', '{}', now(), now());
INSERT INTO public.profiles (id, display_name, active)
VALUES
  ('ef000000-0000-4000-8000-000000000001', 'Phase 5 Manager', true),
  ('ef000000-0000-4000-8000-000000000002', 'Phase 5 Member', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organisations (id, name, status)
VALUES
  ('ef100000-0000-4000-8000-000000000001', 'Phase 5 Workspace A', 'active'),
  ('ef100000-0000-4000-8000-000000000002', 'Phase 5 Workspace B', 'active');
INSERT INTO public.organisation_memberships (organisation_id, user_id, role, active)
VALUES
  ('ef100000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000001', 'client_administrator', true),
  ('ef100000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000002', 'client_user', true),
  ('ef100000-0000-4000-8000-000000000002', 'ef000000-0000-4000-8000-000000000001', 'client_administrator', true);

INSERT INTO public.organisation_tasks (
  id, organisation_id, created_by, assigned_to, title, due_date, priority,
  status, requires_completion_evidence
)
VALUES
  ('ef200000-0000-4000-8000-000000000001', 'ef100000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000002', 'Proof workflow task', '2027-01-04', 'high', 'accepted', true),
  ('ef200000-0000-4000-8000-000000000002', 'ef100000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000002', 'Low priority reminder task', '2027-01-04', 'low', 'accepted', false),
  ('ef200000-0000-4000-8000-000000000003', 'ef100000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000002', 'Overdue reminder task', '2026-12-30', 'medium', 'accepted', false),
  ('ef200000-0000-4000-8000-000000000004', 'ef100000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000002', 'High priority reminder task', '2027-01-04', 'high', 'accepted', false),
  ('ef200000-0000-4000-8000-000000000005', 'ef100000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000002', 'Medium priority reminder task', '2027-01-04', 'medium', 'accepted', false),
  ('ef200000-0000-4000-8000-000000000006', 'ef100000-0000-4000-8000-000000000002', 'ef000000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000001', 'Other Workspace task', '2027-01-04', 'low', 'accepted', false),
  ('ef200000-0000-4000-8000-000000000007', 'ef100000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000002', 'Disabled reminder preference task', '2027-01-05', 'low', 'accepted', false);

INSERT INTO public.organisation_task_reminder_preferences (
  organisation_id, user_id, reminders_enabled, overdue_enabled, reminder_time, timezone
)
VALUES
  ('ef100000-0000-4000-8000-000000000001', 'ef000000-0000-4000-8000-000000000002', true, true, '09:00', 'Africa/Johannesburg');

INSERT INTO storage.objects (bucket_id, name)
VALUES (
  'workspace-task-attachments',
  'ef100000-0000-4000-8000-000000000001/ef200000-0000-4000-8000-000000000001/ef300000-0000-4000-8000-000000000001/ef400000-0000-4000-8000-000000000001'
);

DO $test$
DECLARE
  first_submission uuid := 'ef300000-0000-4000-8000-000000000001';
  second_submission uuid := 'ef300000-0000-4000-8000-000000000002';
  first_file uuid := 'ef400000-0000-4000-8000-000000000001';
  second_file uuid := 'ef400000-0000-4000-8000-000000000002';
  result jsonb;
BEGIN
  IF NOT (
    SELECT relrowsecurity
    FROM pg_catalog.pg_class
    WHERE oid = 'public.organisation_task_proof_submissions'::regclass
  ) OR NOT (
    SELECT relrowsecurity
    FROM pg_catalog.pg_class
    WHERE oid = 'public.organisation_task_notifications'::regclass
  ) THEN
    RAISE EXCEPTION 'Phase 5 task tables must have RLS enabled';
  END IF;

  IF has_table_privilege('authenticated', 'public.organisation_task_proof_files', 'SELECT')
    OR has_table_privilege('authenticated', 'public.organisation_task_notifications', 'SELECT')
    OR has_table_privilege('authenticated', 'public.organisation_task_reminder_preferences', 'UPDATE')
    OR has_table_privilege('authenticated', 'public.organisation_tasks', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.organisation_tasks', 'voice_note_path', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.organisations', 'branding_settings', 'UPDATE')
    OR has_function_privilege(
      'authenticated',
      'public.register_organisation_task_proof(uuid, uuid, uuid, uuid, jsonb)',
      'EXECUTE'
    )
    OR has_function_privilege(
      'authenticated',
      'public.process_organisation_task_reminders(timestamptz)',
      'EXECUTE'
    ) THEN
    RAISE EXCEPTION 'Authenticated users must not bypass authorized task APIs';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_task_notifications
    WHERE organisation_id = 'ef100000-0000-4000-8000-000000000001'
      AND task_id = 'ef200000-0000-4000-8000-000000000001'
      AND recipient_id = 'ef000000-0000-4000-8000-000000000002'
      AND kind = 'task_assigned'
  ) THEN
    RAISE EXCEPTION 'Task assignment notification was not created';
  END IF;

  result := public.register_organisation_task_proof(
    'ef100000-0000-4000-8000-000000000001',
    'ef000000-0000-4000-8000-000000000002',
    'ef200000-0000-4000-8000-000000000001',
    first_submission,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'id', first_file,
        'fileName', 'evidence.pdf',
        'contentType', 'application/pdf',
        'fileSize', 5,
        'sha256', repeat('a', 64)
      )
    )
  );
  IF result ->> 'status' <> 'submitted' THEN
    RAISE EXCEPTION 'Evidence submission was not registered';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.organisation_task_notifications
    WHERE task_id = 'ef200000-0000-4000-8000-000000000001'
      AND kind = 'proof_submitted'
      AND recipient_id = 'ef000000-0000-4000-8000-000000000001'
  ) THEN
    RAISE EXCEPTION 'Proof submission notification was not created';
  END IF;

  BEGIN
    PERFORM public.review_organisation_task_proof(
      'ef100000-0000-4000-8000-000000000002',
      'ef000000-0000-4000-8000-000000000001',
      'ef200000-0000-4000-8000-000000000001',
      first_submission,
      'approved',
      ''
    );
    RAISE EXCEPTION 'A Manager from another Workspace reviewed proof';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM public.review_organisation_task_proof(
      'ef100000-0000-4000-8000-000000000001',
      'ef000000-0000-4000-8000-000000000002',
      'ef200000-0000-4000-8000-000000000001',
      first_submission,
      'approved',
      ''
    );
    RAISE EXCEPTION 'A Member reviewed proof';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM public.register_organisation_task_proof(
      'ef100000-0000-4000-8000-000000000001',
      'ef000000-0000-4000-8000-000000000002',
      'ef200000-0000-4000-8000-000000000001',
      second_submission,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'id', second_file,
          'fileName', 'evidence.pdf',
          'contentType', 'application/pdf',
          'fileSize', 5,
          'sha256', repeat('b', 64)
        )
      )
    );
    RAISE EXCEPTION 'Duplicate pending proof submission was allowed';
  EXCEPTION WHEN SQLSTATE '40001' THEN
    NULL;
  END;

  BEGIN
    PERFORM public.review_organisation_task_proof(
      'ef100000-0000-4000-8000-000000000001',
      'ef000000-0000-4000-8000-000000000001',
      'ef200000-0000-4000-8000-000000000001',
      first_submission,
      'rejected',
      ''
    );
    RAISE EXCEPTION 'Proof rejection without a reason was allowed';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  PERFORM public.review_organisation_task_proof(
    'ef100000-0000-4000-8000-000000000001',
    'ef000000-0000-4000-8000-000000000001',
    'ef200000-0000-4000-8000-000000000001',
    first_submission,
    'rejected',
    'Evidence needs a clearer date.'
  );

  BEGIN
    UPDATE public.organisation_tasks
    SET status = 'completed'
    WHERE id = 'ef200000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Required-proof task completed without approval';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  PERFORM public.register_organisation_task_proof(
    'ef100000-0000-4000-8000-000000000001',
    'ef000000-0000-4000-8000-000000000002',
    'ef200000-0000-4000-8000-000000000001',
    second_submission,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'id', second_file,
        'fileName', 'replacement.pdf',
        'contentType', 'application/pdf',
        'fileSize', 5,
        'sha256', repeat('b', 64)
      )
    )
  );
  PERFORM public.review_organisation_task_proof(
    'ef100000-0000-4000-8000-000000000001',
    'ef000000-0000-4000-8000-000000000001',
    'ef200000-0000-4000-8000-000000000001',
    second_submission,
    'approved',
    ''
  );

  IF (SELECT status FROM public.organisation_tasks WHERE id = 'ef200000-0000-4000-8000-000000000001') <> 'completed'
    OR (SELECT count(*) FROM public.organisation_task_proof_submissions WHERE task_id = 'ef200000-0000-4000-8000-000000000001') <> 2
    OR (SELECT status FROM public.organisation_task_proof_submissions WHERE id = first_submission) <> 'rejected'
    OR (SELECT status FROM public.organisation_task_proof_submissions WHERE id = second_submission) <> 'approved'
    OR NOT EXISTS (
      SELECT 1 FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000001'
        AND kind = 'proof_rejected'
        AND recipient_id = 'ef000000-0000-4000-8000-000000000002'
    )
    OR NOT EXISTS (
      SELECT 1 FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000001'
        AND kind = 'proof_approved'
        AND recipient_id = 'ef000000-0000-4000-8000-000000000002'
    ) THEN
    RAISE EXCEPTION 'Approval and resubmission history was not preserved';
  END IF;

  BEGIN
    PERFORM public.register_organisation_task_proof(
      'ef100000-0000-4000-8000-000000000002',
      'ef000000-0000-4000-8000-000000000002',
      'ef200000-0000-4000-8000-000000000001',
      'ef300000-0000-4000-8000-000000000003',
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'id', first_file,
          'fileName', 'evidence.pdf',
          'contentType', 'application/pdf',
          'fileSize', 5,
          'sha256', repeat('c', 64)
        )
      )
    );
    RAISE EXCEPTION 'Cross-Workspace proof submission was allowed';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  PERFORM public.process_organisation_task_reminders(
    '2027-01-01 06:59:00+00'::timestamptz
  );
  IF EXISTS (SELECT 1 FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000004'
        AND kind = 'task_reminder') THEN
    RAISE EXCEPTION 'Reminder was sent before the configured local reminder time';
  END IF;
  PERFORM public.process_organisation_task_reminders(
    '2027-01-01 07:00:00+00'::timestamptz
  );
  PERFORM public.process_organisation_task_reminders(
    '2027-01-01 07:00:00+00'::timestamptz
  );
  IF (SELECT count(*) FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000002'
        AND kind = 'task_reminder') <> 0 THEN
    RAISE EXCEPTION 'Low-priority task was reminded before the due date';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000004'
        AND kind = 'task_reminder') THEN
    RAISE EXCEPTION 'High-priority reminder was sent before its configured due-date time';
  END IF;
  UPDATE public.organisation_task_reminder_preferences
  SET overdue_enabled = false
  WHERE organisation_id = 'ef100000-0000-4000-8000-000000000001'
    AND user_id = 'ef000000-0000-4000-8000-000000000002';
  PERFORM public.process_organisation_task_reminders(
    '2027-01-02 07:00:00+00'::timestamptz
  );
  IF EXISTS (SELECT 1 FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000003'
        AND recipient_id = 'ef000000-0000-4000-8000-000000000002'
        AND kind = 'task_overdue'
        AND event_key = 'overdue:2027-01-02') THEN
    RAISE EXCEPTION 'Disabled overdue reminders were sent to the Member';
  END IF;
  UPDATE public.organisation_task_reminder_preferences
  SET overdue_enabled = true
  WHERE organisation_id = 'ef100000-0000-4000-8000-000000000001'
    AND user_id = 'ef000000-0000-4000-8000-000000000002';
  IF EXISTS (SELECT 1 FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000005'
        AND kind = 'task_reminder') THEN
    RAISE EXCEPTION 'Medium-priority task was reminded three days before its deadline';
  END IF;
  PERFORM public.process_organisation_task_reminders(
    '2027-01-03 07:00:00+00'::timestamptz
  );
  PERFORM public.process_organisation_task_reminders(
    '2027-01-03 07:00:00+00'::timestamptz
  );
  IF EXISTS (SELECT 1 FROM public.organisation_task_notifications
      WHERE task_id IN (
        'ef200000-0000-4000-8000-000000000004',
        'ef200000-0000-4000-8000-000000000005'
      )
        AND kind = 'task_reminder') THEN
    RAISE EXCEPTION 'Reminder was sent before the configured due-date time';
  END IF;
  PERFORM public.process_organisation_task_reminders(
    '2027-01-04 06:59:00+00'::timestamptz
  );
  IF EXISTS (SELECT 1 FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000004'
        AND kind = 'task_reminder') THEN
    RAISE EXCEPTION 'Reminder was sent before the configured local time';
  END IF;
  PERFORM public.process_organisation_task_reminders(
    '2027-01-04 07:00:00+00'::timestamptz
  );
  PERFORM public.process_organisation_task_reminders(
    '2027-01-04 07:00:00+00'::timestamptz
  );
  IF (SELECT count(*) FROM public.organisation_task_notifications
      WHERE task_id IN (
        'ef200000-0000-4000-8000-000000000002',
        'ef200000-0000-4000-8000-000000000004',
        'ef200000-0000-4000-8000-000000000005'
      )
        AND kind = 'task_reminder'
        AND event_key = 'repeat:20270104070000') <> 3 THEN
    RAISE EXCEPTION 'Due-date reminder rules or duplicate prevention failed';
  END IF;
  PERFORM public.process_organisation_task_reminders(
    '2027-01-04 07:05:00+00'::timestamptz
  );
  IF (SELECT count(*) FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000004'
        AND kind = 'task_reminder'
        AND event_key = 'repeat:20270104070500') <> 1 THEN
    RAISE EXCEPTION 'High-priority reminder did not repeat after five minutes';
  END IF;
  PERFORM public.process_organisation_task_reminders(
    '2027-01-04 08:00:00+00'::timestamptz
  );
  IF (SELECT count(*) FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000005'
        AND kind = 'task_reminder'
        AND event_key = 'repeat:20270104080000') <> 1 THEN
    RAISE EXCEPTION 'Medium-priority reminder did not repeat after one hour';
  END IF;
  PERFORM public.process_organisation_task_reminders(
    '2027-01-04 12:00:00+00'::timestamptz
  );
  IF (SELECT count(*) FROM public.organisation_task_notifications
      WHERE task_id = 'ef200000-0000-4000-8000-000000000002'
        AND kind = 'task_reminder'
        AND event_key = 'repeat:20270104120000') <> 1 THEN
    RAISE EXCEPTION 'Low-priority reminder did not repeat after five hours';
  END IF;
  UPDATE public.organisation_task_reminder_preferences
  SET reminders_enabled = false
  WHERE organisation_id = 'ef100000-0000-4000-8000-000000000001'
    AND user_id = 'ef000000-0000-4000-8000-000000000002';
  PERFORM public.process_organisation_task_reminders(
    '2027-01-05 07:00:00+00'::timestamptz
  );
  IF EXISTS (SELECT 1 FROM public.organisation_task_notifications
        WHERE task_id = 'ef200000-0000-4000-8000-000000000007'
          AND recipient_id = 'ef000000-0000-4000-8000-000000000002'
          AND kind = 'task_reminder') THEN
    RAISE EXCEPTION 'Disabled reminders were sent to the Member';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.organisation_task_notifications
    WHERE task_id = 'ef200000-0000-4000-8000-000000000003'
      AND recipient_id = 'ef000000-0000-4000-8000-000000000001'
      AND kind = 'task_overdue'
  ) THEN
    RAISE EXCEPTION 'Manager overdue reminder was not created';
  END IF;

  UPDATE public.organisation_tasks
  SET voice_note_path = 'ef100000-0000-4000-8000-000000000001/voice/ef200000-0000-4000-8000-000000000004/voice.webm',
      voice_note_name = 'voice.webm',
      voice_note_content_type = 'audio/webm',
      voice_note_size = 100
  WHERE id = 'ef200000-0000-4000-8000-000000000004';
  BEGIN
    UPDATE public.organisation_tasks
    SET voice_note_content_type = NULL
    WHERE id = 'ef200000-0000-4000-8000-000000000004';
    RAISE EXCEPTION 'Incomplete voice-note metadata was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  BEGIN
    UPDATE public.organisation_tasks
    SET voice_note_path = 'ef100000-0000-4000-8000-000000000002/voice/foreign.webm'
    WHERE id = 'ef200000-0000-4000-8000-000000000004';
    RAISE EXCEPTION 'Cross-Workspace voice-note path was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  UPDATE public.organisation_tasks
  SET status = 'rejected', response_note = 'Cannot accept this assignment.'
  WHERE id = 'ef200000-0000-4000-8000-000000000003';
  IF NOT EXISTS (
    SELECT 1 FROM public.organisation_task_notifications
    WHERE task_id = 'ef200000-0000-4000-8000-000000000003'
      AND recipient_id = 'ef000000-0000-4000-8000-000000000001'
      AND kind = 'assignment_rejected'
      AND message = 'Cannot accept this assignment.'
  ) THEN
    RAISE EXCEPTION 'Assignment rejection notification was not created';
  END IF;

  BEGIN
    UPDATE public.organisations
    SET branding_settings = '{"primaryColor":"invalid"}'::jsonb
    WHERE id = 'ef100000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Invalid Workspace branding colour was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  IF (SELECT "public" FROM storage.buckets WHERE id = 'workspace-task-attachments') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Task attachment storage must be private';
  END IF;

  UPDATE public.organisations
  SET branding_settings = jsonb_build_object(
    'primaryColor', '#112233',
    'accentColor', '#AABBCC',
    'logoStoragePath', 'ef100000-0000-4000-8000-000000000001/branding/logo.png'
  )
  WHERE id = 'ef100000-0000-4000-8000-000000000001';
END;
$test$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'ef000000-0000-4000-8000-000000000002', true);
DO $access_test$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.organisation_tasks
    WHERE id = 'ef200000-0000-4000-8000-000000000006'
  ) THEN
    RAISE EXCEPTION 'Member read a task from another Workspace';
  END IF;

  IF EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id = 'workspace-task-attachments'
  ) THEN
    RAISE EXCEPTION 'Member accessed private task evidence directly';
  END IF;

  BEGIN
    UPDATE public.organisations
    SET branding_settings = '{"primaryColor":"#112233"}'::jsonb
    WHERE id = 'ef100000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Member changed Workspace branding';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    UPDATE public.organisation_tasks
    SET voice_note_path = 'ef100000-0000-4000-8000-000000000001/voice/unauthorized.webm'
    WHERE id = 'ef200000-0000-4000-8000-000000000004';
    RAISE EXCEPTION 'Member changed a voice-note assignment directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$access_test$;
RESET ROLE;

ROLLBACK;
