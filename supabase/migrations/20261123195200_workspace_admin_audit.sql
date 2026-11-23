-- Step 2.6: server-controlled audit records for Workspace and platform access changes.

CREATE TABLE public.workspace_admin_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  affected_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  organisation_id uuid REFERENCES public.organisations (id) ON DELETE CASCADE,
  membership_id uuid REFERENCES public.organisation_memberships (id) ON DELETE SET NULL,
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 200),
  previous_value jsonb,
  new_value jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT workspace_admin_audit_events_metadata_object_check
    CHECK (pg_catalog.jsonb_typeof(metadata) = 'object')
);

CREATE INDEX workspace_admin_audit_events_organisation_date_idx
  ON public.workspace_admin_audit_events (organisation_id, occurred_at DESC);
CREATE INDEX workspace_admin_audit_events_actor_date_idx
  ON public.workspace_admin_audit_events (actor_id, occurred_at DESC);
CREATE INDEX workspace_admin_audit_events_affected_user_date_idx
  ON public.workspace_admin_audit_events (affected_user_id, occurred_at DESC);

ALTER TABLE public.workspace_admin_audit_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.workspace_admin_audit_events
  FROM PUBLIC, anon, authenticated;

CREATE POLICY workspace_admin_audit_events_select_authorised
  ON public.workspace_admin_audit_events
  FOR SELECT
  TO authenticated
  USING (
    (
      organisation_id IS NOT NULL
      AND (
        public.has_organisation_role(
          organisation_id,
          ARRAY['assistant_consultant', 'client_administrator', 'client_user']::text[]
        )
        OR public.has_platform_role(ARRAY['main_consultant']::text[])
      )
    )
    OR (
      organisation_id IS NULL
      AND public.has_platform_role(
        ARRAY['main_consultant', 'administrator']::text[]
      )
    )
  );

CREATE OR REPLACE FUNCTION public.record_workspace_admin_audit(
  target_action text,
  target_actor_id uuid,
  target_affected_user_id uuid DEFAULT NULL,
  target_organisation_id uuid DEFAULT NULL,
  target_membership_id uuid DEFAULT NULL,
  target_previous_value jsonb DEFAULT NULL,
  target_new_value jsonb DEFAULT NULL,
  target_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  audit_id uuid;
BEGIN
  IF (SELECT auth.uid()) IS NULL
    OR target_actor_id IS DISTINCT FROM (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'actor identity must match the authenticated user'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_platform_role(
    ARRAY['main_consultant', 'administrator']::text[]
  ) THEN
    RAISE EXCEPTION 'only platform administrators may record workspace audit events'
      USING ERRCODE = '42501';
  END IF;

  IF target_previous_value IS NOT NULL
    AND pg_catalog.jsonb_typeof(target_previous_value) <> 'object' THEN
    RAISE EXCEPTION 'previous_value must be a JSON object';
  END IF;
  IF target_new_value IS NOT NULL
    AND pg_catalog.jsonb_typeof(target_new_value) <> 'object' THEN
    RAISE EXCEPTION 'new_value must be a JSON object';
  END IF;
  IF target_metadata IS NULL
    OR pg_catalog.jsonb_typeof(target_metadata) <> 'object' THEN
    RAISE EXCEPTION 'metadata must be a JSON object';
  END IF;

  INSERT INTO public.workspace_admin_audit_events (
    actor_id,
    affected_user_id,
    organisation_id,
    membership_id,
    action,
    previous_value,
    new_value,
    metadata
  )
  VALUES (
    target_actor_id,
    target_affected_user_id,
    target_organisation_id,
    target_membership_id,
    target_action,
    target_previous_value,
    target_new_value,
    target_metadata
  )
  RETURNING id INTO audit_id;

  RETURN audit_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_workspace_admin_audit(
  text, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_workspace_admin_audit(
  text, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb
) TO authenticated;
