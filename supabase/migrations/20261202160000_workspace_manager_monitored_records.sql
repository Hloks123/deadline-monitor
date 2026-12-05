CREATE POLICY organisation_records_manager_select
  ON public.organisation_records FOR SELECT TO authenticated
  USING (public.has_organisation_role(organisation_id, ARRAY['client_administrator']::text[]));

CREATE POLICY organisation_records_manager_insert
  ON public.organisation_records FOR INSERT TO authenticated
  WITH CHECK (
    public.has_organisation_role(organisation_id, ARRAY['client_administrator']::text[])
    AND created_by = (SELECT auth.uid())
    AND updated_by = (SELECT auth.uid())
  );

CREATE POLICY organisation_records_manager_update
  ON public.organisation_records FOR UPDATE TO authenticated
  USING (public.has_organisation_role(organisation_id, ARRAY['client_administrator']::text[]))
  WITH CHECK (
    public.has_organisation_role(organisation_id, ARRAY['client_administrator']::text[])
    AND updated_by = (SELECT auth.uid())
  );

CREATE POLICY organisation_record_audit_manager_select
  ON public.organisation_audit_events FOR SELECT TO authenticated
  USING (
    record_id IS NOT NULL
    AND public.has_organisation_role(organisation_id, ARRAY['client_administrator']::text[])
  );

CREATE POLICY organisation_record_communications_manager_select
  ON public.organisation_communications FOR SELECT TO authenticated
  USING (
    record_id IS NOT NULL
    AND public.has_organisation_role(organisation_id, ARRAY['client_administrator']::text[])
  );
