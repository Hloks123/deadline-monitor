GRANT DELETE ON public.organisation_work_tracker_actions,
  public.organisation_work_tracker_assignments TO service_role;

CREATE OR REPLACE FUNCTION public.create_enhanced_work_tracker(
  p_organisation_id uuid,
  p_owner_id uuid,
  p_actor_id uuid,
  p_name text,
  p_description text,
  p_start_date date,
  p_end_date date,
  p_actions jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tracker public.organisation_work_trackers%ROWTYPE;
  v_action jsonb;
  v_action_id uuid;
  v_action_count integer := 0;
BEGIN
  IF jsonb_typeof(p_actions) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Template actions must be an array' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_actions) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Template must contain between 1 and 100 actions' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.organisation_work_trackers (
    organisation_id, name, description, period_type, start_date, end_date,
    owner_id, status, created_by
  )
  VALUES (
    p_organisation_id, p_name, p_description, 'Custom tracker', p_start_date,
    p_end_date, p_owner_id, 'Active', p_actor_id
  )
  RETURNING * INTO v_tracker;

  FOR v_action IN SELECT value FROM jsonb_array_elements(p_actions)
  LOOP
    IF nullif(btrim(v_action->>'title'), '') IS NULL THEN
      RAISE EXCEPTION 'Template action title is required' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.organisation_work_tracker_actions (
      organisation_id, tracker_id, action_number, workstream, title,
      original_timing, priority, status, progress_percent, dependencies_notes,
      review_required, created_by, updated_by
    )
    VALUES (
      p_organisation_id, v_tracker.id, nullif(v_action->>'actionNumber', ''),
      nullif(v_action->>'workstream', ''), btrim(v_action->>'title'),
      nullif(v_action->>'originalTiming', ''), v_action->>'priority',
      v_action->>'status', (v_action->>'progressPercent')::smallint,
      nullif(v_action->>'dependenciesNotes', ''), false, p_actor_id, p_actor_id
    )
    RETURNING id INTO v_action_id;

    INSERT INTO public.organisation_work_tracker_activity (
      organisation_id, action_id, actor_id, event_type, summary, details
    )
    VALUES (
      p_organisation_id, v_action_id, p_actor_id, 'created_from_template',
      'Created from the Enhanced Work Tracker template',
      jsonb_build_object('template', 'enhanced-work-tracker')
    );
    v_action_count := v_action_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'tracker', jsonb_build_object(
      'id', v_tracker.id,
      'organisation_id', v_tracker.organisation_id,
      'name', v_tracker.name,
      'description', v_tracker.description,
      'period_type', v_tracker.period_type,
      'start_date', v_tracker.start_date,
      'end_date', v_tracker.end_date,
      'owner_id', v_tracker.owner_id,
      'status', v_tracker.status
    ),
    'actionCount', v_action_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_enhanced_work_tracker(
  uuid, uuid, uuid, text, text, date, date, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_enhanced_work_tracker(
  uuid, uuid, uuid, text, text, date, date, jsonb
) TO service_role;

ALTER TABLE public.organisation_task_workspace_checklist_package_comments
  ADD COLUMN step_id uuid;
ALTER TABLE public.organisation_task_workspace_checklist_package_comments
  ADD CONSTRAINT organisation_task_workspace_checklist_package_comments_step_fk
  FOREIGN KEY (organisation_id, task_id, checklist_id, step_id)
  REFERENCES public.organisation_task_workspace_checklist_package_steps
    (organisation_id, task_id, checklist_id, id) ON DELETE CASCADE;
CREATE INDEX organisation_task_workspace_checklist_comments_step_idx
  ON public.organisation_task_workspace_checklist_package_comments
    (organisation_id, task_id, checklist_id, step_id, created_at);

COMMENT ON COLUMN public.organisation_task_workspace_checklist_package_comments.step_id IS
  'Optional checklist step scope; null preserves existing checklist-level comments.';
