BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('workspace-payslips', 'workspace-payslips', false, 52428800)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM storage.buckets
    WHERE id = 'workspace-payslips'
      AND name = 'workspace-payslips'
      AND public IS FALSE
      AND file_size_limit = 52428800
  ) THEN
    RAISE EXCEPTION 'The workspace-payslips bucket must be private and use the expected size limit.';
  END IF;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.workspace_payslips
    WHERE deleted_at IS NULL
    GROUP BY organisation_id, lower(btrim(employee_number)), btrim(payroll_period)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate active employee-period payslips must be reconciled before enabling uniqueness.';
  END IF;
END;
$$;

CREATE UNIQUE INDEX workspace_payslips_active_employee_period_unique
  ON public.workspace_payslips
    (organisation_id, lower(btrim(employee_number)), btrim(payroll_period))
  WHERE deleted_at IS NULL;

CREATE TABLE public.workspace_payroll_employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  employee_name text NOT NULL CHECK (length(btrim(employee_name)) BETWEEN 1 AND 200),
  employee_number text NOT NULL CHECK (length(btrim(employee_number)) BETWEEN 1 AND 100),
  employee_id_number text CHECK (
    employee_id_number IS NULL OR length(btrim(employee_id_number)) BETWEEN 1 AND 100
  ),
  income_tax_number text CHECK (
    income_tax_number IS NULL OR income_tax_number ~ '^[0-9]{10}$'
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, id)
);

CREATE UNIQUE INDEX workspace_payroll_employee_number_unique
  ON public.workspace_payroll_employees
    (organisation_id, lower(btrim(employee_number)));
CREATE UNIQUE INDEX workspace_payroll_employee_id_unique
  ON public.workspace_payroll_employees
    (organisation_id, lower(regexp_replace(btrim(employee_id_number), '\s+', '', 'g')))
  WHERE employee_id_number IS NOT NULL;
CREATE UNIQUE INDEX workspace_payroll_tax_number_unique
  ON public.workspace_payroll_employees
    (organisation_id, btrim(income_tax_number))
  WHERE income_tax_number IS NOT NULL;

INSERT INTO public.workspace_payroll_employees
  (organisation_id, employee_name, employee_number)
SELECT DISTINCT ON (slip.organisation_id, lower(btrim(slip.employee_number)))
  slip.organisation_id,
  slip.employee_name,
  slip.employee_number
FROM public.workspace_payslips AS slip
ORDER BY
  slip.organisation_id,
  lower(btrim(slip.employee_number)),
  slip.created_at,
  slip.id
ON CONFLICT DO NOTHING;

CREATE TRIGGER workspace_payroll_employees_set_updated_at
  BEFORE UPDATE ON public.workspace_payroll_employees
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.workspace_payroll_employees ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workspace_payroll_employees
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.workspace_payroll_employees
  TO service_role;

ALTER TABLE public.workspace_payslip_versions
  ADD COLUMN payroll_data jsonb,
  ADD CONSTRAINT workspace_payslip_versions_payroll_data_object
    CHECK (payroll_data IS NULL OR jsonb_typeof(payroll_data) = 'object');

CREATE FUNCTION public.save_workspace_payslip_versions_v2(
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
  saved record;
  issue jsonb;
  payroll_data_value jsonb;
  identity_number text;
  tax_number text;
BEGIN
  IF jsonb_typeof(issues) IS DISTINCT FROM 'array'
    OR jsonb_array_length(issues) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid payslip versions' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(issues) WITH ORDINALITY AS first_issue(value, position)
    JOIN jsonb_array_elements(issues) WITH ORDINALITY AS second_issue(value, position)
      ON first_issue.position < second_issue.position
    WHERE lower(btrim(first_issue.value->>'employee_number'))
        = lower(btrim(second_issue.value->>'employee_number'))
      AND (
        NULLIF(btrim(first_issue.value->>'employee_id_number'), '')
          IS DISTINCT FROM NULLIF(btrim(second_issue.value->>'employee_id_number'), '')
        OR NULLIF(btrim(first_issue.value->>'income_tax_number'), '')
          IS DISTINCT FROM NULLIF(btrim(second_issue.value->>'income_tax_number'), '')
      )
  ) THEN
    RAISE EXCEPTION 'One employee has conflicting identifiers in this batch'
      USING ERRCODE = '23505';
  END IF;

  FOR issue IN SELECT entries.value FROM jsonb_array_elements(issues) AS entries(value) LOOP
    payroll_data_value := issue->'payroll_data';
    IF jsonb_typeof(payroll_data_value) IS DISTINCT FROM 'object'
      OR COALESCE(payroll_data_value->>'employee_number', '') <> btrim(issue->>'employee_number')
      OR COALESCE(payroll_data_value->>'employee_name', '') <> btrim(issue->>'employee_name')
      OR COALESCE(payroll_data_value->>'payroll_period', '') <> btrim(issue->>'payroll_period')
      OR COALESCE(payroll_data_value->>'employee_id', '')
        IS DISTINCT FROM COALESCE(issue->>'employee_id_number', '')
      OR COALESCE(payroll_data_value->>'income_tax_number', '')
        IS DISTINCT FROM COALESCE(issue->>'income_tax_number', '')
      OR length(COALESCE(issue->>'employee_id_number', '')) > 100
      OR (
        NULLIF(btrim(issue->>'income_tax_number'), '') IS NOT NULL
        AND (issue->>'income_tax_number') !~ '^[0-9]{10}$'
      ) THEN
      RAISE EXCEPTION 'Invalid payslip employee data' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  FOR saved IN
    SELECT *
    FROM public.save_workspace_payslip_versions(
      target_workspace,
      actor_id,
      version_of,
      issues
    )
  LOOP
    SELECT entries.value
    INTO issue
    FROM jsonb_array_elements(issues) AS entries(value)
    WHERE entries.value->>'version_id' = saved.version_id::text;

    payroll_data_value := issue->'payroll_data';
    identity_number := NULLIF(btrim(issue->>'employee_id_number'), '');
    tax_number := NULLIF(btrim(issue->>'income_tax_number'), '');

    INSERT INTO public.workspace_payroll_employees AS employee
      (organisation_id, employee_name, employee_number, employee_id_number, income_tax_number)
    VALUES (
      target_workspace,
      btrim(issue->>'employee_name'),
      btrim(issue->>'employee_number'),
      identity_number,
      tax_number
    )
    ON CONFLICT (organisation_id, (lower(btrim(employee_number))))
    DO UPDATE SET
      employee_name = EXCLUDED.employee_name,
      employee_id_number = COALESCE(EXCLUDED.employee_id_number, employee.employee_id_number),
      income_tax_number = COALESCE(EXCLUDED.income_tax_number, employee.income_tax_number);

    UPDATE public.workspace_payslip_versions
    SET payroll_data = payroll_data_value
    WHERE organisation_id = target_workspace
      AND id = saved.version_id;

    payslip_id := saved.payslip_id;
    version_id := saved.version_id;
    version_number := saved.version_number;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.save_workspace_payslip_versions_v2(uuid, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_workspace_payslip_versions_v2(uuid, uuid, uuid, jsonb)
  TO service_role;
REVOKE EXECUTE ON FUNCTION public.save_workspace_payslip_versions(uuid, uuid, uuid, jsonb)
  FROM service_role;

COMMIT;
