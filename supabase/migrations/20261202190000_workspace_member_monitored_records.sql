ALTER POLICY organisation_records_manager_select
  ON public.organisation_records
  USING (public.has_organisation_role(organisation_id, ARRAY['client_administrator', 'client_user']::text[]));

ALTER POLICY organisation_records_manager_insert
  ON public.organisation_records
  WITH CHECK (
    public.has_organisation_role(organisation_id, ARRAY['client_administrator', 'client_user']::text[])
    AND created_by = (SELECT auth.uid())
    AND updated_by = (SELECT auth.uid())
  );

ALTER POLICY organisation_records_manager_update
  ON public.organisation_records
  USING (public.has_organisation_role(organisation_id, ARRAY['client_administrator', 'client_user']::text[]))
  WITH CHECK (
    public.has_organisation_role(organisation_id, ARRAY['client_administrator', 'client_user']::text[])
    AND updated_by = (SELECT auth.uid())
  );

ALTER POLICY organisation_record_audit_manager_select
  ON public.organisation_audit_events
  USING (
    record_id IS NOT NULL
    AND public.has_organisation_role(organisation_id, ARRAY['client_administrator', 'client_user']::text[])
  );

ALTER POLICY organisation_record_communications_manager_select
  ON public.organisation_communications
  USING (
    record_id IS NOT NULL
    AND public.has_organisation_role(organisation_id, ARRAY['client_administrator', 'client_user']::text[])
  );
