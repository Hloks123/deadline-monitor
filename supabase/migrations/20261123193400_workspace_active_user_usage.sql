-- Step 2.5: authoritative active operational user count for each Workspace.
-- Assistant Consultant memberships remain counted for compatibility.

CREATE OR REPLACE FUNCTION public.get_workspace_usage(
  target_organisation_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN organisation.id IS NULL THEN NULL
    WHEN NOT (
      public.has_platform_role(ARRAY['main_consultant', 'administrator']::text[])
      OR EXISTS (
        SELECT 1
        FROM public.organisation_memberships AS actor_membership
        JOIN public.profiles AS actor_profile
          ON actor_profile.id = actor_membership.user_id
        WHERE actor_membership.organisation_id = organisation.id
          AND actor_membership.user_id = (SELECT auth.uid())
          AND actor_membership.active
          AND actor_profile.active
          AND actor_membership.role IN (
            'assistant_consultant',
            'client_administrator',
            'client_user'
          )
      )
    ) THEN NULL
    ELSE jsonb_build_object(
      'activeUsers',
      (
        SELECT pg_catalog.count(DISTINCT membership.user_id)
        FROM public.organisation_memberships AS membership
        JOIN public.profiles AS profile
          ON profile.id = membership.user_id
        WHERE membership.organisation_id = organisation.id
          AND membership.active
          AND profile.active
          AND membership.role IN (
            'assistant_consultant',
            'client_administrator',
            'client_user'
          )
      ),
      'limit',
      organisation.active_user_limit,
      'unlimited',
      organisation.active_user_limit IS NULL,
      'remaining',
      CASE
        WHEN organisation.active_user_limit IS NULL THEN NULL
        WHEN organisation.active_user_limit >
          (
            SELECT pg_catalog.count(DISTINCT membership.user_id)
            FROM public.organisation_memberships AS membership
            JOIN public.profiles AS profile
              ON profile.id = membership.user_id
            WHERE membership.organisation_id = organisation.id
              AND membership.active
              AND profile.active
              AND membership.role IN (
                'assistant_consultant',
                'client_administrator',
                'client_user'
              )
          )
        THEN organisation.active_user_limit -
          (
            SELECT pg_catalog.count(DISTINCT membership.user_id)
            FROM public.organisation_memberships AS membership
            JOIN public.profiles AS profile
              ON profile.id = membership.user_id
            WHERE membership.organisation_id = organisation.id
              AND membership.active
              AND profile.active
              AND membership.role IN (
                'assistant_consultant',
                'client_administrator',
                'client_user'
              )
          )
        ELSE 0
      END,
      'overLimit',
      organisation.active_user_limit IS NOT NULL
        AND (
          SELECT pg_catalog.count(DISTINCT membership.user_id)
          FROM public.organisation_memberships AS membership
          JOIN public.profiles AS profile
            ON profile.id = membership.user_id
          WHERE membership.organisation_id = organisation.id
            AND membership.active
            AND profile.active
            AND membership.role IN (
              'assistant_consultant',
              'client_administrator',
              'client_user'
            )
        ) > organisation.active_user_limit
    )
  END
  FROM public.organisations AS organisation
  WHERE organisation.id = target_organisation_id;
$$;

COMMENT ON FUNCTION public.get_workspace_usage(uuid) IS
  'Returns one authoritative count of active operational Workspace users. Assistant Consultant memberships remain counted during compatibility. NULL capacity means Unlimited.';

REVOKE ALL ON FUNCTION public.get_workspace_usage(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_workspace_usage(uuid) TO authenticated;
