BEGIN;

ALTER TABLE public.organisation_memberships
  ADD COLUMN payroll_access boolean NOT NULL DEFAULT false;

CREATE TABLE public.organisation_document_branding (
  organisation_id uuid PRIMARY KEY
    REFERENCES public.organisations (id) ON DELETE CASCADE,
  preparer_name text NOT NULL DEFAULT ''
    CHECK (length(btrim(preparer_name)) <= 200),
  preparer_logo_path text,
  preparer_logo_name text,
  preparer_logo_content_type text
    CHECK (preparer_logo_content_type IS NULL OR preparer_logo_content_type IN (
      'image/png', 'image/jpeg', 'image/webp'
    )),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organisation_document_branding_logo_fields_check CHECK (
    (preparer_logo_path IS NULL AND preparer_logo_name IS NULL
      AND preparer_logo_content_type IS NULL)
    OR
    (preparer_logo_path IS NOT NULL AND preparer_logo_name IS NOT NULL
      AND preparer_logo_content_type IS NOT NULL
      AND length(btrim(preparer_logo_name)) BETWEEN 1 AND 255
      AND preparer_logo_path LIKE organisation_id::text || '/preparer/%')
  )
);

CREATE TRIGGER organisation_document_branding_set_updated_at
  BEFORE UPDATE ON public.organisation_document_branding
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.organisation_document_branding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organisation_document_branding
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.organisation_document_branding TO service_role;

COMMIT;
