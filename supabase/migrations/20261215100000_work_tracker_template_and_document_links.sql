BEGIN;

ALTER TABLE public.organisation_work_trackers
  ADD COLUMN template_key text,
  ADD COLUMN template_request_key uuid,
  ADD CONSTRAINT organisation_work_trackers_template_key_check
    CHECK (template_key IS NULL OR template_key IN ('enhanced-work-tracker'));

CREATE UNIQUE INDEX organisation_work_trackers_template_request_unique
  ON public.organisation_work_trackers (organisation_id, template_request_key)
  WHERE template_request_key IS NOT NULL;

CREATE TABLE public.organisation_work_tracker_action_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  action_id uuid NOT NULL,
  document_id uuid NOT NULL,
  document_version_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, action_id, document_id),
  FOREIGN KEY (organisation_id, action_id)
    REFERENCES public.organisation_work_tracker_actions (organisation_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, document_id)
    REFERENCES public.workspace_documents (organisation_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, document_id, document_version_id)
    REFERENCES public.workspace_document_versions (organisation_id, document_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, created_by)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX organisation_work_tracker_action_documents_action_idx
  ON public.organisation_work_tracker_action_documents (organisation_id, action_id);

ALTER TABLE public.organisation_work_tracker_action_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organisation_work_tracker_action_documents FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.organisation_work_tracker_action_documents TO service_role;

CREATE TABLE public.organisation_work_tracker_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  tracker_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('tracker_created', 'tracker_updated', 'tracker_archived', 'tracker_restored')),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 1 AND 500),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organisation_id, tracker_id)
    REFERENCES public.organisation_work_trackers (organisation_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, actor_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX organisation_work_tracker_events_tracker_idx
  ON public.organisation_work_tracker_events (organisation_id, tracker_id, created_at DESC);
ALTER TABLE public.organisation_work_tracker_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organisation_work_tracker_events FROM anon, authenticated;
GRANT SELECT, INSERT ON public.organisation_work_tracker_events TO service_role;

DROP FUNCTION public.create_enhanced_work_tracker(
  uuid, uuid, uuid, text, text, date, date, jsonb
);

CREATE FUNCTION public.create_enhanced_work_tracker(
  p_organisation_id uuid,
  p_owner_id uuid,
  p_actor_id uuid,
  p_name text,
  p_description text,
  p_start_date date,
  p_end_date date,
  p_actions jsonb,
  p_request_key uuid,
  p_allow_duplicate boolean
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
  v_workstream_count integer := 0;
  v_duplicate public.organisation_work_trackers%ROWTYPE;
BEGIN
  IF p_request_key IS NULL OR jsonb_typeof(p_actions) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_actions) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Template request is invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_organisation_id::text, 91527)
  );

  SELECT * INTO v_tracker
  FROM public.organisation_work_trackers
  WHERE organisation_id = p_organisation_id
    AND template_request_key = p_request_key;
  IF FOUND THEN
    SELECT count(*)::integer,
      count(DISTINCT workstream)::integer
    INTO v_action_count, v_workstream_count
    FROM public.organisation_work_tracker_actions
    WHERE organisation_id = p_organisation_id AND tracker_id = v_tracker.id;
    RETURN jsonb_build_object(
      'tracker', jsonb_build_object(
        'id', v_tracker.id, 'organisation_id', v_tracker.organisation_id,
        'name', v_tracker.name, 'description', v_tracker.description,
        'period_type', v_tracker.period_type, 'start_date', v_tracker.start_date,
        'end_date', v_tracker.end_date, 'owner_id', v_tracker.owner_id,
        'status', v_tracker.status, 'created_at', v_tracker.created_at,
        'template_key', v_tracker.template_key
      ),
      'actionCount', v_action_count, 'workstreamCount', v_workstream_count,
      'replayed', true
    );
  END IF;

  IF NOT p_allow_duplicate THEN
    SELECT * INTO v_duplicate
    FROM public.organisation_work_trackers AS existing_tracker
    WHERE existing_tracker.organisation_id = p_organisation_id
      AND (
        existing_tracker.template_key = 'enhanced-work-tracker'
        OR EXISTS (
          SELECT 1
          FROM public.organisation_work_tracker_actions AS action
          JOIN public.organisation_work_tracker_activity AS activity
            ON activity.organisation_id = action.organisation_id
            AND activity.action_id = action.id
          WHERE action.organisation_id = existing_tracker.organisation_id
            AND action.tracker_id = existing_tracker.id
            AND activity.event_type = 'created_from_template'
            AND activity.details->>'template' = 'enhanced-work-tracker'
        )
      )
    ORDER BY created_at DESC
    LIMIT 1;
    IF FOUND THEN
      SELECT count(*)::integer,
        count(DISTINCT workstream)::integer
      INTO v_action_count, v_workstream_count
      FROM public.organisation_work_tracker_actions
      WHERE organisation_id = p_organisation_id AND tracker_id = v_duplicate.id;
      RETURN jsonb_build_object(
        'duplicate', true,
        'tracker', jsonb_build_object(
          'id', v_duplicate.id, 'organisation_id', v_duplicate.organisation_id,
          'name', v_duplicate.name, 'description', v_duplicate.description,
          'period_type', v_duplicate.period_type, 'start_date', v_duplicate.start_date,
          'end_date', v_duplicate.end_date, 'owner_id', v_duplicate.owner_id,
          'status', v_duplicate.status, 'created_at', v_duplicate.created_at,
          'template_key', v_duplicate.template_key
        ),
        'actionCount', v_action_count, 'workstreamCount', v_workstream_count
      );
    END IF;
  END IF;

  INSERT INTO public.organisation_work_trackers (
    organisation_id, name, description, period_type, start_date, end_date,
    owner_id, status, created_by, template_key, template_request_key
  )
  VALUES (
    p_organisation_id, p_name, p_description, 'Custom tracker', p_start_date,
    p_end_date, p_owner_id, 'Draft', p_actor_id,
    'enhanced-work-tracker', p_request_key
  )
  RETURNING * INTO v_tracker;

  INSERT INTO public.organisation_work_tracker_events (
    organisation_id, tracker_id, actor_id, event_type, summary, details
  )
  VALUES (
    p_organisation_id, v_tracker.id, p_actor_id, 'tracker_created',
    'Created a tracker from the Enhanced Work Tracker template',
    jsonb_build_object('template', 'enhanced-work-tracker')
  );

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

  SELECT count(DISTINCT workstream)::integer
  INTO v_workstream_count
  FROM public.organisation_work_tracker_actions
  WHERE organisation_id = p_organisation_id AND tracker_id = v_tracker.id;

  RETURN jsonb_build_object(
    'tracker', jsonb_build_object(
      'id', v_tracker.id, 'organisation_id', v_tracker.organisation_id,
      'name', v_tracker.name, 'description', v_tracker.description,
      'period_type', v_tracker.period_type, 'start_date', v_tracker.start_date,
      'end_date', v_tracker.end_date, 'owner_id', v_tracker.owner_id,
      'status', v_tracker.status, 'created_at', v_tracker.created_at,
      'template_key', v_tracker.template_key
    ),
    'actionCount', v_action_count, 'workstreamCount', v_workstream_count,
    'replayed', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_enhanced_work_tracker(
  uuid, uuid, uuid, text, text, date, date, jsonb, uuid, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_enhanced_work_tracker(
  uuid, uuid, uuid, text, text, date, date, jsonb, uuid, boolean
) TO service_role;

COMMIT;
