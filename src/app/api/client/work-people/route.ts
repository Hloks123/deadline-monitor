import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  backendFailure,
} from "@/lib/clientWorkApi";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;

  const { membership, access, session } = authorization.context;
  let query = session
    .from("responsible_people")
    .select("id, name, organisation_id")
    .eq("organisation_id", membership.organisationId)
    .eq("active", true)
    .order("name", { ascending: true });

  if (membership.role === "client_user") {
    query = query.eq("profile_id", access.userId);
  }

  const { data, error } = await query;
  if (error) return backendFailure();

  return NextResponse.json(
    {
      people: (data ?? []).map(({ id, name, organisation_id }) => ({
        id,
        name,
        organisation_id,
      })),
      workspaceId: membership.organisationId,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
