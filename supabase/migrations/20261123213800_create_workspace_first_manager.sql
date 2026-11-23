-- Step 2.10: transaction-safe Workspace creation with a required first Manager.

CREATE OR REPLACE FUNCTION public.create_workspace_with_first_manager(
  target_actor_id uuid,
  target_name text,
  target_registration_number text,
  target_service_package text,
  target_status text,
  target_timezone text,
  target_reminder_preferences jsonb,
  target_active_user_limit integer,
  target_first_manager_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  created_organisation public.organisations%ROWTYPE;
  created_membership public.organisation_memberships%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL
    OR target_actor_id IS DISTINCT FROM (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'actor identity must match the authenticated user'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = target_actor_id
      AND profile.active
  )
  OR NOT public.has_platform_role(
    ARRAY['main_consultant', 'administrator']::text[]
  ) THEN
    RAISE EXCEPTION 'only an active Administrator may create a Workspace'
      USING ERRCODE = '42501';
  END IF;

  IF target_name IS NULL
    OR pg_catalog.length(pg_catalog.btrim(target_name)) < 1
    OR pg_catalog.length(pg_catalog.btrim(target_name)) > 200 THEN
    RAISE EXCEPTION 'invalid Workspace name';
  END IF;
  IF target_active_user_limit IS NOT NULL
    AND target_active_user_limit < 1 THEN
    RAISE EXCEPTION 'active_user_limit must be positive or NULL';
  END IF;
  IF target_reminder_preferences IS NULL
    OR pg_catalog.jsonb_typeof(target_reminder_preferences) <> 'object' THEN
    RAISE EXCEPTION 'invalid reminder preferences';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = target_first_manager_id
      AND profile.active
  ) THEN
    RAISE EXCEPTION 'the first Manager must be an existing active user';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organisation_memberships AS membership
    WHERE membership.user_id = target_first_manager_id
      AND membership.active
      AND membership.role IN (
        'assistant_consultant',
        'client_administrator',
        'client_user'
      )
  ) THEN
    RAISE EXCEPTION 'the selected user already has active Workspace membership';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organisations AS organisation
    WHERE pg_catalog.lower(pg_catalog.btrim(organisation.name)) =
      pg_catalog.lower(pg_catalog.btrim(target_name))
  ) THEN
    RAISE EXCEPTION 'a Workspace with this name already exists'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.organisations (
    name,
    registration_number,
    service_package,
    status,
    timezone,
    reminder_preferences,
    active_user_limit
  )
  VALUES (
    pg_catalog.btrim(target_name),
    NULLIF(pg_catalog.btrim(COALESCE(target_registration_number, '')), ''),
    target_service_package,
    target_status,
    target_timezone,
    target_reminder_preferences,
    target_active_user_limit
  )
  RETURNING * INTO created_organisation;

  INSERT INTO public.organisation_memberships (
    organisation_id,
    user_id,
    role,
    active
  )
  VALUES (
    created_organisation.id,
    target_first_manager_id,
    'client_administrator',
    true
  )
  RETURNING * INTO created_membership;

  INSERT INTO public.workspace_admin_audit_events (
    actor_id,
    organisation_id,
    affected_user_id,
    membership_id,
    action,
    previous_value,
    new_value,
    metadata
  )
  VALUES
    (
      target_actor_id,
      created_organisation.id,
      NULL,
      NULL,
      'workspace.created',
      NULL,
      jsonb_build_object('workspace_id', created_organisation.id),
      '{}'::jsonb
    ),
    (
      target_actor_id,
      created_organisation.id,
      NULL,
      NULL,
      'workspace.active_user_limit.created',
      NULL,
      jsonb_build_object('active_user_limit', created_organisation.active_user_limit),
      '{}'::jsonb
    ),
    (
      target_actor_id,
      created_organisation.id,
      target_first_manager_id,
      created_membership.id,
      'workspace.membership.added',
      NULL,
      jsonb_build_object(
        'role',
        'client_administrator',
        'active',
        true
      ),
      '{}'::jsonb
    );

  RETURN jsonb_build_object(
    'organisation',
    to_jsonb(created_organisation),
    'firstManagerMembership',
    to_jsonb(created_membership)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_workspace_with_first_manager(
  uuid, text, text, text, text, text, jsonb, integer, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_workspace_with_first_manager(
  uuid, text, text, text, text, text, jsonb, integer, uuid
) TO authenticated;
