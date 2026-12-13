BEGIN;

CREATE TABLE public.workspace_payslips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  employee_name text NOT NULL CHECK (length(btrim(employee_name)) BETWEEN 1 AND 200),
  employee_number text NOT NULL CHECK (length(btrim(employee_number)) BETWEEN 1 AND 100),
  payroll_period text NOT NULL CHECK (length(btrim(payroll_period)) BETWEEN 1 AND 100),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.profiles(id),
  UNIQUE (organisation_id, id),
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);

CREATE INDEX workspace_payslips_workspace_period
  ON public.workspace_payslips (organisation_id, payroll_period, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX workspace_payslips_workspace_employee
  ON public.workspace_payslips (organisation_id, lower(employee_name), employee_number)
  WHERE deleted_at IS NULL;
CREATE TABLE public.workspace_payslip_versions (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  payslip_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  employee_name text NOT NULL CHECK (length(btrim(employee_name)) BETWEEN 1 AND 200),
  employee_number text NOT NULL CHECK (length(btrim(employee_number)) BETWEEN 1 AND 100),
  payroll_period text NOT NULL CHECK (length(btrim(payroll_period)) BETWEEN 1 AND 100),
  design text NOT NULL CHECK (design IN ('modern', 'classic', 'executive')),
  original_filename text NOT NULL
    CHECK (length(btrim(original_filename)) BETWEEN 1 AND 255)
    CHECK (original_filename ~ '^[a-z0-9-]+[.]pdf$'),
  content_type text NOT NULL DEFAULT 'application/pdf'
    CHECK (content_type = 'application/pdf'),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 52428800),
  checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
  storage_path text NOT NULL UNIQUE,
  generated_by uuid NOT NULL REFERENCES public.profiles(id),
  generated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id),
  UNIQUE (organisation_id, payslip_id, version_number),
  FOREIGN KEY (organisation_id, payslip_id)
    REFERENCES public.workspace_payslips (organisation_id, id),
  CHECK (storage_path = organisation_id::text || '/' || id::text)
);

ALTER TABLE public.workspace_payslips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_payslip_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workspace_payslips, public.workspace_payslip_versions
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.workspace_payslips,
  public.workspace_payslip_versions TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('workspace-payslips', 'workspace-payslips', false, 52428800);

CREATE FUNCTION public.save_workspace_payslip_versions(
  target_workspace uuid,
  actor_id uuid,
  version_of uuid,
  issues jsonb
)
RETURNS TABLE (payslip_id uuid, version_id uuid, version_number integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  issue jsonb;
  current_id uuid;
  current_employee_name text;
  current_employee_number text;
  current_period text;
  next_version integer;
  requested_version uuid;
  requested_path text;
  issue_employee_name text;
  issue_employee_number text;
  issue_period text;
  issue_design text;
  issue_filename text;
  issue_size bigint;
  issue_checksum text;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.organisation_memberships AS membership
    WHERE membership.organisation_id = target_workspace
      AND membership.user_id = actor_id
      AND membership.active
      AND membership.payroll_access IS TRUE
      AND membership.role IN ('client_administrator', 'client_user')
  ) THEN
    RAISE EXCEPTION 'Payroll access denied' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(issues) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid payslip versions' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(issues) NOT BETWEEN 1 AND 50
    OR (version_of IS NOT NULL AND jsonb_array_length(issues) <> 1) THEN
    RAISE EXCEPTION 'Invalid payslip versions' USING ERRCODE = '22023';
  END IF;

  IF version_of IS NOT NULL THEN
    SELECT slip.id, slip.employee_name, slip.employee_number, slip.payroll_period
    INTO current_id, current_employee_name, current_employee_number, current_period
    FROM public.workspace_payslips AS slip
    WHERE slip.organisation_id = target_workspace
      AND slip.id = version_of
      AND slip.deleted_at IS NULL
    FOR UPDATE;
    IF current_id IS NULL THEN
      RAISE EXCEPTION 'Payslip is unavailable' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(current_id::text, 9381)
    );
  END IF;

  FOR issue IN SELECT entries.value FROM jsonb_array_elements(issues) AS entries(value) LOOP
    IF jsonb_typeof(issue) <> 'object'
      OR COALESCE(issue->>'version_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      OR COALESCE(issue->>'storage_path', '') = ''
      OR COALESCE(issue->>'employee_name', '') = ''
      OR length(issue->>'employee_name') > 200
      OR COALESCE(issue->>'employee_number', '') = ''
      OR length(issue->>'employee_number') > 100
      OR COALESCE(issue->>'payroll_period', '') = ''
      OR length(issue->>'payroll_period') > 100
      OR COALESCE(issue->>'design', '') NOT IN ('modern', 'classic', 'executive')
      OR COALESCE(issue->>'original_filename', '') = ''
      OR length(issue->>'original_filename') > 255
      OR COALESCE(issue->>'checksum', '') !~ '^[0-9a-f]{64}$'
      OR COALESCE(issue->>'size_bytes', '') !~ '^[1-9][0-9]{0,7}$' THEN
      RAISE EXCEPTION 'Invalid payslip version metadata' USING ERRCODE = '22023';
    END IF;

    requested_version := (issue->>'version_id')::uuid;
    requested_path := issue->>'storage_path';
    issue_employee_name := btrim(issue->>'employee_name');
    issue_employee_number := btrim(issue->>'employee_number');
    issue_period := btrim(issue->>'payroll_period');
    issue_design := issue->>'design';
    issue_filename := issue->>'original_filename';
    issue_size := (issue->>'size_bytes')::bigint;
    issue_checksum := issue->>'checksum';
    IF issue_size > 52428800 THEN
      RAISE EXCEPTION 'Payslip version is too large' USING ERRCODE = '22023';
    END IF;
    IF requested_path <> (target_workspace::text || '/' || requested_version::text) THEN
      RAISE EXCEPTION 'Invalid payslip storage path' USING ERRCODE = '22023';
    END IF;

    IF version_of IS NULL THEN
      INSERT INTO public.workspace_payslips
        (organisation_id, employee_name, employee_number, payroll_period, created_by)
      VALUES
        (target_workspace, issue_employee_name, issue_employee_number, issue_period, actor_id)
      RETURNING id INTO current_id;
      next_version := 1;
    ELSE
      IF issue_employee_number <> current_employee_number
        OR issue_period <> current_period THEN
        RAISE EXCEPTION 'A payslip version must preserve employee and period details'
          USING ERRCODE = '22023';
      END IF;
      UPDATE public.workspace_payslips AS slip
      SET employee_name = issue_employee_name
      WHERE slip.organisation_id = target_workspace AND slip.id = current_id;
      SELECT COALESCE(max(version.version_number), 0) + 1
      INTO next_version
      FROM public.workspace_payslip_versions AS version
      WHERE version.organisation_id = target_workspace
        AND version.payslip_id = current_id;
    END IF;

    INSERT INTO public.workspace_payslip_versions
      (id, organisation_id, payslip_id, version_number, employee_name, employee_number,
       payroll_period, design, original_filename, size_bytes, checksum, storage_path,
       generated_by)
    VALUES
      (requested_version, target_workspace, current_id, next_version, issue_employee_name,
       issue_employee_number, issue_period, issue_design, issue_filename, issue_size,
       issue_checksum, requested_path, actor_id);

    payslip_id := current_id;
    version_id := requested_version;
    version_number := next_version;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.save_workspace_payslip_versions(uuid, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_workspace_payslip_versions(uuid, uuid, uuid, jsonb)
  TO service_role;

COMMIT;
