CREATE TABLE public.workspace_document_folder_deletions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  root_folder_id uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  restored_at timestamptz,
  UNIQUE (organisation_id, id),
  FOREIGN KEY (organisation_id, root_folder_id)
    REFERENCES public.workspace_document_folders(organisation_id, id)
);

ALTER TABLE public.workspace_document_folder_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_document_folder_deletions FROM PUBLIC, anon, authenticated;

ALTER TABLE public.workspace_document_folders ADD COLUMN deletion_batch_id uuid;
ALTER TABLE public.workspace_documents ADD COLUMN deletion_batch_id uuid;
ALTER TABLE public.workspace_document_folders ADD FOREIGN KEY (organisation_id, deletion_batch_id)
  REFERENCES public.workspace_document_folder_deletions(organisation_id, id);
ALTER TABLE public.workspace_documents ADD FOREIGN KEY (organisation_id, deletion_batch_id)
  REFERENCES public.workspace_document_folder_deletions(organisation_id, id);

DROP INDEX public.workspace_document_folder_name_unique;
CREATE UNIQUE INDEX workspace_document_folder_name_unique
  ON public.workspace_document_folders (organisation_id, parent_id, lower(btrim(name)))
  NULLS NOT DISTINCT WHERE archived_at IS NULL;
DROP INDEX public.workspace_document_folder_template_unique;
CREATE UNIQUE INDEX workspace_document_folder_template_unique
  ON public.workspace_document_folders (organisation_id, template_key)
  WHERE template_key IS NOT NULL AND archived_at IS NULL;
ALTER TABLE public.workspace_document_template_selections
  DROP CONSTRAINT workspace_document_template_selections_pkey;
ALTER TABLE public.workspace_document_template_selections
  ADD PRIMARY KEY (organisation_id, template_key, folder_id);

ALTER FUNCTION public.update_workspace_document_folder(uuid, uuid, text, text, uuid)
  RENAME TO update_workspace_document_folder_legacy;
REVOKE ALL ON FUNCTION public.update_workspace_document_folder_legacy(uuid, uuid, text, text, uuid)
  FROM PUBLIC, anon, authenticated;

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
DECLARE folder public.workspace_document_folders%ROWTYPE;
DECLARE deletion public.workspace_document_folder_deletions%ROWTYPE;
BEGIN
  IF NOT public.can_access_workspace_documents(target_workspace) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF operation NOT IN ('archive', 'restore') OR operation IS NULL THEN
    PERFORM public.update_workspace_document_folder_legacy(
      target_workspace, target_folder, operation, new_name, new_parent
    );
    RETURN;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_workspace::text, 8462));
  SELECT * INTO folder FROM public.workspace_document_folders
    WHERE organisation_id = target_workspace AND id = target_folder FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Folder unavailable' USING ERRCODE = '22023';
  END IF;

  IF operation = 'archive' THEN
    IF folder.archived_at IS NOT NULL THEN
      IF folder.deletion_batch_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.workspace_document_folder_deletions
        WHERE organisation_id = target_workspace AND id = folder.deletion_batch_id
          AND root_folder_id = target_folder AND restored_at IS NULL
      ) THEN
        RAISE EXCEPTION 'Folder belongs to another deletion' USING ERRCODE = '22023';
      END IF;
      RETURN;
    END IF;
    INSERT INTO public.workspace_document_folder_deletions (organisation_id, root_folder_id)
      VALUES (target_workspace, target_folder) RETURNING * INTO deletion;

    WITH RECURSIVE tree AS (
      SELECT id FROM public.workspace_document_folders
        WHERE organisation_id = target_workspace AND id = target_folder AND archived_at IS NULL
      UNION
      SELECT child.id FROM public.workspace_document_folders AS child
        JOIN tree ON child.parent_id = tree.id
        WHERE child.organisation_id = target_workspace AND child.archived_at IS NULL
    ), changed AS (
      UPDATE public.workspace_documents AS document
      SET archived_at = deletion.deleted_at, archived_by = auth.uid(),
          updated_at = deletion.deleted_at, deletion_batch_id = deletion.id
      WHERE document.organisation_id = target_workspace AND document.archived_at IS NULL
        AND document.folder_id IN (SELECT id FROM tree)
      RETURNING document.id
    )
    INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
      SELECT target_workspace, auth.uid(), 'document', id, 'archived' FROM changed;

    WITH RECURSIVE tree AS (
      SELECT id FROM public.workspace_document_folders
        WHERE organisation_id = target_workspace AND id = target_folder AND archived_at IS NULL
      UNION
      SELECT child.id FROM public.workspace_document_folders AS child
        JOIN tree ON child.parent_id = tree.id
        WHERE child.organisation_id = target_workspace AND child.archived_at IS NULL
    ), changed AS (
      UPDATE public.workspace_document_folders AS entry
      SET archived_at = deletion.deleted_at, deletion_batch_id = deletion.id
      WHERE entry.organisation_id = target_workspace AND entry.id IN (SELECT id FROM tree)
      RETURNING entry.id
    )
    INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
      SELECT target_workspace, auth.uid(), 'folder', id, 'archive' FROM changed;
  ELSE
    IF folder.archived_at IS NULL THEN RETURN; END IF;
    IF folder.deletion_batch_id IS NULL THEN
      PERFORM public.update_workspace_document_folder_legacy(
        target_workspace, target_folder, operation, new_name, new_parent
      );
      RETURN;
    END IF;
    SELECT * INTO deletion FROM public.workspace_document_folder_deletions
      WHERE organisation_id = target_workspace AND id = folder.deletion_batch_id
        AND root_folder_id = target_folder AND restored_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Restore the originally deleted folder' USING ERRCODE = '22023';
    END IF;
    IF deletion.deleted_at <= now() - interval '30 days' OR
      (folder.parent_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.workspace_document_folders
        WHERE organisation_id = target_workspace AND id = folder.parent_id AND archived_at IS NULL
      )) THEN
      RAISE EXCEPTION 'Folder cannot be restored' USING ERRCODE = '22023';
    END IF;

    WITH changed AS (
      UPDATE public.workspace_document_folders AS entry
      SET archived_at = NULL, deletion_batch_id = NULL
      WHERE entry.organisation_id = target_workspace AND entry.deletion_batch_id = deletion.id
      RETURNING entry.id
    )
    INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
      SELECT target_workspace, auth.uid(), 'folder', id, 'restore' FROM changed;
    WITH changed AS (
      UPDATE public.workspace_documents AS document
      SET archived_at = NULL, archived_by = NULL, updated_at = now(), deletion_batch_id = NULL
      WHERE document.organisation_id = target_workspace AND document.deletion_batch_id = deletion.id
      RETURNING document.id
    )
    INSERT INTO public.workspace_document_audit_events (organisation_id, actor_id, entity_type, entity_id, action)
      SELECT target_workspace, auth.uid(), 'document', id, 'restored' FROM changed;
    UPDATE public.workspace_document_folder_deletions SET restored_at = now()
      WHERE organisation_id = target_workspace AND id = deletion.id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.update_workspace_document_folder(uuid, uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_workspace_document_folder(uuid, uuid, text, text, uuid) TO authenticated;
