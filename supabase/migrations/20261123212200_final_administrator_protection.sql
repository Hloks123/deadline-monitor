-- Step 2.9: preserve at least one active Administrator-equivalent account.

CREATE OR REPLACE FUNCTION public.get_active_administrator_count(
  excluded_user_id uuid DEFAULT NULL,
  excluded_role text DEFAULT NULL
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.count(DISTINCT platform_role.user_id)::integer
  FROM public.platform_roles AS platform_role
  JOIN public.profiles AS profile
    ON profile.id = platform_role.user_id
  WHERE platform_role.active
    AND platform_role.role IN ('administrator', 'main_consultant')
    AND profile.active
    AND NOT (
      excluded_user_id IS NOT NULL
      AND (
        (excluded_role IS NULL AND platform_role.user_id = excluded_user_id)
        OR (
          excluded_role IS NOT NULL
          AND platform_role.user_id = excluded_user_id
          AND platform_role.role = excluded_role
        )
      )
    );
$$;

COMMENT ON FUNCTION public.get_active_administrator_count(uuid, text) IS
  'Counts active profiles with an active administrator or main_consultant role. Optional arguments model removal of one role or profile.';

REVOKE ALL ON FUNCTION public.get_active_administrator_count(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_active_administrator_count(uuid, text)
  TO authenticated;

CREATE FUNCTION public.protect_final_administrator_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.active
    AND NEW.active = false
    AND EXISTS (
      SELECT 1
      FROM public.platform_roles AS platform_role
      WHERE platform_role.user_id = OLD.id
        AND platform_role.active
        AND platform_role.role IN ('administrator', 'main_consultant')
    )
    AND public.get_active_administrator_count(OLD.id, NULL) < 1 THEN
    RAISE EXCEPTION 'At least one active Administrator must remain.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_final_administrator_profile
  BEFORE UPDATE OF active ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_final_administrator_profile();

CREATE FUNCTION public.protect_final_administrator_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.active
      AND NEW.active = false
      AND OLD.role IN ('administrator', 'main_consultant')
      AND public.get_active_administrator_count(OLD.user_id, OLD.role) < 1 THEN
      RAISE EXCEPTION 'At least one active Administrator must remain.'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF OLD.active
      AND OLD.role IN ('administrator', 'main_consultant')
      AND public.get_active_administrator_count(OLD.user_id, OLD.role) < 1 THEN
      RAISE EXCEPTION 'At least one active Administrator must remain.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER protect_final_administrator_role_update
  BEFORE UPDATE OF active ON public.platform_roles
  FOR EACH ROW EXECUTE FUNCTION public.protect_final_administrator_role();

CREATE TRIGGER protect_final_administrator_role_delete
  BEFORE DELETE ON public.platform_roles
  FOR EACH ROW EXECUTE FUNCTION public.protect_final_administrator_role();

REVOKE ALL ON FUNCTION public.protect_final_administrator_profile()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_final_administrator_role()
  FROM PUBLIC, anon, authenticated;
