-- Run against an isolated database with both Workspace record policy migrations.
BEGIN;

INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
VALUES
  ('e0000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'crud-manager@example.invalid', '{}', now(), now()),
  ('e0000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'crud-member@example.invalid', '{}', now(), now()),
  ('e0000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'crud-admin@example.invalid', '{}', now(), now()),
  ('e0000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'crud-other@example.invalid', '{}', now(), now());
INSERT INTO public.profiles (id, display_name, active)
VALUES
  ('e0000000-0000-4000-8000-000000000001', 'Manager', true),
  ('e0000000-0000-4000-8000-000000000002', 'Member', true),
  ('e0000000-0000-4000-8000-000000000003', 'Administrator', true),
  ('e0000000-0000-4000-8000-000000000004', 'Other manager', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organisations (id, name, status)
VALUES
  ('e1000000-0000-4000-8000-000000000001', 'CRUD test A', 'active'),
  ('e1000000-0000-4000-8000-000000000002', 'CRUD test B', 'active');
INSERT INTO public.platform_roles (user_id, role)
VALUES ('e0000000-0000-4000-8000-000000000003', 'administrator');
INSERT INTO public.organisation_memberships (organisation_id, user_id, role, active)
VALUES
  ('e1000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', 'client_administrator', true),
  ('e1000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', 'client_user', true),
  ('e1000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000004', 'client_administrator', true);
INSERT INTO public.organisation_records (id, organisation_id, name, category, category2, expiry_date, status, risk, escalation_level)
VALUES
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'Existing A', 'COIDA', 'Certificate', '2030-01-01', 'Current', 'Low', 'Normal'),
  ('e2000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000002', 'Existing B', 'COIDA', 'Certificate', '2030-01-01', 'Current', 'Low', 'Normal');

SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000001', true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE affected integer;
BEGIN
  IF (SELECT count(*) FROM public.organisation_records) <> 1 THEN
    RAISE EXCEPTION 'Manager must see only assigned Workspace records';
  END IF;
  INSERT INTO public.organisation_records (organisation_id, name, category, category2, expiry_date, status, risk, escalation_level, created_by, updated_by)
  VALUES ('e1000000-0000-4000-8000-000000000001', 'Manager created', 'COIDA', 'Certificate', '2030-01-01', 'Current', 'Low', 'Normal', auth.uid(), auth.uid());
  IF NOT EXISTS (SELECT 1 FROM public.organisation_audit_events WHERE record_name = 'Manager created') THEN
    RAISE EXCEPTION 'Manager creation was not audited';
  END IF;
  UPDATE public.organisation_records SET name = 'Manager edited', updated_by = auth.uid()
    WHERE id = 'e2000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Manager edit failed'; END IF;
  UPDATE public.organisation_records SET expiry_date = '2031-01-01', updated_by = auth.uid()
    WHERE id = 'e2000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Manager renewal failed'; END IF;
  IF (SELECT count(*) FROM public.organisation_audit_events WHERE record_id = 'e2000000-0000-4000-8000-000000000001') < 2 THEN
    RAISE EXCEPTION 'Manager changes were not audited';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organisation_audit_events WHERE organisation_id = 'e1000000-0000-4000-8000-000000000002') THEN
    RAISE EXCEPTION 'Cross-Workspace history visible';
  END IF;
  UPDATE public.organisation_records SET name = 'Forbidden', updated_by = auth.uid()
    WHERE id = 'e2000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Cross-Workspace update allowed'; END IF;
  UPDATE public.organisation_records SET expiry_date = '2032-01-01', updated_by = auth.uid()
    WHERE id = 'e2000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Cross-Workspace renewal allowed'; END IF;
  BEGIN
    INSERT INTO public.organisation_records (organisation_id, name, category, category2, expiry_date, status, risk, escalation_level, created_by, updated_by)
    VALUES ('e1000000-0000-4000-8000-000000000002', 'Forbidden', 'COIDA', 'Certificate', '2030-01-01', 'Current', 'Low', 'Normal', auth.uid(), auth.uid());
    RAISE EXCEPTION 'Cross-Workspace creation allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000002', true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE affected integer;
BEGIN
  IF (SELECT count(*) FROM public.organisation_records) <> 2 THEN
    RAISE EXCEPTION 'Member must see all and only assigned Workspace records';
  END IF;
  INSERT INTO public.organisation_records (organisation_id, name, category, category2, expiry_date, status, risk, escalation_level, created_by, updated_by)
  VALUES ('e1000000-0000-4000-8000-000000000001', 'Member created', 'COIDA', 'Certificate', '2030-01-01', 'Current', 'Low', 'Normal', auth.uid(), auth.uid());
  IF NOT EXISTS (SELECT 1 FROM public.organisation_audit_events WHERE record_name = 'Member created') THEN
    RAISE EXCEPTION 'Member creation history unavailable';
  END IF;
  UPDATE public.organisation_records SET name = 'Member edited', updated_by = auth.uid()
    WHERE id = 'e2000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Member edit failed'; END IF;
  UPDATE public.organisation_records SET expiry_date = '2032-01-01', updated_by = auth.uid()
    WHERE id = 'e2000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Member renewal failed'; END IF;
  IF (SELECT count(*) FROM public.organisation_audit_events WHERE record_id = 'e2000000-0000-4000-8000-000000000001') < 4 THEN
    RAISE EXCEPTION 'Member edit and renewal history unavailable';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organisation_records WHERE organisation_id = 'e1000000-0000-4000-8000-000000000002')
    OR EXISTS (SELECT 1 FROM public.organisation_audit_events WHERE organisation_id = 'e1000000-0000-4000-8000-000000000002') THEN
    RAISE EXCEPTION 'Member can see foreign Workspace records or history';
  END IF;
  UPDATE public.organisation_records SET name = 'Forbidden', updated_by = auth.uid()
    WHERE id = 'e2000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Member cross-Workspace edit allowed'; END IF;
  UPDATE public.organisation_records SET expiry_date = '2033-01-01', updated_by = auth.uid()
    WHERE id = 'e2000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Member cross-Workspace renewal allowed'; END IF;
  BEGIN
    INSERT INTO public.organisation_records (organisation_id, name, category, category2, expiry_date, status, risk, escalation_level, created_by, updated_by)
    VALUES ('e1000000-0000-4000-8000-000000000002', 'Forbidden', 'COIDA', 'Certificate', '2030-01-01', 'Current', 'Low', 'Normal', auth.uid(), auth.uid());
    RAISE EXCEPTION 'Member cross-Workspace creation allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.organisation_memberships SET role = 'client_administrator'
      WHERE organisation_id = 'e1000000-0000-4000-8000-000000000001' AND user_id = auth.uid();
    RAISE EXCEPTION 'Member can manage Workspace roles';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;
RESET ROLE;

INSERT INTO public.organisation_memberships (organisation_id, user_id, role, active)
VALUES ('e1000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', 'client_user', true);
SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000002', true);
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organisation_records WHERE id = 'e2000000-0000-4000-8000-000000000002') THEN
    RAISE EXCEPTION 'Member with a separate active membership cannot access Workspace B';
  END IF;
END;
$test$;
RESET ROLE;
UPDATE public.organisation_memberships SET active = false
WHERE organisation_id = 'e1000000-0000-4000-8000-000000000002'
  AND user_id = 'e0000000-0000-4000-8000-000000000002';
SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000002', true);
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.organisation_records WHERE id = 'e2000000-0000-4000-8000-000000000002') THEN
    RAISE EXCEPTION 'Inactive membership retained Workspace B access';
  END IF;
END;
$test$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000003', true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE affected integer;
BEGIN
  IF (SELECT count(*) FROM public.organisation_records) <> 0 THEN
    RAISE EXCEPTION 'Administrator without membership gained record access';
  END IF;
  UPDATE public.organisation_records SET name = 'Forbidden', updated_by = auth.uid()
    WHERE id = 'e2000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Administrator without membership updated a record'; END IF;
  BEGIN
    INSERT INTO public.organisation_records (organisation_id, name, category, category2, expiry_date, status, risk, escalation_level, created_by, updated_by)
    VALUES ('e1000000-0000-4000-8000-000000000001', 'Forbidden', 'COIDA', 'Certificate', '2030-01-01', 'Current', 'Low', 'Normal', auth.uid(), auth.uid());
    RAISE EXCEPTION 'Administrator without membership created a record';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;
RESET ROLE;

UPDATE public.profiles SET active = false WHERE id = 'e0000000-0000-4000-8000-000000000001';
SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000001', true);
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.organisation_records) THEN
    RAISE EXCEPTION 'Inactive Manager retained record access';
  END IF;
END;
$test$;
RESET ROLE;
ROLLBACK;
