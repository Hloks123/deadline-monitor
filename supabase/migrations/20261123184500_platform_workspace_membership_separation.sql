-- Step 2.2: platform roles do not grant automatic operational Workspace access.
-- Active organisation membership is now the tenant-access predicate.

CREATE OR REPLACE FUNCTION public.can_access_organisation(
  target_organisation_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.profiles AS profile
      WHERE profile.id = (SELECT auth.uid())
        AND profile.active
    )
    AND EXISTS (
      SELECT 1
      FROM public.organisations AS organisation
      WHERE organisation.id = target_organisation_id
        AND organisation.status = 'active'
        AND EXISTS (
          SELECT 1
          FROM public.organisation_memberships AS membership
          WHERE membership.organisation_id = organisation.id
            AND membership.user_id = (SELECT auth.uid())
            AND membership.active
            AND membership.role IN (
              'assistant_consultant',
              'client_administrator',
              'client_user'
            )
        )
    );
$$;

COMMENT ON FUNCTION public.can_access_organisation(uuid) IS
  'Returns true only for an active profile with an active organisation membership. Platform roles are not organisation membership.';

DROP POLICY organisation_memberships_select_self_or_authorised_role
  ON public.organisation_memberships;

CREATE POLICY organisation_memberships_select_self_or_authorised_role
  ON public.organisation_memberships
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND public.can_access_organisation(organisation_id)
  );
