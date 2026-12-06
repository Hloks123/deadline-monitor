-- Run only against a disposable database. All fictional fixtures are rolled back.
BEGIN;
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
VALUES
  ('f4000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'folder-owner@example.invalid', '{}', now(), now()),
  ('f4000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'folder-other@example.invalid', '{}', now(), now()),
  ('f4000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'folder-member@example.invalid', '{}', now(), now());
INSERT INTO public.profiles (id, display_name, active) VALUES
  ('f4000000-0000-4000-8000-000000000001', 'Folder owner', true),
  ('f4000000-0000-4000-8000-000000000002', 'Other workspace', true),
  ('f4000000-0000-4000-8000-000000000003', 'Folder member', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organisations (id, name, status) VALUES
  ('f5000000-0000-4000-8000-000000000001', 'Fictional A', 'active'),
  ('f5000000-0000-4000-8000-000000000002', 'Fictional B', 'active');
INSERT INTO public.organisation_memberships (organisation_id, user_id, role, active) VALUES
  ('f5000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001', 'client_administrator', true),
  ('f5000000-0000-4000-8000-000000000002', 'f4000000-0000-4000-8000-000000000002', 'client_administrator', true),
  ('f5000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000003', 'client_user', true);
INSERT INTO public.workspace_document_folders (id, organisation_id, parent_id, name, template_key, created_by) VALUES
  ('f6000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000001', NULL, 'Root', 'root', 'f4000000-0000-4000-8000-000000000001'),
  ('f6000000-0000-4000-8000-000000000002', 'f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000001', 'Child', 'root/child', 'f4000000-0000-4000-8000-000000000001'),
  ('f6000000-0000-4000-8000-000000000003', 'f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000002', 'Nested', NULL, 'f4000000-0000-4000-8000-000000000001'),
  ('f6000000-0000-4000-8000-000000000004', 'f5000000-0000-4000-8000-000000000001', NULL, 'Empty', NULL, 'f4000000-0000-4000-8000-000000000001'),
  ('f6000000-0000-4000-8000-000000000005', 'f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000002', 'Previously deleted folder', NULL, 'f4000000-0000-4000-8000-000000000001');
UPDATE public.workspace_document_folders SET archived_at = now()
  WHERE id = 'f6000000-0000-4000-8000-000000000005';
INSERT INTO public.workspace_document_template_selections (organisation_id, template_key, folder_id, selected_by) VALUES
  ('f5000000-0000-4000-8000-000000000001', 'root', 'f6000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001');
INSERT INTO public.workspace_documents (id, organisation_id, folder_id, display_name, category, expiry_date, created_by, archived_at)
VALUES
  ('f7000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000003', 'Fictional document', 'Test', '2030-01-01', 'f4000000-0000-4000-8000-000000000001', NULL),
  ('f7000000-0000-4000-8000-000000000002', 'f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000002', 'Previously deleted', 'Test', NULL, 'f4000000-0000-4000-8000-000000000001', now());
INSERT INTO public.workspace_document_versions
  (id, organisation_id, document_id, version_number, original_filename, content_type, size_bytes, checksum, storage_path, uploaded_by, status, idempotency_key)
VALUES
  ('f8000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000001', 'f7000000-0000-4000-8000-000000000001', 1, 'fictional.txt', 'text/plain', 1, repeat('a',64), 'f5000000-0000-4000-8000-000000000001/f8000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001', 'ready', 'f9000000-0000-4000-8000-000000000001'),
  ('f8000000-0000-4000-8000-000000000002', 'f5000000-0000-4000-8000-000000000001', 'f7000000-0000-4000-8000-000000000001', 2, 'fictional-v2.txt', 'text/plain', 1, repeat('b',64), 'f5000000-0000-4000-8000-000000000001/f8000000-0000-4000-8000-000000000002', 'f4000000-0000-4000-8000-000000000001', 'ready', 'f9000000-0000-4000-8000-000000000002');
INSERT INTO public.organisation_records (id, organisation_id, name, category, expiry_date, status, risk, escalation_level)
VALUES ('fa000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000001', 'Fictional record', 'COIDA', '2030-01-01', 'Current', 'Low', 'Normal');
INSERT INTO public.workspace_document_record_links (organisation_id, document_id, record_id, created_by)
VALUES ('f5000000-0000-4000-8000-000000000001', 'f7000000-0000-4000-8000-000000000001', 'fa000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001');
INSERT INTO storage.objects (bucket_id, name)
VALUES
  ('workspace-documents', 'f5000000-0000-4000-8000-000000000001/f8000000-0000-4000-8000-000000000001'),
  ('workspace-documents', 'f5000000-0000-4000-8000-000000000001/f8000000-0000-4000-8000-000000000002');

SELECT set_config('request.jwt.claim.sub', 'f4000000-0000-4000-8000-000000000001', true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE w uuid := 'f5000000-0000-4000-8000-000000000001';
DECLARE root uuid := 'f6000000-0000-4000-8000-000000000001';
DECLARE child uuid := 'f6000000-0000-4000-8000-000000000002';
DECLARE empty_folder uuid := 'f6000000-0000-4000-8000-000000000004';
DECLARE replacement uuid;
BEGIN
  PERFORM public.update_workspace_document_folder(w, empty_folder, 'archive');
  PERFORM public.update_workspace_document_folder(w, empty_folder, 'archive');
  PERFORM public.update_workspace_document_folder(w, empty_folder, 'restore');
  PERFORM public.update_workspace_document_folder(w, empty_folder, 'restore');
  IF (SELECT count(*) FROM public.workspace_document_audit_events WHERE entity_id = empty_folder) <> 2 THEN
    RAISE EXCEPTION 'Repeated empty-folder requests produced duplicate audit events';
  END IF;
  PERFORM public.update_workspace_document_folder(w, root, 'archive');
  PERFORM public.update_workspace_document_folder(w, root, 'archive');
  IF (SELECT count(*) FROM public.workspace_document_folders WHERE id IN (root, child, 'f6000000-0000-4000-8000-000000000003') AND archived_at IS NOT NULL) <> 3
    OR NOT EXISTS (SELECT 1 FROM public.workspace_documents WHERE id = 'f7000000-0000-4000-8000-000000000001' AND archived_at IS NOT NULL)
    OR (SELECT count(*) FROM public.workspace_document_versions WHERE document_id = 'f7000000-0000-4000-8000-000000000001') <> 2
    OR (SELECT count(*) FROM public.workspace_document_record_links WHERE document_id = 'f7000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'Recursive deletion or document preservation failed';
  END IF;
  BEGIN
    PERFORM public.update_workspace_document_folder(w, child, 'restore');
    RAISE EXCEPTION 'Nested folder restored separately';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub', 'f4000000-0000-4000-8000-000000000002', true);
  BEGIN
    PERFORM public.update_workspace_document_folder(w, root, 'restore');
    RAISE EXCEPTION 'Cross-Workspace restore allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub', 'f4000000-0000-4000-8000-000000000001', true);
  replacement := public.create_workspace_document_folder(w, NULL, 'Root', 'root');
  BEGIN
    PERFORM public.update_workspace_document_folder(w, root, 'restore');
    RAISE EXCEPTION 'Restore ignored name or template conflict';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.workspace_document_folders WHERE id IN (root, child) AND archived_at IS NULL)
    OR EXISTS (SELECT 1 FROM public.workspace_documents WHERE id = 'f7000000-0000-4000-8000-000000000001' AND archived_at IS NULL) THEN
    RAISE EXCEPTION 'Conflicting restore partially restored the hierarchy';
  END IF;
  PERFORM public.update_workspace_document_folder(w, replacement, 'rename', 'Replacement', NULL);
  -- The template also conflicts even after a rename.
  BEGIN
    PERFORM public.update_workspace_document_folder(w, root, 'restore');
    RAISE EXCEPTION 'Restore ignored template conflict';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  PERFORM public.update_workspace_document_folder(w, replacement, 'archive');
  PERFORM public.update_workspace_document_folder(w, root, 'restore');
  PERFORM public.update_workspace_document_folder(w, root, 'restore');
  IF (SELECT count(*) FROM public.workspace_document_folders WHERE id IN (root, child, 'f6000000-0000-4000-8000-000000000003') AND archived_at IS NULL) <> 3
    OR NOT EXISTS (SELECT 1 FROM public.workspace_documents WHERE id = 'f7000000-0000-4000-8000-000000000001' AND archived_at IS NULL AND expiry_date = '2030-01-01' AND folder_id = 'f6000000-0000-4000-8000-000000000003')
    OR NOT EXISTS (SELECT 1 FROM public.workspace_documents WHERE id = 'f7000000-0000-4000-8000-000000000002' AND archived_at IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM public.workspace_document_folders WHERE id = 'f6000000-0000-4000-8000-000000000005' AND archived_at IS NOT NULL)
    OR (SELECT count(*) FROM public.workspace_document_versions WHERE document_id = 'f7000000-0000-4000-8000-000000000001') <> 2
    OR (SELECT count(*) FROM storage.objects WHERE bucket_id = 'workspace-documents'
      AND name IN ('f5000000-0000-4000-8000-000000000001/f8000000-0000-4000-8000-000000000001',
        'f5000000-0000-4000-8000-000000000001/f8000000-0000-4000-8000-000000000002')) <> 2
    OR (SELECT count(*) FROM public.workspace_document_audit_events WHERE entity_id = root AND action IN ('archive', 'restore')) <> 2 THEN
    RAISE EXCEPTION 'Restore, metadata, previous deletion or audit failed';
  END IF;
END;
$test$;
SELECT set_config('request.jwt.claim.sub', 'f4000000-0000-4000-8000-000000000003', true);
DO $test$
BEGIN
  PERFORM public.update_workspace_document_folder('f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000001', 'archive');
  PERFORM public.update_workspace_document_folder('f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000001', 'restore');
  IF NOT EXISTS (SELECT 1 FROM public.workspace_document_audit_events
    WHERE entity_id = 'f6000000-0000-4000-8000-000000000001'
      AND actor_id = 'f4000000-0000-4000-8000-000000000003' AND action = 'restore') THEN
    RAISE EXCEPTION 'Member folder deletion or restore failed';
  END IF;
END;
$test$;
SELECT set_config('request.jwt.claim.sub', 'f4000000-0000-4000-8000-000000000001', true);
SELECT public.update_workspace_document_folder('f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000004', 'archive');
RESET ROLE;
UPDATE public.workspace_document_folder_deletions SET deleted_at = now() - interval '30 days'
  WHERE root_folder_id = 'f6000000-0000-4000-8000-000000000004' AND restored_at IS NULL;
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  BEGIN
    PERFORM public.update_workspace_document_folder('f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000004', 'restore');
    RAISE EXCEPTION 'Expired deletion was restored';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$test$;

SELECT set_config('request.jwt.claim.sub', 'f4000000-0000-4000-8000-000000000002', true);
DO $test$
BEGIN
  BEGIN
    PERFORM public.update_workspace_document_folder('f5000000-0000-4000-8000-000000000001', 'f6000000-0000-4000-8000-000000000001', 'archive');
    RAISE EXCEPTION 'Cross-Workspace deletion allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.workspace_document_versions WHERE document_id = 'f7000000-0000-4000-8000-000000000001')
    OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'workspace-documents') THEN
    RAISE EXCEPTION 'Cross-Workspace document or object access allowed';
  END IF;
END;
$test$;
RESET ROLE;
DO $test$
BEGIN
  IF (SELECT public FROM storage.buckets WHERE id = 'workspace-documents') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Documents bucket is not private';
  END IF;
END;
$test$;
ROLLBACK;
