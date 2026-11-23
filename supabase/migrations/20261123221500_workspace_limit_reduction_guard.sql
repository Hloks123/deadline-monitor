-- Step 2.12: prevent direct database updates from lowering capacity below active users.

CREATE FUNCTION public.protect_workspace_limit_reduction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  active_user_count integer;
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.active_user_limit IS DISTINCT FROM OLD.active_user_limit
    AND NEW.active_user_limit IS NOT NULL THEN
    SELECT pg_catalog.count(DISTINCT membership.user_id)::integer
    INTO active_user_count
    FROM public.organisation_memberships AS membership
    JOIN public.profiles AS profile
      ON profile.id = membership.user_id
    WHERE membership.organisation_id = NEW.id
      AND membership.active
      AND profile.active
      AND membership.role IN (
        'assistant_consultant',
        'client_administrator',
        'client_user'
      );

    IF NEW.active_user_limit < active_user_count THEN
      RAISE EXCEPTION
        'Workspace limit cannot be lower than the current % active users.',
        active_user_count
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_workspace_limit_reduction
  BEFORE UPDATE OF active_user_limit ON public.organisations
  FOR EACH ROW EXECUTE FUNCTION public.protect_workspace_limit_reduction();

REVOKE ALL ON FUNCTION public.protect_workspace_limit_reduction()
  FROM PUBLIC, anon, authenticated;
