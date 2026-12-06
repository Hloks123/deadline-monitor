import { NextResponse } from "next/server";
import { invalidRequest, safeBackendFailure } from "@/lib/admin/authorization";
import { requireDocumentWorkspace } from "@/lib/documents/server";
import { validDocumentId } from "@/lib/documents/uploadValidation";
import { authoriseOrganisationRecordAccess } from "@/lib/monitoredRecords/server";
import { mapMonitoredRecordAuditRow } from "@/lib/monitoredRecords/auditHistory";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const workspace = query.get("workspace");
  const cursor = query.get("cursor");
  if ((cursor !== null && !validDocumentId(cursor)) || query.has("offset")) {
    return invalidRequest("Choose a valid audit page.");
  }
  const documentAccess = await requireDocumentWorkspace(workspace);
  if ("response" in documentAccess) return documentAccess.response;
  const access = await authoriseOrganisationRecordAccess(documentAccess.workspace);
  if (!access.ok) return access.response;

  let list = access.supabase.from("organisation_audit_events")
    .select("id, record_id, record_name, actor_label, action, field, previous_value, new_value, occurred_at, legacy_date_text, organisation_records!inner(id, organisation_id, deleted_at)")
    .eq("organisation_id", access.organisation.id)
    .eq("organisation_records.organisation_id", access.organisation.id)
    .is("organisation_records.deleted_at", null)
    .order("id");
  if (cursor) list = list.gt("id", cursor);
  const { data, error } = await list.limit(101);
  if (error) return safeBackendFailure();
  const page = data.slice(0, 100);
  const events = page.map((row) => mapMonitoredRecordAuditRow(row, row.record_id));
  if (events.some((event) => event === null)) return safeBackendFailure();
  return NextResponse.json({ events, nextCursor: data.length > 100 ? page[page.length - 1].id : null }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
