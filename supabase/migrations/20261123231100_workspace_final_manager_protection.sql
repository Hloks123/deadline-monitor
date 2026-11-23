-- Step 2.16: permit role/removal changes only while one active Workspace Manager remains.

CREATE OR REPLACE FUNCTION public.count_active_workspace_managers(
  target_organisation_id uuid,
  excluded_user_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.count(DISTINCT membership.user_id)::integer
  FROM public.organisation_memberships AS membership
  JOIN public.profiles AS profile
    ON profile.id = membership.user_id
  WHERE membership.organisation_id = target_organisation_id
    AND membership.active
    AND profile.active
    AND membership.role = 'client_administrator'
    AND (excluded_user_id IS NULL OR membership.user_id <> excluded_user_id);
$$;

REVOKE ALL ON FUNCTION public.count_active_workspace_managers(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_active_workspace_managers(uuid, uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.protect_primary_client_membership()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.role IN ('client_administrator', 'client_user') THEN
    IF OLD.is_primary THEN
      NEW.is_primary := NEW.role = 'client_administrator';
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

CREATE FUNCTION public.protect_final_workspace_manager()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  remaining_managers integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.organisation_id::text, 0)
  );

  IF OLD.active
    AND OLD.role = 'client_administrator'
    AND (
      NEW.active = false
      OR NEW.role = 'client_user'
    ) THEN
    remaining_managers := public.count_active_workspace_managers(
      OLD.organisation_id,
      OLD.user_id
    );
    IF remaining_managers < 1 THEN
      RAISE EXCEPTION
        'At least one active Workspace Manager must remain. Appoint another Manager before removing or changing this Manager.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_final_workspace_manager_update
  BEFORE UPDATE OF active, role ON public.organisation_memberships
  FOR EACH ROW EXECUTE FUNCTION public.protect_final_workspace_manager();

CREATE FUNCTION public.protect_final_workspace_manager_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  remaining_managers integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(OLD.organisation_id::text, 0)
  );
  IF OLD.active AND OLD.role = 'client_administrator' THEN
    remaining_managers := public.count_active_workspace_managers(
      OLD.organisation_id,
      OLD.user_id
    );
    IF remaining_managers < 1 THEN
      RAISE EXCEPTION
        'At least one active Workspace Manager must remain. Appoint another Manager before removing or changing this Manager.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER protect_final_workspace_manager_delete
  BEFORE DELETE ON public.organisation_memberships
  FOR EACH ROW EXECUTE FUNCTION public.protect_final_workspace_manager_delete();

REVOKE ALL ON FUNCTION public.protect_final_workspace_manager()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_final_workspace_manager_delete()
  FROM PUBLIC, anon, authenticated;
