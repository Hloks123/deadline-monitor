ALTER TABLE public.organisation_tasks
  ADD COLUMN document_folder_id uuid,
  ADD CONSTRAINT organisation_tasks_document_folder_fk
    FOREIGN KEY (organisation_id, document_folder_id)
    REFERENCES public.workspace_document_folders (organisation_id, id)
    ON DELETE RESTRICT;

CREATE INDEX organisation_tasks_document_folder_idx
  ON public.organisation_tasks (organisation_id, document_folder_id)
  WHERE document_folder_id IS NOT NULL;

ALTER TABLE public.organisation_task_workspace_activity
  DROP CONSTRAINT organisation_task_workspace_activity_event_type_check,
  ADD CONSTRAINT organisation_task_workspace_activity_event_type_check
    CHECK (event_type IN (
      'created', 'edited', 'assigned', 'reassigned', 'status_changed',
      'progress_changed', 'document_uploaded', 'document_linked',
      'document_removed', 'document_folder_changed', 'checklist_changed',
      'comment_added', 'completed', 'approved', 'rejected',
      'proof_submitted', 'voice_note_added'
    ));
