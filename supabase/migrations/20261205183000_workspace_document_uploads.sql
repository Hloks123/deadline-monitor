CREATE TABLE public.workspace_document_upload_staging (
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  idempotency_key uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.profiles(id),
  metadata jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('uploading', 'failed', 'ready')),
  lease_id uuid NOT NULL,
  version_id uuid NOT NULL,
  document_id uuid,
  cleanup_paths text[] NOT NULL DEFAULT ARRAY[]::text[],
  lease_started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, idempotency_key)
);
ALTER TABLE public.workspace_document_upload_staging ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_document_upload_staging FROM PUBLIC, anon, authenticated;

CREATE TABLE public.workspace_document_upload_attempts (
  organisation_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  lease_id uuid NOT NULL,
  version_id uuid NOT NULL,
  cleanup_checked_at timestamptz,
  PRIMARY KEY (organisation_id, idempotency_key, lease_id),
  UNIQUE (lease_id),
  UNIQUE (version_id),
  FOREIGN KEY (organisation_id, idempotency_key)
    REFERENCES public.workspace_document_upload_staging(organisation_id, idempotency_key)
);
ALTER TABLE public.workspace_document_upload_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_document_upload_attempts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.document_upload_actor_authorised(target_workspace uuid, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles AS profile
    JOIN public.organisation_memberships AS membership ON membership.user_id = profile.id
    JOIN public.organisations AS organisation ON organisation.id = membership.organisation_id
    WHERE profile.id = actor AND profile.active AND membership.active
      AND membership.organisation_id = target_workspace AND organisation.status = 'active'
      AND membership.role IN ('client_administrator', 'client_user')
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.platform_roles
    WHERE user_id = actor AND active AND role = 'main_consultant'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.organisation_memberships
    WHERE user_id = actor AND active AND role = 'assistant_consultant'
  );
$$;
REVOKE ALL ON FUNCTION public.document_upload_actor_authorised(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.list_workspace_document_upload_cleanup(target_workspace uuid, actor uuid)
RETURNS TABLE (attempt_lease uuid) LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.document_upload_actor_authorised(target_workspace, actor) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT attempt.lease_id
    FROM public.workspace_document_upload_attempts AS attempt
    JOIN public.workspace_document_upload_staging AS entry
      ON entry.organisation_id = attempt.organisation_id AND entry.idempotency_key = attempt.idempotency_key
    WHERE attempt.organisation_id = target_workspace
      AND (attempt.lease_id <> entry.lease_id OR entry.state = 'failed'
        OR (entry.state = 'uploading' AND entry.lease_started_at <= now() - interval '5 minutes'))
      AND NOT EXISTS (
        SELECT 1 FROM public.workspace_document_versions AS version
        WHERE version.storage_path = target_workspace::text || '/' || attempt.version_id::text
      )
    ORDER BY attempt.cleanup_checked_at ASC NULLS FIRST, attempt.lease_id
    LIMIT 25;
END;
$$;

CREATE FUNCTION public.claim_workspace_document_upload_cleanup(
  target_workspace uuid, actor uuid, attempt_lease uuid
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE attempt public.workspace_document_upload_attempts%ROWTYPE;
DECLARE entry public.workspace_document_upload_staging%ROWTYPE;
DECLARE object_path text;
BEGIN
  IF NOT public.document_upload_actor_authorised(target_workspace, actor) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO attempt FROM public.workspace_document_upload_attempts
    WHERE organisation_id = target_workspace AND lease_id = attempt_lease;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO entry FROM public.workspace_document_upload_staging
    WHERE organisation_id = target_workspace AND idempotency_key = attempt.idempotency_key FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  object_path := target_workspace::text || '/' || attempt.version_id::text;
  IF EXISTS (SELECT 1 FROM public.workspace_document_versions WHERE storage_path = object_path) THEN
    RETURN NULL;
  END IF;
  IF entry.lease_id = attempt.lease_id THEN
    IF entry.state = 'ready' OR (entry.state = 'uploading'
      AND entry.lease_started_at > now() - interval '5 minutes') THEN RETURN NULL; END IF;
    UPDATE public.workspace_document_upload_staging SET state = 'failed', updated_at = now()
      WHERE organisation_id = target_workspace AND idempotency_key = attempt.idempotency_key;
  END IF;
  RETURN object_path;
END;
$$;

CREATE FUNCTION public.ack_workspace_document_upload_recovery(
  target_workspace uuid, actor uuid, attempt_lease uuid
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.document_upload_actor_authorised(target_workspace, actor) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  UPDATE public.workspace_document_upload_attempts SET cleanup_checked_at = now()
    WHERE organisation_id = target_workspace AND lease_id = attempt_lease;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.reserve_workspace_document_upload(
  target_workspace uuid, actor uuid, request_key uuid, request_metadata jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE entry public.workspace_document_upload_staging%ROWTYPE;
BEGIN
  IF NOT public.document_upload_actor_authorised(target_workspace, actor) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF request_key IS NULL OR request_metadata IS NULL OR jsonb_typeof(request_metadata) <> 'object' THEN
    RAISE EXCEPTION 'Invalid upload request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_workspace::text || ':' || request_key::text, 8463));
  SELECT * INTO entry FROM public.workspace_document_upload_staging
    WHERE organisation_id = target_workspace AND idempotency_key = request_key FOR UPDATE;
  IF FOUND THEN
    IF entry.actor_id <> actor OR entry.metadata <> request_metadata THEN
      RAISE EXCEPTION 'Upload key already belongs to a different request' USING ERRCODE = '23505';
    END IF;
    IF entry.state = 'ready' THEN
      RETURN jsonb_build_object('state', 'ready', 'documentId', entry.document_id, 'versionId', entry.version_id);
    END IF;
    IF entry.state = 'uploading' AND entry.lease_started_at > now() - interval '5 minutes' THEN
      RETURN jsonb_build_object('state', 'busy');
    END IF;
    UPDATE public.workspace_document_upload_staging
      SET state = 'uploading', lease_id = gen_random_uuid(), version_id = gen_random_uuid(),
        cleanup_paths = array_append(cleanup_paths, organisation_id::text || '/' || version_id::text),
        lease_started_at = now(), updated_at = now()
      WHERE organisation_id = target_workspace AND idempotency_key = request_key
      RETURNING * INTO entry;
  ELSE
    INSERT INTO public.workspace_document_upload_staging
      (organisation_id, idempotency_key, actor_id, metadata, state, lease_id, version_id)
    VALUES (target_workspace, request_key, actor, request_metadata, 'uploading', gen_random_uuid(), gen_random_uuid())
    RETURNING * INTO entry;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.workspace_document_versions
    WHERE storage_path = ANY(entry.cleanup_paths)
  ) THEN
    RAISE EXCEPTION 'Cleanup includes a finalized document version' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.workspace_document_upload_attempts
    (organisation_id, idempotency_key, lease_id, version_id)
    VALUES (target_workspace, request_key, entry.lease_id, entry.version_id);
  RETURN jsonb_build_object('state', 'uploading', 'leaseId', entry.lease_id,
    'versionId', entry.version_id, 'path', target_workspace::text || '/' || entry.version_id::text,
    'cleanupPaths', entry.cleanup_paths);
END;
$$;

CREATE FUNCTION public.ack_workspace_document_upload_cleanup(
  target_workspace uuid, actor uuid, request_key uuid, lease uuid
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE affected integer;
BEGIN
  UPDATE public.workspace_document_upload_staging SET cleanup_paths = ARRAY[]::text[], updated_at = now()
    WHERE organisation_id = target_workspace AND idempotency_key = request_key
      AND actor_id = actor AND lease_id = lease AND state = 'uploading';
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected = 1;
END;
$$;

CREATE FUNCTION public.fail_workspace_document_upload(
  target_workspace uuid, actor uuid, request_key uuid, lease uuid, attempt_version uuid
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE entry public.workspace_document_upload_staging%ROWTYPE;
BEGIN
  SELECT * INTO entry FROM public.workspace_document_upload_staging
    WHERE organisation_id = target_workspace AND idempotency_key = request_key
      AND actor_id = actor FOR UPDATE;
  IF NOT FOUND OR EXISTS (
    SELECT 1 FROM public.workspace_document_versions
    WHERE storage_path = target_workspace::text || '/' || attempt_version::text
  ) OR NOT EXISTS (
    SELECT 1 FROM public.workspace_document_upload_attempts
    WHERE organisation_id = target_workspace AND idempotency_key = request_key
      AND lease_id = lease AND version_id = attempt_version
  ) THEN RETURN false; END IF;
  IF entry.lease_id = lease THEN
    IF entry.state <> 'uploading' OR entry.version_id <> attempt_version THEN RETURN false; END IF;
    UPDATE public.workspace_document_upload_staging SET state = 'failed', updated_at = now()
      WHERE organisation_id = target_workspace AND idempotency_key = request_key;
  END IF;
  RETURN true;
END;
$$;

CREATE FUNCTION public.finalize_workspace_document_upload(
  target_workspace uuid, actor uuid, request_key uuid, lease uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE entry public.workspace_document_upload_staging%ROWTYPE;
DECLARE doc_id uuid;
DECLARE next_version integer;
DECLARE folder_id uuid;
DECLARE target_doc uuid;
DECLARE responsible uuid;
DECLARE record_id uuid;
DECLARE affected integer;
DECLARE meta jsonb;
BEGIN
  SELECT * INTO entry FROM public.workspace_document_upload_staging
    WHERE organisation_id = target_workspace AND idempotency_key = request_key FOR UPDATE;
  IF NOT FOUND OR entry.actor_id <> actor OR entry.lease_id <> lease OR entry.state <> 'uploading' THEN
    RAISE EXCEPTION 'Upload reservation is unavailable' USING ERRCODE = '22023';
  END IF;
  IF cardinality(entry.cleanup_paths) <> 0 THEN
    RAISE EXCEPTION 'Earlier upload cleanup is pending' USING ERRCODE = '22023';
  END IF;
  IF NOT public.document_upload_actor_authorised(target_workspace, actor) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  meta := entry.metadata;
  folder_id := nullif(meta->>'folderId', '')::uuid;
  target_doc := nullif(meta->>'documentId', '')::uuid;
  responsible := nullif(meta->>'responsibleId', '')::uuid;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    target_workspace::text || ':filename:' || lower(meta->>'filename'), 8464
  ));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    target_workspace::text || ':checksum:' || (meta->>'checksum'), 8464
  ));
  IF target_doc IS NULL AND coalesce((meta->>'allowDuplicate')::boolean, false) IS FALSE
    AND EXISTS (
      SELECT 1 FROM public.workspace_document_versions AS version
      WHERE version.organisation_id = target_workspace AND (
        version.checksum = meta->>'checksum'
        OR lower(version.original_filename) = lower(meta->>'filename')
      )
    ) THEN
    RAISE EXCEPTION 'Matching document requires a reviewed duplicate decision' USING ERRCODE = '23505';
  END IF;
  IF target_doc IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.workspace_document_versions AS version
    WHERE version.organisation_id = target_workspace AND version.document_id = target_doc
      AND version.checksum = meta->>'checksum'
  ) THEN
    RAISE EXCEPTION 'Identical version already exists for this document' USING ERRCODE = '23505';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_workspace::text, 8462));
  IF folder_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.workspace_document_folders
    WHERE organisation_id = target_workspace AND id = folder_id AND archived_at IS NULL
  ) THEN RAISE EXCEPTION 'Folder unavailable' USING ERRCODE = '22023'; END IF;
  IF responsible IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.organisation_memberships AS membership
    JOIN public.profiles AS profile ON profile.id = membership.user_id
    WHERE membership.organisation_id = target_workspace AND membership.user_id = responsible
      AND membership.active AND profile.active AND membership.role IN ('client_administrator', 'client_user')
  ) THEN RAISE EXCEPTION 'Responsible member unavailable' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id = 'workspace-documents'
      AND name = target_workspace::text || '/' || entry.version_id::text
  ) THEN RAISE EXCEPTION 'Uploaded object unavailable' USING ERRCODE = '22023'; END IF;
  IF target_doc IS NULL THEN
    INSERT INTO public.workspace_documents
      (organisation_id, folder_id, display_name, category, issue_date, expiry_date, responsible_user_id, created_by)
    VALUES (target_workspace, folder_id, meta->>'displayName', coalesce(meta->>'category', ''),
      nullif(meta->>'issueDate', '')::date, nullif(meta->>'expiryDate', '')::date, responsible, actor)
    RETURNING id INTO doc_id;
    next_version := 1;
  ELSE
    SELECT id INTO doc_id FROM public.workspace_documents
      WHERE organisation_id = target_workspace AND id = target_doc AND archived_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Document unavailable' USING ERRCODE = '22023'; END IF;
    SELECT coalesce(max(version_number), 0) + 1 INTO next_version
      FROM public.workspace_document_versions WHERE organisation_id = target_workspace AND document_id = doc_id;
  END IF;
  INSERT INTO public.workspace_document_versions
    (id, organisation_id, document_id, version_number, original_filename, content_type,
      size_bytes, checksum, storage_path, uploaded_by, status, idempotency_key)
  VALUES (entry.version_id, target_workspace, doc_id, next_version, meta->>'filename', meta->>'contentType',
    (meta->>'size')::bigint, meta->>'checksum', target_workspace::text || '/' || entry.version_id::text,
    actor, 'ready', request_key);
  FOR record_id IN SELECT value::uuid FROM jsonb_array_elements_text(coalesce(meta->'recordIds', '[]'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.organisation_records
      WHERE organisation_id = target_workspace AND id = record_id AND deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Monitored record unavailable' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.workspace_document_record_links (organisation_id, document_id, record_id, created_by)
      VALUES (target_workspace, doc_id, record_id, actor) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected > 0 THEN
      INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
        VALUES (target_workspace, actor, 'document', doc_id, 'link_created');
    END IF;
  END LOOP;
  INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
    VALUES (target_workspace, actor, 'document', doc_id, CASE WHEN target_doc IS NULL THEN 'uploaded' ELSE 'version_uploaded' END);
  UPDATE public.workspace_document_upload_staging SET state = 'ready', document_id = doc_id, updated_at = now()
    WHERE organisation_id = target_workspace AND idempotency_key = request_key;
  RETURN jsonb_build_object('documentId', doc_id, 'versionId', entry.version_id);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_workspace_document_upload(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_workspace_document_upload_cleanup(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_workspace_document_upload_cleanup(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ack_workspace_document_upload_recovery(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ack_workspace_document_upload_cleanup(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_workspace_document_upload(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_workspace_document_upload(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_workspace_document_upload(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.list_workspace_document_upload_cleanup(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_workspace_document_upload_cleanup(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.ack_workspace_document_upload_recovery(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.ack_workspace_document_upload_cleanup(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_workspace_document_upload(uuid, uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_workspace_document_upload(uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.audit_workspace_document_download(target_workspace uuid, target_version uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE doc_id uuid;
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  SELECT document_id INTO doc_id FROM public.workspace_document_versions
    WHERE organisation_id = target_workspace AND id = target_version AND status = 'ready';
  IF NOT FOUND THEN RAISE EXCEPTION 'Document version unavailable' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
    VALUES (target_workspace, auth.uid(), 'document', doc_id, 'downloaded');
END;
$$;
REVOKE ALL ON FUNCTION public.audit_workspace_document_download(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_workspace_document_download(uuid, uuid) TO authenticated;
