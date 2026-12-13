BEGIN;

CREATE TABLE public.payslip_catalogue_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('department', 'earning', 'deduction')),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payslip_catalogue_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 100)
);

CREATE INDEX payslip_catalogue_workspace_lookup
  ON public.payslip_catalogue_items (organisation_id, item_type, active);

CREATE UNIQUE INDEX payslip_catalogue_unique_name
  ON public.payslip_catalogue_items (organisation_id, item_type, lower(name));

CREATE TRIGGER payslip_catalogue_set_updated_at
  BEFORE UPDATE ON public.payslip_catalogue_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.payslip_catalogue_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payslip_catalogue_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.payslip_catalogue_items TO service_role;

COMMIT;
