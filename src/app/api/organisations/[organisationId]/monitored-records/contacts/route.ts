import { NextResponse } from "next/server";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { safeBackendFailure } from "@/lib/admin/authorization";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/monitoredRecords/server";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ organisationId: string }> },
) {
  const { organisationId } = await context.params;
  if (!isUuid(organisationId)) {
    return NextResponse.json({ error: "The Workspace ID is invalid." }, { status: 400 });
  }

  const supabase = await createClient();
  const access = await getWorkspaceAccess(supabase);
  if (
    access.status !== "authorized" ||
    !access.memberships.some(
      (membership) =>
        membership.organisationId === organisationId &&
        (membership.role === "client_administrator" || membership.role === "client_user"),
    )
  ) {
    return NextResponse.json({ error: "You are not authorised to manage records in this Workspace." }, { status: 403 });
  }

  const [organisation, contacts] = await Promise.all([
    supabase.from("organisations").select("id, name")
      .eq("id", organisationId).eq("status", "active").maybeSingle(),
    supabase.from("organisation_contacts")
      .select("id, name, email, phone, role_title, authorised, primary_contact")
      .eq("organisation_id", organisationId).eq("active", true).eq("authorised", true),
  ]);
  if (organisation.error || contacts.error) return safeBackendFailure();
  if (!organisation.data) {
    return NextResponse.json({ error: "Workspace is unavailable." }, { status: 404 });
  }
  return NextResponse.json(
    { organisation: { ...organisation.data, contacts: contacts.data ?? [] } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
