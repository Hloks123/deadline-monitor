-- Step 2.15: enforce finite Workspace membership capacity safely under concurrency.

CREATE FUNCTION public.protect_workspace_membership_capacity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  configured_limit integer;
  active_user_count integer;
BEGIN
  IF NEW.active
    AND NEW.role IN (
      'assistant_consultant',
      'client_administrator',
      'client_user'
    ) THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(NEW.organisation_id::text, 0)
    );

    SELECT organisation.active_user_limit
    INTO configured_limit
    FROM public.organisations AS organisation
    WHERE organisation.id = NEW.organisation_id;

    IF configured_limit IS NOT NULL THEN
      SELECT pg_catalog.count(DISTINCT membership.user_id)::integer
      INTO active_user_count
      FROM public.organisation_memberships AS membership
      JOIN public.profiles AS profile
        ON profile.id = membership.user_id
      WHERE membership.organisation_id = NEW.organisation_id
        AND membership.active
        AND profile.active
        AND membership.role IN (
          'assistant_consultant',
          'client_administrator',
          'client_user'
        );

      IF TG_OP = 'INSERT'
        OR (
          TG_OP = 'UPDATE'
          AND OLD.active = false
        ) THEN
        active_user_count := active_user_count + 1;
      END IF;

      IF active_user_count > configured_limit THEN
        RAISE EXCEPTION
          'This Workspace has reached its user limit of % active users. An Administrator must increase the limit before another user can be added.',
          configured_limit
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_workspace_membership_capacity_insert
  BEFORE INSERT ON public.organisation_memberships
  FOR EACH ROW EXECUTE FUNCTION public.protect_workspace_membership_capacity();

CREATE TRIGGER protect_workspace_membership_capacity_update
  BEFORE UPDATE OF active, role ON public.organisation_memberships
  FOR EACH ROW EXECUTE FUNCTION public.protect_workspace_membership_capacity();

REVOKE ALL ON FUNCTION public.protect_workspace_membership_capacity()
  FROM PUBLIC, anon, authenticated;
