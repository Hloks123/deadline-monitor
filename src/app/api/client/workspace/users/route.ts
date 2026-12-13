import { NextResponse } from "next/server";
import { safeBackendFailure } from "@/lib/admin/authorization";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const supabase = await createClient();
  const access = await getWorkspaceAccess(supabase);
  if (access.status !== "authorized") {
    return NextResponse.json(
      { error: "Sign in with an active Workspace account to search users." },
      { status: access.status === "unauthenticated" ? 401 : 403 },
    );
  }

  const workspaceId = new URL(request.url).searchParams.get("workspace")?.trim() ?? "";
  const managerMembership = access.memberships.find((membership) =>
    membership.organisationId === workspaceId &&
    membership.role === "client_administrator",
  );
  if (!managerMembership || access.memberships.some(({ role }) => role === "assistant_consultant")) {
    return NextResponse.json(
      { error: "Only an active Manager can search users for this Workspace." },
      { status: 403 },
    );
  }

  const search =
    new URL(request.url).searchParams.get("search")?.trim() ?? "";
  if (search.length < 2) {
    return NextResponse.json({
      users: [],
    });
  }
  if (search.length > 80 || !/^[\p{L}\p{N}@.+ _'-]+$/u.test(search)) {
    return NextResponse.json({ error: "Enter a valid user search." }, { status: 400 });
  }

  const admin = createAdminClient();

  if (!admin) {
    return safeBackendFailure();
  }

  const { data: profiles, error } = await admin
    .from("profiles")
    .select("id, display_name, email, active")
    .eq("active", true)
    .or(`display_name.ilike.%${search}%,email.ilike.%${search}%`)
    .neq("id", access.userId)
    .limit(25);

  if (error) {
    return safeBackendFailure();
  }

  const candidateIds = (profiles ?? []).map(({ id }) => id);
  const { data: existingMemberships, error: membershipError } = candidateIds.length
    ? await admin
        .from("organisation_memberships")
        .select("user_id")
        .eq("organisation_id", workspaceId)
        .in("user_id", candidateIds)
        .eq("active", true)
    : { data: [], error: null };
  if (membershipError) return safeBackendFailure();
  const alreadyAssigned = new Set((existingMemberships ?? []).map(({ user_id }) => user_id));
  const users = (profiles ?? [])
    .filter((candidate) => !alreadyAssigned.has(candidate.id))
    .map((candidate) => ({
      id: candidate.id,
      name: candidate.display_name ?? "",
      email: candidate.email ?? "",
    }));

  return NextResponse.json(
    { users },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}