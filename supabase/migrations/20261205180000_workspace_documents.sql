CREATE FUNCTION public.can_access_workspace_documents(target_organisation_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_organisation_role(
    target_organisation_id, ARRAY['client_administrator', 'client_user']::text[]
  )
  AND NOT public.has_platform_role(ARRAY['main_consultant']::text[])
  AND NOT EXISTS (
    SELECT 1 FROM public.organisation_memberships AS membership
    WHERE membership.user_id = (SELECT auth.uid())
      AND membership.active
      AND membership.role = 'assistant_consultant'
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_workspace_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_workspace_documents(uuid) TO authenticated;

CREATE TABLE public.workspace_document_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  parent_id uuid,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  template_key text,
  archived_at timestamptz,
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  FOREIGN KEY (organisation_id, parent_id)
    REFERENCES public.workspace_document_folders(organisation_id, id),
  CHECK (id <> parent_id)
);

CREATE UNIQUE INDEX workspace_document_folder_name_unique
  ON public.workspace_document_folders (organisation_id, parent_id, lower(btrim(name)))
  NULLS NOT DISTINCT;
CREATE UNIQUE INDEX workspace_document_folder_template_unique
  ON public.workspace_document_folders (organisation_id, template_key)
  WHERE template_key IS NOT NULL;

CREATE FUNCTION public.validate_workspace_document_folder()
RETURNS trigger LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.organisation_id::text, 8462)
  );
  IF NEW.parent_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_id FROM public.workspace_document_folders
      WHERE organisation_id = NEW.organisation_id AND id = NEW.parent_id
      UNION
      SELECT parent.id, parent.parent_id
      FROM public.workspace_document_folders AS parent
      JOIN ancestors AS child ON parent.id = child.parent_id
      WHERE parent.organisation_id = NEW.organisation_id
    )
    SELECT 1 FROM ancestors WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'A folder cannot be moved into itself or its descendant';
  END IF;
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER validate_workspace_document_folder
  BEFORE INSERT OR UPDATE ON public.workspace_document_folders
  FOR EACH ROW EXECUTE FUNCTION public.validate_workspace_document_folder();

CREATE TABLE public.workspace_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  folder_id uuid,
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 200),
  category text NOT NULL DEFAULT '',
  issue_date date,
  expiry_date date,
  renewal_status text NOT NULL DEFAULT 'none' CHECK (renewal_status IN ('none', 'pending', 'renewed')),
  responsible_user_id uuid REFERENCES public.profiles(id),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  archived_at timestamptz,
  archived_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  FOREIGN KEY (organisation_id, folder_id)
    REFERENCES public.workspace_document_folders(organisation_id, id),
  CHECK (issue_date IS NULL OR expiry_date IS NULL OR issue_date <= expiry_date)
);

CREATE TABLE public.workspace_document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  original_filename text NOT NULL CHECK (length(btrim(original_filename)) BETWEEN 1 AND 255),
  content_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 52428800),
  checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
  storage_path text NOT NULL UNIQUE,
  uploaded_by uuid NOT NULL REFERENCES public.profiles(id),
  status text NOT NULL CHECK (status IN ('pending', 'ready', 'failed')),
  idempotency_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  UNIQUE (organisation_id, idempotency_key),
  UNIQUE (document_id, version_number),
  FOREIGN KEY (organisation_id, document_id)
    REFERENCES public.workspace_documents(organisation_id, id),
  CHECK (storage_path = organisation_id::text || '/' || id::text)
);

CREATE UNIQUE INDEX organisation_records_workspace_identity
  ON public.organisation_records (organisation_id, id);

CREATE TABLE public.workspace_document_record_links (
  organisation_id uuid NOT NULL,
  document_id uuid NOT NULL,
  record_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, record_id),
  FOREIGN KEY (organisation_id, document_id)
    REFERENCES public.workspace_documents(organisation_id, id),
  FOREIGN KEY (organisation_id, record_id)
    REFERENCES public.organisation_records(organisation_id, id)
);

CREATE TABLE public.workspace_document_template_selections (
  organisation_id uuid NOT NULL,
  template_key text NOT NULL,
  folder_id uuid NOT NULL,
  selected_by uuid NOT NULL REFERENCES public.profiles(id),
  selected_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, template_key),
  FOREIGN KEY (organisation_id, folder_id)
    REFERENCES public.workspace_document_folders(organisation_id, id)
);

CREATE TABLE public.workspace_required_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  document_id uuid,
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, document_id)
    REFERENCES public.workspace_documents(organisation_id, id)
);

CREATE TABLE public.workspace_document_upload_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id)
);

CREATE TABLE public.workspace_document_upload_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  original_filename text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'uploaded', 'failed', 'skipped', 'cancelled')),
  version_id uuid,
  error_code text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, idempotency_key),
  FOREIGN KEY (organisation_id, batch_id)
    REFERENCES public.workspace_document_upload_batches(organisation_id, id),
  FOREIGN KEY (organisation_id, version_id)
    REFERENCES public.workspace_document_versions(organisation_id, id)
);

CREATE TABLE public.workspace_document_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  actor_id uuid NOT NULL REFERENCES public.profiles(id),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'workspace_document_folders', 'workspace_documents',
    'workspace_document_versions', 'workspace_document_record_links',
    'workspace_document_template_selections', 'workspace_required_documents',
    'workspace_document_upload_batches', 'workspace_document_upload_results',
    'workspace_document_audit_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', table_name);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', table_name);
    EXECUTE format(
      'CREATE POLICY workspace_documents_read ON public.%I FOR SELECT TO authenticated USING (public.can_access_workspace_documents(organisation_id))',
      table_name
    );
  END LOOP;
END;
$$;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('workspace-documents', 'workspace-documents', false, 52428800);

CREATE POLICY workspace_document_object_read ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'workspace-documents'
  AND EXISTS (
    SELECT 1 FROM public.workspace_document_versions AS version
    WHERE version.storage_path = name
      AND version.status = 'ready'
      AND public.can_access_workspace_documents(version.organisation_id)
  )
);

CREATE FUNCTION public.create_workspace_document_folder(
  target_workspace uuid,
  target_parent uuid,
  folder_name text,
  selected_template_key text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE folder_id uuid;
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_workspace::text, 8462)
  );
  IF target_parent IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.workspace_document_folders
    WHERE organisation_id = target_workspace AND id = target_parent AND archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Parent folder is unavailable' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.workspace_document_folders
    (organisation_id, parent_id, name, template_key, created_by)
  VALUES (target_workspace, target_parent, btrim(folder_name), selected_template_key, auth.uid())
  RETURNING id INTO folder_id;
  IF selected_template_key IS NOT NULL THEN
    INSERT INTO public.workspace_document_template_selections
      (organisation_id, template_key, folder_id, selected_by)
    VALUES (target_workspace, selected_template_key, folder_id, auth.uid());
  END IF;
  INSERT INTO public.workspace_document_audit_events
    (organisation_id, actor_id, entity_type, entity_id, action)
  VALUES (target_workspace, auth.uid(), 'folder', folder_id, 'created');
  RETURN folder_id;
END;
$$;

CREATE FUNCTION public.update_workspace_document_folder(
  target_workspace uuid,
  target_folder uuid,
  operation text,
  new_name text DEFAULT NULL,
  new_parent uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_workspace::text, 8462)
  );
  IF operation = 'rename' THEN
    UPDATE public.workspace_document_folders
      SET name = btrim(new_name)
      WHERE organisation_id = target_workspace AND id = target_folder AND archived_at IS NULL;
  ELSIF operation = 'move' THEN
    IF new_parent IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.workspace_document_folders
      WHERE organisation_id = target_workspace AND id = new_parent AND archived_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Parent folder is unavailable' USING ERRCODE = '22023';
    END IF;
    UPDATE public.workspace_document_folders SET parent_id = new_parent
      WHERE organisation_id = target_workspace AND id = target_folder AND archived_at IS NULL;
  ELSIF operation = 'archive' THEN
    IF EXISTS (
      SELECT 1 FROM public.workspace_document_folders
      WHERE organisation_id = target_workspace AND parent_id = target_folder AND archived_at IS NULL
    ) OR EXISTS (
      SELECT 1 FROM public.workspace_documents
      WHERE organisation_id = target_workspace AND folder_id = target_folder AND archived_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Archive or move active contents first' USING ERRCODE = '22023';
    END IF;
    UPDATE public.workspace_document_folders SET archived_at = now()
      WHERE organisation_id = target_workspace AND id = target_folder AND archived_at IS NULL;
  ELSIF operation = 'restore' THEN
    UPDATE public.workspace_document_folders AS folder SET archived_at = NULL
      WHERE folder.organisation_id = target_workspace AND folder.id = target_folder
        AND folder.archived_at > now() - interval '30 days'
        AND (folder.parent_id IS NULL OR EXISTS (
          SELECT 1 FROM public.workspace_document_folders AS parent
          WHERE parent.organisation_id = target_workspace AND parent.id = folder.parent_id
            AND parent.archived_at IS NULL
        ));
  ELSE
    RAISE EXCEPTION 'Unsupported folder operation' USING ERRCODE = '22023';
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Folder is unavailable' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.workspace_document_audit_events
    (organisation_id, actor_id, entity_type, entity_id, action)
  VALUES (target_workspace, auth.uid(), 'folder', target_folder, operation);
END;
$$;

REVOKE ALL ON FUNCTION public.create_workspace_document_folder(uuid, uuid, text, text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_workspace_document_folder(uuid, uuid, text, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_workspace_document_folder(uuid, uuid, text, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_workspace_document_folder(uuid, uuid, text, text, uuid)
  TO authenticated;

CREATE FUNCTION public.set_workspace_document_record_link(
  target_workspace uuid,
  target_document uuid,
  target_record uuid,
  link_record boolean
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE affected integer;
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_documents
    WHERE organisation_id = target_workspace AND id = target_document AND archived_at IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.organisation_records
    WHERE organisation_id = target_workspace AND id = target_record AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Document or monitored record is unavailable' USING ERRCODE = '22023';
  END IF;
  IF link_record IS TRUE THEN
    INSERT INTO public.workspace_document_record_links
      (organisation_id, document_id, record_id, created_by)
    VALUES (target_workspace, target_document, target_record, auth.uid())
    ON CONFLICT (document_id, record_id) DO NOTHING;
  ELSIF link_record IS FALSE THEN
    DELETE FROM public.workspace_document_record_links
      WHERE organisation_id = target_workspace AND document_id = target_document AND record_id = target_record;
  ELSE
    RAISE EXCEPTION 'Link operation is required' USING ERRCODE = '22023';
  END IF;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected > 0 THEN
    INSERT INTO public.workspace_document_audit_events
      (organisation_id, actor_id, entity_type, entity_id, action)
    VALUES (target_workspace, auth.uid(), 'document', target_document,
      CASE WHEN link_record THEN 'link_created' ELSE 'link_removed' END);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_workspace_document_record_link(uuid, uuid, uuid, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_workspace_document_record_link(uuid, uuid, uuid, boolean)
  TO authenticated;
