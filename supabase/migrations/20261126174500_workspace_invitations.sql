-- Workspace invitations.
-- A pending invitation does not grant operational Workspace access.
-- Active Workspace membership is created only when the invited user accepts.

CREATE TABLE public.workspace_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  organisation_id uuid NOT NULL
    REFERENCES public.organisations(id)
    ON DELETE CASCADE,

  invited_user_id uuid NOT NULL
    REFERENCES public.profiles(id)
    ON DELETE CASCADE,

  invited_by uuid NOT NULL
    REFERENCES public.profiles(id),

  role text NOT NULL
    CHECK (
      role IN (
        'client_administrator',
        'client_user'
      )
    ),

  status text NOT NULL DEFAULT 'pending'
    CHECK (
      status IN (
        'pending',
        'accepted',
        'declined',
        'cancelled'
      )
    ),

  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,

  UNIQUE (
    organisation_id,
    invited_user_id
  )
);

CREATE INDEX workspace_invitations_invited_user_idx
  ON public.workspace_invitations(invited_user_id);

CREATE INDEX workspace_invitations_organisation_idx
  ON public.workspace_invitations(organisation_id);

CREATE INDEX workspace_invitations_pending_idx
  ON public.workspace_invitations(status)
  WHERE status = 'pending';

ALTER TABLE public.workspace_invitations
  ENABLE ROW LEVEL SECURITY;


-- Invited users can read invitations addressed to them.
-- Active Workspace Managers can read invitations for their Workspace.

CREATE POLICY workspace_invitations_select
ON public.workspace_invitations
FOR SELECT
TO authenticated
USING (
  invited_user_id = (SELECT auth.uid())

  OR EXISTS (
    SELECT 1
    FROM public.organisation_memberships AS membership
    JOIN public.profiles AS manager_profile
      ON manager_profile.id = membership.user_id
    WHERE membership.organisation_id =
      workspace_invitations.organisation_id
      AND membership.user_id = (SELECT auth.uid())
      AND membership.active
      AND membership.role = 'client_administrator'
      AND manager_profile.active
  )
);


-- Direct inserts, updates and deletes are not permitted.
-- Invitation changes must use the controlled security-definer functions.

REVOKE INSERT, UPDATE, DELETE
ON public.workspace_invitations
FROM anon, authenticated;

GRANT SELECT
ON public.workspace_invitations
TO authenticated;


-- Create or resend a pending Workspace invitation.
-- Only an active Manager of the Workspace may invite another active user.

CREATE OR REPLACE FUNCTION public.create_workspace_invitation(
  target_organisation_id uuid,
  target_invited_user_id uuid,
  target_role text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id uuid;
  invitation_id uuid;
BEGIN
  actor_id := (SELECT auth.uid());

  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication is required'
      USING ERRCODE = '42501';
  END IF;

  IF target_organisation_id IS NULL
    OR target_invited_user_id IS NULL THEN
    RAISE EXCEPTION 'Workspace and invited user are required';
  END IF;

  IF target_invited_user_id = actor_id THEN
    RAISE EXCEPTION
      'you already have access through your own membership';
  END IF;

  IF target_role NOT IN (
    'client_administrator',
    'client_user'
  ) THEN
    RAISE EXCEPTION 'invalid Workspace role';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organisations AS organisation
    WHERE organisation.id = target_organisation_id
      AND organisation.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active Workspace was not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS invited_profile
    WHERE invited_profile.id = target_invited_user_id
      AND invited_profile.active
  ) THEN
    RAISE EXCEPTION
      'invited user must have an active profile';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_memberships AS membership
    JOIN public.profiles AS manager_profile
      ON manager_profile.id = membership.user_id
    WHERE membership.organisation_id =
      target_organisation_id
      AND membership.user_id = actor_id
      AND membership.active
      AND membership.role = 'client_administrator'
      AND manager_profile.active
  ) THEN
    RAISE EXCEPTION
      'only a Workspace Manager may invite users'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organisation_memberships AS membership
    WHERE membership.organisation_id =
      target_organisation_id
      AND membership.user_id =
        target_invited_user_id
      AND membership.active
  ) THEN
    RAISE EXCEPTION
      'user already has active Workspace access';
  END IF;

  INSERT INTO public.workspace_invitations (
    organisation_id,
    invited_user_id,
    invited_by,
    role,
    status,
    responded_at
  )
  VALUES (
    target_organisation_id,
    target_invited_user_id,
    actor_id,
    target_role,
    'pending',
    NULL
  )
  ON CONFLICT (
    organisation_id,
    invited_user_id
  )
  DO UPDATE SET
    invited_by = EXCLUDED.invited_by,
    role = EXCLUDED.role,
    status = 'pending',
    responded_at = NULL,
    created_at = now()
  RETURNING id
  INTO invitation_id;

  PERFORM public.record_workspace_admin_audit(
    'workspace.invitation.created',
    actor_id,
    target_invited_user_id,
    target_organisation_id,
    NULL,
    NULL,
    jsonb_build_object(
      'role',
      target_role,
      'status',
      'pending'
    ),
    jsonb_build_object(
      'invitation_id',
      invitation_id
    )
  );

  RETURN invitation_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_workspace_invitation(
  uuid,
  uuid,
  text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_workspace_invitation(
  uuid,
  uuid,
  text
) TO authenticated;


-- Accept or decline a pending invitation.
-- Acceptance creates an active Workspace membership.
-- The existing database membership triggers continue to enforce
-- Workspace user limits and membership protections.

CREATE OR REPLACE FUNCTION public.respond_to_workspace_invitation(
  target_invitation_id uuid,
  target_response text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id uuid;
  invitation public.workspace_invitations%ROWTYPE;
  created_membership public.organisation_memberships%ROWTYPE;
BEGIN
  actor_id := (SELECT auth.uid());

  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication is required'
      USING ERRCODE = '42501';
  END IF;

  IF target_response NOT IN (
    'accepted',
    'declined'
  ) THEN
    RAISE EXCEPTION 'invalid invitation response';
  END IF;

  SELECT *
  INTO invitation
  FROM public.workspace_invitations
  WHERE id = target_invitation_id
    AND invited_user_id = actor_id
    AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'pending Workspace invitation was not found'
      USING ERRCODE = '42501';
  END IF;

  IF target_response = 'declined' THEN
    UPDATE public.workspace_invitations
    SET
      status = 'declined',
      responded_at = now()
    WHERE id = invitation.id;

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
    VALUES (
      actor_id,
      invitation.organisation_id,
      actor_id,
      NULL,
      'workspace.invitation.declined',
      jsonb_build_object(
        'status',
        'pending'
      ),
      jsonb_build_object(
        'status',
        'declined'
      ),
      jsonb_build_object(
        'invitation_id',
        invitation.id
      )
    );

    RETURN jsonb_build_object(
      'status',
      'declined',
      'organisation_id',
      invitation.organisation_id
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS invited_profile
    WHERE invited_profile.id = actor_id
      AND invited_profile.active
  ) THEN
    RAISE EXCEPTION
      'only an active user may accept a Workspace invitation'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organisations AS organisation
    WHERE organisation.id =
      invitation.organisation_id
      AND organisation.status = 'active'
  ) THEN
    RAISE EXCEPTION
      'the invited Workspace is not active';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organisation_memberships AS membership
    WHERE membership.organisation_id =
      invitation.organisation_id
      AND membership.user_id = actor_id
      AND membership.active
  ) THEN
    RAISE EXCEPTION
      'active Workspace membership already exists';
  END IF;

  INSERT INTO public.organisation_memberships (
    organisation_id,
    user_id,
    role,
    active
  )
  VALUES (
    invitation.organisation_id,
    actor_id,
    invitation.role,
    true
  )
  RETURNING *
  INTO created_membership;

  UPDATE public.workspace_invitations
  SET
    status = 'accepted',
    responded_at = now()
  WHERE id = invitation.id;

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
  VALUES (
    actor_id,
    invitation.organisation_id,
    actor_id,
    created_membership.id,
    'workspace.invitation.accepted',
    jsonb_build_object(
      'status',
      'pending'
    ),
    jsonb_build_object(
      'status',
      'accepted',
      'role',
      invitation.role,
      'active',
      true
    ),
    jsonb_build_object(
      'invitation_id',
      invitation.id
    )
  );

  RETURN jsonb_build_object(
    'status',
    'accepted',
    'organisation_id',
    invitation.organisation_id,
    'membership',
    to_jsonb(created_membership)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_workspace_invitation(
  uuid,
  text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.respond_to_workspace_invitation(
  uuid,
  text
) TO authenticated;


-- Allow a Workspace Manager to cancel a pending invitation.

CREATE OR REPLACE FUNCTION public.cancel_workspace_invitation(
  target_invitation_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id uuid;
  invitation public.workspace_invitations%ROWTYPE;
BEGIN
  actor_id := (SELECT auth.uid());

  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication is required'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO invitation
  FROM public.workspace_invitations
  WHERE id = target_invitation_id
    AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'pending Workspace invitation was not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_memberships AS membership
    JOIN public.profiles AS manager_profile
      ON manager_profile.id = membership.user_id
    WHERE membership.organisation_id =
      invitation.organisation_id
      AND membership.user_id = actor_id
      AND membership.active
      AND membership.role = 'client_administrator'
      AND manager_profile.active
  ) THEN
    RAISE EXCEPTION
      'only a Workspace Manager may cancel invitations'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.workspace_invitations
  SET
    status = 'cancelled',
    responded_at = now()
  WHERE id = invitation.id;

  PERFORM public.record_workspace_admin_audit(
    'workspace.invitation.cancelled',
    actor_id,
    invitation.invited_user_id,
    invitation.organisation_id,
    NULL,
    jsonb_build_object(
      'status',
      'pending'
    ),
    jsonb_build_object(
      'status',
      'cancelled'
    ),
    jsonb_build_object(
      'invitation_id',
      invitation.id
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_workspace_invitation(
  uuid
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.cancel_workspace_invitation(
  uuid
) TO authenticated;