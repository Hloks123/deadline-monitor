CREATE FUNCTION public.create_workspace_document_upload_batch(target_workspace uuid, requested_batch uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE created_id uuid;
DECLARE batch_workspace uuid;
DECLARE batch_creator uuid;
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF requested_batch IS NULL THEN RAISE EXCEPTION 'Invalid batch' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.workspace_document_upload_batches (id, organisation_id, created_by)
    VALUES (requested_batch, target_workspace, auth.uid())
    ON CONFLICT (id) DO NOTHING
    RETURNING id INTO created_id;
  SELECT organisation_id, created_by INTO batch_workspace, batch_creator
    FROM public.workspace_document_upload_batches WHERE id = requested_batch FOR UPDATE;
  IF batch_workspace <> target_workspace OR batch_creator <> auth.uid() THEN
    RAISE EXCEPTION 'Upload batch unavailable' USING ERRCODE = '42501';
  END IF;
  IF created_id IS NOT NULL THEN
    INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
      VALUES (target_workspace, auth.uid(), 'upload_batch', requested_batch, 'created');
  END IF;
  RETURN requested_batch;
END;
$$;

CREATE FUNCTION public.record_workspace_document_upload_result(
  target_workspace uuid, target_batch uuid, request_key uuid, filename text,
  result_status text, target_version uuid, safe_error_code text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE current_filename text;
DECLARE current_batch uuid;
DECLARE current_status text;
DECLARE current_version uuid;
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_document_upload_batches
    WHERE organisation_id = target_workspace AND id = target_batch AND created_by = auth.uid()
  ) THEN RAISE EXCEPTION 'Upload batch unavailable' USING ERRCODE = '22023'; END IF;
  IF request_key IS NULL OR filename IS NULL OR length(btrim(filename)) NOT BETWEEN 1 AND 255
    OR result_status NOT IN ('pending', 'uploaded', 'failed', 'skipped', 'cancelled')
    OR result_status = 'uploaded' AND target_version IS NULL
    OR safe_error_code IS NOT NULL AND safe_error_code !~ '^[a-z0-9_-]{1,80}$' THEN
    RAISE EXCEPTION 'Invalid upload result' USING ERRCODE = '22023';
  END IF;
  IF target_version IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.workspace_document_versions
    WHERE organisation_id = target_workspace AND id = target_version AND status = 'ready'
      AND idempotency_key = request_key
  ) THEN RAISE EXCEPTION 'Version unavailable' USING ERRCODE = '22023'; END IF;
  SELECT original_filename, batch_id, status, version_id
    INTO current_filename, current_batch, current_status, current_version
    FROM public.workspace_document_upload_results
    WHERE organisation_id = target_workspace AND idempotency_key = request_key FOR UPDATE;
  IF FOUND AND (current_filename <> filename OR current_batch <> target_batch) THEN
    RAISE EXCEPTION 'Upload result key conflict' USING ERRCODE = '23505';
  END IF;
  IF current_status = 'uploaded' AND (
      result_status <> 'uploaded' OR target_version IS DISTINCT FROM current_version
  ) THEN
    RETURN;
  END IF;
  INSERT INTO public.workspace_document_upload_results
    (organisation_id, batch_id, idempotency_key, original_filename, status, version_id, error_code)
    VALUES (target_workspace, target_batch, request_key, filename, result_status, target_version, safe_error_code)
  ON CONFLICT (organisation_id, idempotency_key) DO UPDATE SET
    status = EXCLUDED.status, version_id = EXCLUDED.version_id,
    error_code = EXCLUDED.error_code, updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.create_workspace_document_upload_batch(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_workspace_document_upload_result(uuid, uuid, uuid, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_workspace_document_upload_batch(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_workspace_document_upload_result(uuid, uuid, uuid, text, text, uuid, text) TO authenticated;
