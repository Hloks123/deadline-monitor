-- Step 2.14: allow explicit Workspace Manager assignments and Manager audit writes.

CREATE OR REPLACE FUNCTION public.assign_first_client_membership_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.role IN ('client_administrator', 'client_user') THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(NEW.organisation_id::text, 0)
    );
    IF NOT EXISTS (
      SELECT 1
      FROM public.organisation_memberships AS membership
      WHERE membership.organisation_id = NEW.organisation_id
        AND membership.role IN ('client_administrator', 'client_user')
    ) THEN
      NEW.is_primary := true;
      NEW.role := 'client_administrator';
    ELSE
      NEW.is_primary := false;
    END IF;
  ELSE
    NEW.is_primary := false;
    NEW.job_title := '';
  END IF;
  RETURN NEW;
END;
$$;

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
  ) AND NOT (
    target_organisation_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.organisation_memberships AS membership
      JOIN public.profiles AS profile
        ON profile.id = membership.user_id
      WHERE membership.organisation_id = target_organisation_id
        AND membership.user_id = (SELECT auth.uid())
        AND membership.active
        AND profile.active
        AND membership.role = 'client_administrator'
    )
  ) THEN
    RAISE EXCEPTION 'only platform Administrators or Workspace Managers may record Workspace audit events'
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
