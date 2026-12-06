-- Test-only grants and fixtures are rolled back; run only against an isolated database.
BEGIN;
GRANT SELECT, UPDATE ON public.workspace_document_upload_staging TO service_role;
GRANT SELECT ON public.workspace_document_versions, public.workspace_document_record_links TO service_role;
GRANT SELECT, UPDATE ON public.organisation_memberships TO service_role;
INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
VALUES
  ('e4000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'doc-manager@example.invalid', '{}', now(), now()),
  ('e4000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'doc-member@example.invalid', '{}', now(), now()),
  ('e4000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'doc-admin@example.invalid', '{}', now(), now()),
  ('e4000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'doc-other@example.invalid', '{}', now(), now()),
  ('e4000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'doc-consultant@example.invalid', '{}', now(), now());
INSERT INTO public.profiles (id, display_name, active)
VALUES
  ('e4000000-0000-4000-8000-000000000001', 'Manager', true),
  ('e4000000-0000-4000-8000-000000000002', 'Member', true),
  ('e4000000-0000-4000-8000-000000000003', 'Administrator', true),
  ('e4000000-0000-4000-8000-000000000004', 'Other', true),
  ('e4000000-0000-4000-8000-000000000005', 'Consultant', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organisations (id, name, status)
VALUES
  ('e5000000-0000-4000-8000-000000000001', 'Document test A', 'active'),
  ('e5000000-0000-4000-8000-000000000002', 'Document test B', 'active');
INSERT INTO public.platform_roles (user_id, role)
VALUES
  ('e4000000-0000-4000-8000-000000000003', 'administrator'),
  ('e4000000-0000-4000-8000-000000000005', 'main_consultant');
INSERT INTO public.organisation_memberships (organisation_id, user_id, role, active)
VALUES
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'client_administrator', true),
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000002', 'client_user', true),
  ('e5000000-0000-4000-8000-000000000002', 'e4000000-0000-4000-8000-000000000004', 'client_administrator', true),
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000005', 'client_user', true);
INSERT INTO public.workspace_documents (id, organisation_id, display_name, created_by)
VALUES
  ('e6000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'A', 'e4000000-0000-4000-8000-000000000001'),
  ('e6000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000002', 'B', 'e4000000-0000-4000-8000-000000000004');
INSERT INTO public.organisation_records (id, organisation_id, name, category, expiry_date, status, risk, escalation_level)
VALUES
  ('e9000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'Record A', 'COIDA', '2030-01-01', 'Current', 'Low', 'Normal'),
  ('e9000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000002', 'Record B', 'COIDA', '2030-01-01', 'Current', 'Low', 'Normal');
INSERT INTO public.workspace_document_versions
  (id, organisation_id, document_id, version_number, original_filename, content_type, size_bytes, checksum, storage_path, uploaded_by, status, idempotency_key)
VALUES
  ('e7000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001', 1, 'fictional.txt', 'text/plain', 1, repeat('a',64), 'e5000000-0000-4000-8000-000000000001/e7000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'ready', 'e8000000-0000-4000-8000-000000000001'),
  ('e7000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000002', 'e6000000-0000-4000-8000-000000000002', 1, 'fictional.txt', 'text/plain', 1, repeat('b',64), 'e5000000-0000-4000-8000-000000000002/e7000000-0000-4000-8000-000000000002', 'e4000000-0000-4000-8000-000000000004', 'ready', 'e8000000-0000-4000-8000-000000000002');
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('workspace-documents', 'e5000000-0000-4000-8000-000000000001/e7000000-0000-4000-8000-000000000001'),
  ('workspace-documents', 'e5000000-0000-4000-8000-000000000002/e7000000-0000-4000-8000-000000000002');

SELECT set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000001', true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE root_folder uuid; child_folder uuid; upload_batch uuid := 'eb000000-0000-4000-8000-000000000001';
BEGIN
  IF (SELECT count(*) FROM public.workspace_documents) <> 1
    OR (SELECT count(*) FROM storage.objects WHERE bucket_id = 'workspace-documents') <> 1 THEN
    RAISE EXCEPTION 'Manager isolation failed';
  END IF;
  root_folder := public.create_workspace_document_folder('e5000000-0000-4000-8000-000000000001', NULL, 'Tax', 'tax');
  child_folder := public.create_workspace_document_folder('e5000000-0000-4000-8000-000000000001', root_folder, 'VAT', 'tax/vat');
  PERFORM public.create_workspace_document_upload_batch('e5000000-0000-4000-8000-000000000001', upload_batch);
  PERFORM public.create_workspace_document_upload_batch('e5000000-0000-4000-8000-000000000001', upload_batch);
  PERFORM public.record_workspace_document_upload_result(
    'e5000000-0000-4000-8000-000000000001', upload_batch, 'e8000000-0000-4000-8000-000000000001',
    'fictional.txt', 'pending', NULL, NULL
  );
  PERFORM public.record_workspace_document_upload_result(
    'e5000000-0000-4000-8000-000000000001', upload_batch, 'e8000000-0000-4000-8000-000000000001',
    'fictional.txt', 'uploaded', 'e7000000-0000-4000-8000-000000000001', NULL
  );
  PERFORM public.record_workspace_document_upload_result(
    'e5000000-0000-4000-8000-000000000001', upload_batch, 'e8000000-0000-4000-8000-000000000001',
    'fictional.txt', 'failed', NULL, 'interrupted'
  );
  IF (SELECT count(*) FROM public.workspace_document_upload_batches WHERE id = upload_batch) <> 1
    OR (SELECT status FROM public.workspace_document_upload_results
      WHERE organisation_id = 'e5000000-0000-4000-8000-000000000001'
        AND idempotency_key = 'e8000000-0000-4000-8000-000000000001') <> 'uploaded' THEN
    RAISE EXCEPTION 'Upload history replay downgraded a finalized result';
  END IF;
  BEGIN
    PERFORM public.update_workspace_document_folder('e5000000-0000-4000-8000-000000000001', root_folder, 'move', NULL, child_folder);
    RAISE EXCEPTION 'Circular move was allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Circular move was allowed' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.create_workspace_document_folder('e5000000-0000-4000-8000-000000000001', root_folder, 'vat', NULL);
    RAISE EXCEPTION 'Duplicate folder was allowed';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  PERFORM public.update_workspace_document_folder('e5000000-0000-4000-8000-000000000001', child_folder, 'archive');
  PERFORM public.update_workspace_document_folder('e5000000-0000-4000-8000-000000000001', child_folder, 'restore');
  IF (SELECT count(*) FROM public.workspace_document_audit_events) <> 5 THEN
    RAISE EXCEPTION 'Folder history missing';
  END IF;
  PERFORM public.set_workspace_document_record_link('e5000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001', 'e9000000-0000-4000-8000-000000000001', true);
  IF (SELECT count(*) FROM public.workspace_document_record_links) <> 1 THEN RAISE EXCEPTION 'Link missing'; END IF;
  BEGIN
    PERFORM public.set_workspace_document_record_link('e5000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001', 'e9000000-0000-4000-8000-000000000002', true);
    RAISE EXCEPTION 'Cross-Workspace record link was allowed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM public.set_workspace_document_record_link('e5000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001', 'e9000000-0000-4000-8000-000000000001', false);
  IF EXISTS (SELECT 1 FROM public.workspace_document_record_links) THEN RAISE EXCEPTION 'Unlink failed'; END IF;
  IF (SELECT count(*) FROM public.workspace_document_audit_events) <> 7 THEN RAISE EXCEPTION 'Link history missing'; END IF;
  BEGIN
    PERFORM public.create_workspace_document_folder('e5000000-0000-4000-8000-000000000002', NULL, 'Forbidden', NULL);
    RAISE EXCEPTION 'Cross-Workspace folder creation was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name) VALUES ('workspace-documents', 'forged');
    RAISE EXCEPTION 'Direct storage upload was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.workspace_documents WHERE id = 'e6000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Permanent deletion was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.list_workspace_document_upload_cleanup(
      'e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'Authenticated users could invoke service-only recovery';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;

SAVEPOINT document_management_test;
DO $test$
DECLARE workspace uuid := 'e5000000-0000-4000-8000-000000000001';
DECLARE document_id uuid := 'e6000000-0000-4000-8000-000000000001';
DECLARE other_document uuid := 'e6000000-0000-4000-8000-000000000002';
DECLARE member_id uuid := 'e4000000-0000-4000-8000-000000000002';
DECLARE outsider uuid := 'e4000000-0000-4000-8000-000000000004';
DECLARE requirement_id uuid;
BEGIN
  PERFORM public.update_workspace_document_metadata(workspace, document_id, NULL, 'Renamed', 'Tax',
    '2026-01-01', '2027-01-01', member_id, 'pending');
  IF NOT EXISTS (SELECT 1 FROM public.workspace_documents WHERE id = document_id AND display_name = 'Renamed'
    AND responsible_user_id = member_id AND renewal_status = 'pending') THEN
    RAISE EXCEPTION 'Document metadata update failed';
  END IF;
  BEGIN
    PERFORM public.update_workspace_document_metadata(workspace, document_id, NULL, 'Invalid', 'Tax',
      NULL, NULL, outsider, 'none');
    RAISE EXCEPTION 'Unrelated responsible user was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.update_workspace_document_metadata(workspace, other_document, NULL, 'Forbidden', 'Tax',
      NULL, NULL, NULL, 'none');
    RAISE EXCEPTION 'Cross-Workspace document update was allowed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  requirement_id := public.set_workspace_required_document(workspace, NULL, 'Required certificate', NULL, false);
  IF NOT EXISTS (SELECT 1 FROM public.workspace_required_documents AS requirement
    WHERE requirement.id = requirement_id AND requirement.document_id IS NULL) THEN
    RAISE EXCEPTION 'Missing requirement was not recorded';
  END IF;
  BEGIN
    PERFORM public.set_workspace_required_document(workspace, requirement_id, 'Required certificate', other_document, false);
    RAISE EXCEPTION 'Cross-Workspace checklist document was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM public.set_workspace_required_document(workspace, requirement_id, 'Required certificate', document_id, false);
  PERFORM public.set_workspace_document_archived(workspace, document_id, true);
  PERFORM public.set_workspace_document_archived(workspace, document_id, false);
  IF (SELECT count(*) FROM public.workspace_document_audit_events WHERE entity_id = document_id
      AND action IN ('metadata_updated', 'renamed', 'archived', 'restored')) <> 4 THEN
    RAISE EXCEPTION 'Document management audit history missing';
  END IF;
END;
$test$;
ROLLBACK TO SAVEPOINT document_management_test;

SAVEPOINT folder_contents_test;
DO $test$
DECLARE folder_id uuid;
BEGIN
  folder_id := public.create_workspace_document_folder('e5000000-0000-4000-8000-000000000001', NULL, 'Contains document', NULL);
  PERFORM public.update_workspace_document_metadata('e5000000-0000-4000-8000-000000000001',
    'e6000000-0000-4000-8000-000000000001', folder_id, 'A', '', NULL, NULL, NULL, 'none');
  PERFORM public.update_workspace_document_folder('e5000000-0000-4000-8000-000000000001', folder_id, 'archive');
  IF NOT EXISTS (SELECT 1 FROM public.workspace_documents
    WHERE id = 'e6000000-0000-4000-8000-000000000001' AND archived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Folder document was not archived';
  END IF;
  PERFORM public.update_workspace_document_folder('e5000000-0000-4000-8000-000000000001', folder_id, 'restore');
  IF NOT EXISTS (SELECT 1 FROM public.workspace_documents
    WHERE id = 'e6000000-0000-4000-8000-000000000001' AND archived_at IS NULL) THEN
    RAISE EXCEPTION 'Folder document was not restored';
  END IF;
END;
$test$;
ROLLBACK TO SAVEPOINT folder_contents_test;

RESET ROLE;
SAVEPOINT recovery_test;
SET LOCAL ROLE service_role;
DO $test$
DECLARE workspace uuid := 'e5000000-0000-4000-8000-000000000001';
DECLARE actor uuid := 'e4000000-0000-4000-8000-000000000002';
DECLARE other uuid := 'e4000000-0000-4000-8000-000000000004';
DECLARE request_key uuid := gen_random_uuid();
DECLARE metadata jsonb := jsonb_build_object(
  'filename','recovery.txt', 'contentType','text/plain', 'size',1, 'checksum',repeat('f',64),
  'displayName','Recovery', 'category','Test', 'folderId',null, 'documentId',null,
  'responsibleId',null, 'issueDate',null, 'expiryDate',null, 'recordIds','[]'::jsonb
);
DECLARE initial jsonb; retry jsonb; result jsonb; path text;
BEGIN
  initial := public.reserve_workspace_document_upload(workspace, actor, request_key, metadata);
  IF public.claim_workspace_document_upload_cleanup(workspace, actor, (initial->>'leaseId')::uuid) IS NOT NULL THEN
    RAISE EXCEPTION 'A live attempt was eligible for cleanup';
  END IF;
  INSERT INTO storage.objects (bucket_id, name) VALUES ('workspace-documents', initial->>'path');
  UPDATE public.workspace_document_upload_staging SET lease_started_at = now() - interval '6 minutes'
    WHERE organisation_id = workspace AND idempotency_key = request_key;
  path := public.claim_workspace_document_upload_cleanup(workspace, actor, (initial->>'leaseId')::uuid);
  IF path <> initial->>'path' THEN RAISE EXCEPTION 'Abandoned attempt could not be claimed'; END IF;
  BEGIN
    PERFORM public.finalize_workspace_document_upload(workspace, actor, request_key, (initial->>'leaseId')::uuid);
    RAISE EXCEPTION 'Claimed upload was finalized';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF NOT public.ack_workspace_document_upload_recovery(workspace, actor, (initial->>'leaseId')::uuid) THEN
    RAISE EXCEPTION 'Cleanup acknowledgement failed';
  END IF;
  retry := public.reserve_workspace_document_upload(workspace, actor, request_key, metadata);
  IF NOT public.ack_workspace_document_upload_cleanup(workspace, actor, request_key, (retry->>'leaseId')::uuid) THEN
    RAISE EXCEPTION 'Retry cleanup acknowledgement failed';
  END IF;
  INSERT INTO storage.objects (bucket_id, name) VALUES ('workspace-documents', retry->>'path');
  result := public.finalize_workspace_document_upload(workspace, actor, request_key, (retry->>'leaseId')::uuid);
  IF NOT EXISTS (SELECT 1 FROM public.list_workspace_document_upload_cleanup(workspace, actor)
    WHERE attempt_lease = (initial->>'leaseId')::uuid) THEN
    RAISE EXCEPTION 'Late object was no longer tracked after cleanup';
  END IF;
  IF public.claim_workspace_document_upload_cleanup(workspace, actor, (initial->>'leaseId')::uuid) <> initial->>'path' THEN
    RAISE EXCEPTION 'Late object could not be reclaimed';
  END IF;
  IF public.claim_workspace_document_upload_cleanup(workspace, actor, (retry->>'leaseId')::uuid) IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.list_workspace_document_upload_cleanup(workspace, actor)
      WHERE attempt_lease = (retry->>'leaseId')::uuid) THEN
    RAISE EXCEPTION 'Finalized object was eligible for recovery cleanup';
  END IF;
  IF public.claim_workspace_document_upload_cleanup('e5000000-0000-4000-8000-000000000002',
      other, (initial->>'leaseId')::uuid) IS NOT NULL THEN
    RAISE EXCEPTION 'Cross-Workspace cleanup was allowed';
  END IF;
  BEGIN
    PERFORM public.list_workspace_document_upload_cleanup(workspace, other);
    RAISE EXCEPTION 'Unrelated actor could list recovery attempts';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF result->>'versionId' <> retry->>'versionId' THEN RAISE EXCEPTION 'Retry version mismatch'; END IF;
END;
$test$;
RESET ROLE;
ROLLBACK TO SAVEPOINT recovery_test;

SAVEPOINT old_archive_test;
UPDATE public.workspace_documents SET archived_at = now() - interval '31 days'
  WHERE id = 'e6000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  BEGIN
    PERFORM public.set_workspace_document_archived('e5000000-0000-4000-8000-000000000001',
      'e6000000-0000-4000-8000-000000000001', false);
    RAISE EXCEPTION 'A document was restored after the 30-day window';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.workspace_document_versions
      WHERE document_id = 'e6000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'Archival removed a document version';
  END IF;
END;
$test$;
RESET ROLE;
ROLLBACK TO SAVEPOINT old_archive_test;

SELECT set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000002', true);
SET LOCAL ROLE authenticated;
DO $test$ BEGIN
  IF (SELECT count(*) FROM public.workspace_documents) <> 1 THEN RAISE EXCEPTION 'Member visibility failed'; END IF;
  PERFORM public.create_workspace_document_folder('e5000000-0000-4000-8000-000000000001', NULL, 'Member folder', NULL);
END; $test$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000003', true);
SET LOCAL ROLE authenticated;
DO $test$ BEGIN
  IF EXISTS (SELECT 1 FROM public.workspace_documents) OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'workspace-documents') THEN
    RAISE EXCEPTION 'Administrator without membership gained access';
  END IF;
  BEGIN
    PERFORM public.create_workspace_document_upload_batch(
      'e5000000-0000-4000-8000-000000000001', 'eb000000-0000-4000-8000-000000000003'
    );
    RAISE EXCEPTION 'Administrator without membership created an upload batch';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END; $test$;
RESET ROLE;
INSERT INTO public.organisation_memberships (organisation_id, user_id, role, active)
VALUES ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000003', 'client_user', true);
SET LOCAL ROLE authenticated;
DO $test$ BEGIN
  IF (SELECT count(*) FROM public.workspace_documents) <> 1 THEN RAISE EXCEPTION 'Administrator membership failed'; END IF;
  PERFORM public.create_workspace_document_upload_batch(
    'e5000000-0000-4000-8000-000000000001', 'eb000000-0000-4000-8000-000000000002'
  );
END; $test$;
RESET ROLE;
UPDATE public.organisation_memberships SET active = false
WHERE organisation_id = 'e5000000-0000-4000-8000-000000000001'
  AND user_id = 'e4000000-0000-4000-8000-000000000003';
SET LOCAL ROLE authenticated;
DO $test$ BEGIN
  IF EXISTS (SELECT 1 FROM public.workspace_documents) OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'workspace-documents') THEN
    RAISE EXCEPTION 'Removed membership retained access';
  END IF;
  BEGIN
    PERFORM public.create_workspace_document_upload_batch(
      'e5000000-0000-4000-8000-000000000001', 'eb000000-0000-4000-8000-000000000004'
    );
    RAISE EXCEPTION 'Removed membership retained upload history access';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END; $test$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000005', true);
SET LOCAL ROLE authenticated;
DO $test$ BEGIN
  IF EXISTS (SELECT 1 FROM public.workspace_documents) THEN RAISE EXCEPTION 'Consultant access was broadened'; END IF;
END; $test$;
RESET ROLE;

SET LOCAL ROLE service_role;
DO $test$
DECLARE reservation jsonb; completed jsonb; second jsonb; stale jsonb;
DECLARE workspace uuid := 'e5000000-0000-4000-8000-000000000001';
DECLARE actor uuid := 'e4000000-0000-4000-8000-000000000002';
DECLARE key1 uuid := 'ea000000-0000-4000-8000-000000000001';
DECLARE key2 uuid := 'ea000000-0000-4000-8000-000000000002';
DECLARE metadata jsonb := jsonb_build_object(
  'filename','recovery-fictional.txt', 'contentType','text/plain', 'size',1, 'checksum',repeat('c',64),
  'displayName','Fictional', 'category','Test', 'folderId',null, 'documentId',null,
  'responsibleId',null, 'issueDate',null, 'expiryDate',null, 'recordIds',jsonb_build_array('e9000000-0000-4000-8000-000000000001')
);
BEGIN
  reservation := public.reserve_workspace_document_upload(workspace, actor, key1, metadata);
  IF reservation->>'state' <> 'uploading' THEN RAISE EXCEPTION 'Reservation failed'; END IF;
  second := public.reserve_workspace_document_upload(workspace, actor, key1, metadata);
  IF second->>'state' <> 'busy' THEN RAISE EXCEPTION 'Concurrent retry was not fenced'; END IF;
  INSERT INTO storage.objects (bucket_id, name) VALUES ('workspace-documents', reservation->>'path');
  completed := public.finalize_workspace_document_upload(workspace, actor, key1, (reservation->>'leaseId')::uuid);
  second := public.reserve_workspace_document_upload(workspace, actor, key1, metadata);
  IF second->>'state' <> 'ready' OR second->>'documentId' <> completed->>'documentId' THEN
    RAISE EXCEPTION 'Completed retry created a duplicate';
  END IF;
  IF public.fail_workspace_document_upload(workspace, actor, key1,
      (reservation->>'leaseId')::uuid, (reservation->>'versionId')::uuid) THEN
    RAISE EXCEPTION 'Finalized object was eligible for cleanup';
  END IF;
  BEGIN
    PERFORM public.reserve_workspace_document_upload(workspace, actor, key1, metadata || '{"displayName":"Changed"}'::jsonb);
    RAISE EXCEPTION 'Different upload reused an idempotency key';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  metadata := jsonb_set(metadata, '{documentId}', to_jsonb(completed->>'documentId'));
  metadata := jsonb_set(metadata, '{checksum}', to_jsonb(repeat('e', 64)));
  reservation := public.reserve_workspace_document_upload(workspace, actor, key2, metadata);
  INSERT INTO storage.objects (bucket_id, name) VALUES ('workspace-documents', reservation->>'path');
  PERFORM public.finalize_workspace_document_upload(workspace, actor, key2, (reservation->>'leaseId')::uuid);
  IF (SELECT count(*) FROM public.workspace_document_versions WHERE document_id = (completed->>'documentId')::uuid) <> 2 THEN
    RAISE EXCEPTION 'New document version missing';
  END IF;
  IF (SELECT count(*) FROM public.workspace_document_record_links WHERE document_id = (completed->>'documentId')::uuid) <> 1 THEN
    RAISE EXCEPTION 'Version did not preserve links';
  END IF;
  BEGIN
    PERFORM public.reserve_workspace_document_upload(workspace, 'e4000000-0000-4000-8000-000000000004', gen_random_uuid(), metadata);
    RAISE EXCEPTION 'Unrelated actor reserved an upload';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  key2 := gen_random_uuid();
  stale := public.reserve_workspace_document_upload(workspace, actor, key2, metadata);
  UPDATE public.workspace_document_upload_staging SET lease_started_at = now() - interval '6 minutes'
    WHERE organisation_id = workspace AND idempotency_key = key2;
  second := public.reserve_workspace_document_upload(workspace, actor, key2, metadata);
  IF NOT (second->'cleanupPaths' @> jsonb_build_array(stale->>'path')) THEN
    RAISE EXCEPTION 'Stale upload cleanup path was lost';
  END IF;
  IF NOT public.fail_workspace_document_upload(workspace, actor, key2,
      (stale->>'leaseId')::uuid, (stale->>'versionId')::uuid) THEN
    RAISE EXCEPTION 'Late stale upload could not be cleaned';
  END IF;
  IF public.fail_workspace_document_upload(workspace, actor, key2,
      (stale->>'leaseId')::uuid, (second->>'versionId')::uuid) THEN
    RAISE EXCEPTION 'Stale lease could clean the current upload';
  END IF;
  BEGIN
    PERFORM public.finalize_workspace_document_upload(workspace, actor, key2, (stale->>'leaseId')::uuid);
    RAISE EXCEPTION 'Stale lease was finalized';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  UPDATE public.workspace_document_upload_staging
    SET lease_started_at = now() - interval '6 minutes',
      cleanup_paths = ARRAY[workspace::text || '/' || (completed->>'versionId')]
    WHERE organisation_id = workspace AND idempotency_key = key2;
  BEGIN
    PERFORM public.reserve_workspace_document_upload(workspace, actor, key2, metadata);
    RAISE EXCEPTION 'Finalized version was accepted as a cleanup target';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$test$;
RESET ROLE;

DO $test$
DECLARE workspace uuid := 'e5000000-0000-4000-8000-000000000001';
DECLARE actor uuid := 'e4000000-0000-4000-8000-000000000002';
DECLARE request_key uuid := gen_random_uuid();
DECLARE metadata jsonb := jsonb_build_object(
  'filename','fictional.txt', 'contentType','text/plain', 'size',1, 'checksum',repeat('d',64),
  'displayName','Fictional', 'category','Test', 'folderId',null, 'documentId',null,
  'responsibleId',null, 'issueDate',null, 'expiryDate',null, 'recordIds','[]'::jsonb
);
DECLARE reservation jsonb;
BEGIN
  reservation := public.reserve_workspace_document_upload(workspace, actor, request_key, metadata);
  INSERT INTO storage.objects (bucket_id, name) VALUES ('workspace-documents', reservation->>'path');
  UPDATE public.organisation_memberships SET active = false
    WHERE organisation_id = workspace AND user_id = actor;
  BEGIN
    PERFORM public.finalize_workspace_document_upload(workspace, actor, request_key, (reservation->>'leaseId')::uuid);
    RAISE EXCEPTION 'Removed membership finalized an upload';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.workspace_document_versions WHERE id = (reservation->>'versionId')::uuid) THEN
    RAISE EXCEPTION 'Denied finalization created a document version';
  END IF;
  IF NOT public.fail_workspace_document_upload(workspace, actor, request_key,
      (reservation->>'leaseId')::uuid, (reservation->>'versionId')::uuid) THEN
    RAISE EXCEPTION 'Denied upload could not be cleaned';
  END IF;
END;
$test$;

DO $test$ BEGIN
  IF (SELECT public FROM storage.buckets WHERE id = 'workspace-documents') THEN RAISE EXCEPTION 'Document bucket is public'; END IF;
END; $test$;
ROLLBACK;
