ALTER TABLE public.organisations
  ADD COLUMN workspace_type text;

UPDATE public.organisations
SET workspace_type = 'company'
WHERE workspace_type IS NULL;

ALTER TABLE public.organisations
  ALTER COLUMN workspace_type SET DEFAULT 'company',
  ALTER COLUMN workspace_type SET NOT NULL,
  ADD CONSTRAINT organisations_workspace_type_check
    CHECK (
      workspace_type IN (
        'company',
        'department',
        'project',
        'property',
        'fleet',
        'personal',
        'other'
      )
    );

COMMENT ON COLUMN public.organisations.workspace_type IS
  'Display classification for an operational Workspace; independent of service_package and status.';
