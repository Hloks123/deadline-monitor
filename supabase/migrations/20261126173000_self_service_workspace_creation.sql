-- Self-service Workspace creation.
-- Any authenticated active user may create a Workspace.
-- The creator automatically becomes the first Workspace Manager.

ALTER TABLE public.organisations
  DROP CONSTRAINT IF EXISTS organisations_workspace_type_check;

ALTER TABLE public.organisations
  ADD CONSTRAINT organisations_workspace_type_check
  CHECK (
    workspace_type IN (
      'company',
      'department',
      'client',
      'project',
      'property',
      'fleet',
      'personal',
      'other'
    )
  );

CREATE OR REPLACE FUNCTION public.create_self_service_workspace(
  target_name text,
  target_workspace_type text,
  target_registration_number text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id uuid;
  created_organisation public.organisations%ROWTYPE;
  created_membership public.organisation_memberships%ROWTYPE;
BEGIN
  actor_id := (SELECT auth.uid());

  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication is required'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = actor_id
      AND profile.active
  ) THEN
    RAISE EXCEPTION 'only an active user may create a Workspace'
      USING ERRCODE = '42501';
  END IF;

  IF target_name IS NULL
    OR pg_catalog.length(pg_catalog.btrim(target_name)) < 1
    OR pg_catalog.length(pg_catalog.btrim(target_name)) > 200 THEN
    RAISE EXCEPTION 'Workspace name must contain between 1 and 200 characters';
  END IF;

  IF target_workspace_type IS NULL
    OR target_workspace_type NOT IN (
      'company',
      'department',
      'client',
      'project',
      'property',
      'fleet',
      'personal',
      'other'
    ) THEN
    RAISE EXCEPTION 'invalid Workspace type';
  END IF;

  INSERT INTO public.organisations (
    name,
    registration_number,
    service_package,
    status,
    timezone,
    reminder_preferences,
    active_user_limit,
    workspace_type
  )
  VALUES (
    pg_catalog.btrim(target_name),
    NULLIF(
      pg_catalog.btrim(COALESCE(target_registration_number, '')),
      ''
    ),
    'starter',
    'active',
    'Africa/Johannesburg',
    jsonb_build_object('preferredChannel', 'email'),
    5,
    target_workspace_type
  )
  RETURNING *
  INTO created_organisation;

  INSERT INTO public.organisation_memberships (
    organisation_id,
    user_id,
    role,
    active
  )
  VALUES (
    created_organisation.id,
    actor_id,
    'client_administrator',
    true
  )
  RETURNING *
  INTO created_membership;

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
      actor_id,
      created_organisation.id,
      NULL,
      NULL,
      'workspace.self_service_created',
      NULL,
      jsonb_build_object(
        'workspace_id',
        created_organisation.id,
        'workspace_type',
        created_organisation.workspace_type
      ),
      jsonb_build_object('creation_method', 'self_service')
    ),
    (
      actor_id,
      created_organisation.id,
      actor_id,
      created_membership.id,
      'workspace.membership.added',
      NULL,
      jsonb_build_object(
        'role',
        'client_administrator',
        'active',
        true
      ),
      jsonb_build_object(
        'reason',
        'Workspace creator became first Manager'
      )
    );

  RETURN jsonb_build_object(
    'organisation',
    to_jsonb(created_organisation),
    'firstManagerMembership',
    to_jsonb(created_membership)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_self_service_workspace(
  text,
  text,
  text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_self_service_workspace(
  text,
  text,
  text
) TO authenticated;