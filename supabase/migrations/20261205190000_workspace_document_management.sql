CREATE FUNCTION public.update_workspace_document_metadata(
  target_workspace uuid, target_document uuid, new_folder uuid, new_name text,
  new_category text, new_issue_date date, new_expiry_date date,
  new_responsible uuid, new_renewal text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE previous public.workspace_documents%ROWTYPE;
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF new_name IS NULL OR length(btrim(new_name)) NOT BETWEEN 1 AND 200
    OR new_category IS NULL OR length(btrim(new_category)) > 200
    OR new_renewal IS NULL OR new_renewal NOT IN ('none', 'pending', 'renewed')
    OR (new_issue_date IS NOT NULL AND new_expiry_date IS NOT NULL AND new_issue_date > new_expiry_date) THEN
    RAISE EXCEPTION 'Invalid document metadata' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_workspace::text, 8462));
  IF new_folder IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.workspace_document_folders
    WHERE organisation_id = target_workspace AND id = new_folder AND archived_at IS NULL
  ) THEN RAISE EXCEPTION 'Folder unavailable' USING ERRCODE = '22023'; END IF;
  IF new_responsible IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.organisation_memberships AS membership
    JOIN public.profiles AS profile ON profile.id = membership.user_id
    WHERE membership.organisation_id = target_workspace AND membership.user_id = new_responsible
      AND membership.active AND profile.active AND membership.role IN ('client_administrator', 'client_user')
  ) THEN RAISE EXCEPTION 'Responsible member unavailable' USING ERRCODE = '22023'; END IF;
  SELECT * INTO previous FROM public.workspace_documents
    WHERE organisation_id = target_workspace AND id = target_document AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document unavailable' USING ERRCODE = '22023'; END IF;
  UPDATE public.workspace_documents SET folder_id = new_folder, display_name = btrim(new_name),
    category = btrim(new_category), issue_date = new_issue_date, expiry_date = new_expiry_date,
    responsible_user_id = new_responsible, renewal_status = new_renewal, updated_at = now()
    WHERE organisation_id = target_workspace AND id = target_document;
  INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
    VALUES (target_workspace, auth.uid(), 'document', target_document, 'metadata_updated');
  IF previous.display_name <> btrim(new_name) THEN
    INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
      VALUES (target_workspace, auth.uid(), 'document', target_document, 'renamed');
  END IF;
  IF previous.folder_id IS DISTINCT FROM new_folder THEN
    INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
      VALUES (target_workspace, auth.uid(), 'document', target_document, 'moved');
  END IF;
END;
$$;

CREATE FUNCTION public.set_workspace_document_archived(
  target_workspace uuid, target_document uuid, archive_document boolean
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_workspace::text, 8462));
  IF archive_document IS TRUE THEN
    UPDATE public.workspace_documents SET archived_at = now(), archived_by = auth.uid(), updated_at = now()
      WHERE organisation_id = target_workspace AND id = target_document AND archived_at IS NULL;
  ELSIF archive_document IS FALSE THEN
    UPDATE public.workspace_documents AS document SET archived_at = NULL, archived_by = NULL, updated_at = now()
      WHERE document.organisation_id = target_workspace AND document.id = target_document
        AND document.archived_at > now() - interval '30 days'
        AND (document.folder_id IS NULL OR EXISTS (
          SELECT 1 FROM public.workspace_document_folders AS folder
          WHERE folder.organisation_id = target_workspace AND folder.id = document.folder_id AND folder.archived_at IS NULL
        ));
  ELSE
    RAISE EXCEPTION 'Archive operation required' USING ERRCODE = '22023';
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document unavailable for this operation' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
    VALUES (target_workspace, auth.uid(), 'document', target_document,
      CASE WHEN archive_document THEN 'archived' ELSE 'restored' END);
END;
$$;

CREATE FUNCTION public.set_workspace_required_document(
  target_workspace uuid, target_requirement uuid, requirement_name text, linked_document uuid, remove_requirement boolean
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE result_id uuid;
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF remove_requirement IS NULL THEN RAISE EXCEPTION 'Operation required' USING ERRCODE = '22023'; END IF;
  IF remove_requirement THEN
    DELETE FROM public.workspace_required_documents
      WHERE organisation_id = target_workspace AND id = target_requirement RETURNING id INTO result_id;
  ELSE
    IF requirement_name IS NULL OR length(btrim(requirement_name)) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'Invalid requirement name' USING ERRCODE = '22023';
    END IF;
    IF linked_document IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.workspace_documents
      WHERE organisation_id = target_workspace AND id = linked_document AND archived_at IS NULL
    ) THEN RAISE EXCEPTION 'Document unavailable' USING ERRCODE = '22023'; END IF;
    IF target_requirement IS NULL THEN
      INSERT INTO public.workspace_required_documents (organisation_id, name, document_id, created_by)
        VALUES (target_workspace, btrim(requirement_name), linked_document, auth.uid()) RETURNING id INTO result_id;
    ELSE
      UPDATE public.workspace_required_documents SET name = btrim(requirement_name), document_id = linked_document
        WHERE organisation_id = target_workspace AND id = target_requirement RETURNING id INTO result_id;
    END IF;
  END IF;
  IF result_id IS NULL THEN RAISE EXCEPTION 'Requirement unavailable' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
    VALUES (target_workspace, auth.uid(), 'requirement', result_id,
      CASE WHEN remove_requirement THEN 'removed' WHEN target_requirement IS NULL THEN 'created' ELSE 'updated' END);
  RETURN result_id;
END;
$$;

REVOKE ALL ON FUNCTION public.update_workspace_document_metadata(uuid, uuid, uuid, text, text, date, date, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_workspace_document_archived(uuid, uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_workspace_required_document(uuid, uuid, text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_workspace_document_metadata(uuid, uuid, uuid, text, text, date, date, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_workspace_document_archived(uuid, uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_workspace_required_document(uuid, uuid, text, uuid, boolean) TO authenticated;
