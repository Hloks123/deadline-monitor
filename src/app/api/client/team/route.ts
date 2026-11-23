import { NextResponse } from "next/server";
import {
  adminServiceUnavailable,
  safeBackendFailure,
} from "@/lib/admin/authorization";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceUsage } from "@/lib/workspaceCapacity";

export const dynamic = "force-dynamic";

async function getSeniorManagerContext() {
  const supabase = await createClient();
  const access = await getWorkspaceAccess(supabase);
  if (access.status !== "authorized") {
    return {
      response: NextResponse.json(
        { error: "Sign in with an active client account to continue." },
        { status: access.status === "unauthenticated" ? 401 : 403 },
      ),
    };
  }
  const clientMemberships = access.memberships.filter(
    ({ role }) => role === "client_administrator" || role === "client_user",
  );
  const manager = clientMemberships.find(
    ({ role }) => role === "client_administrator",
  );
  if (
    access.memberships.some(({ role }) => role === "assistant_consultant") ||
    clientMemberships.length !== 1 ||
    !manager
  ) {
    return {
      response: NextResponse.json(
        { error: "Only an active Workspace Manager can access Team / Access." },
        { status: 403 },
      ),
    };
  }
  return { access, membership: manager, supabase };
}

export async function GET(request: Request) {
  const context = await getSeniorManagerContext();
  if ("response" in context) return context.response;
  const admin = createAdminClient();
  if (!admin) return adminServiceUnavailable();

  const { data: memberships, error: membershipsError } = await admin
    .from("organisation_memberships")
    .select("user_id, role, active, is_primary, job_title, created_at")
    .eq("organisation_id", context.membership.organisationId)
    .in("role", ["client_administrator", "client_user"])
    .order("created_at");
  if (membershipsError) return safeBackendFailure();
  const userIds = [...new Set((memberships ?? []).map(({ user_id }) => user_id))];
  const { data: profiles, error: profilesError } = userIds.length
    ? await admin
        .from("profiles")
        .select("id, display_name, email, active")
        .in("id", userIds)
    : { data: [], error: null };
  if (profilesError) return safeBackendFailure();
  const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
  const members = (memberships ?? []).flatMap((membership) => {
    const profile = profileById.get(membership.user_id);
    if (!profile) return [];
    return [{
      id: profile.id,
      name: profile.display_name,
      email: profile.email ?? "",
      active: membership.active && profile.active,
      isSeniorManager: membership.is_primary,
      jobTitle: membership.job_title,
      role: membership.role,
    }];
  });
  const search = new URL(request.url).searchParams.get("search")?.trim() ?? "";
  let searchResults: Array<{ id: string; name: string; email: string }> = [];
  if (search) {
    const { data: activeProfiles, error: searchError } = await admin
      .from("profiles")
      .select("id, display_name, email, active")
      .eq("active", true);
    if (searchError) return safeBackendFailure();
    const normalizedSearch = search.toLocaleLowerCase();
    searchResults = (activeProfiles ?? []).flatMap((profile) => {
      const name = profile.display_name || "";
      const email = profile.email || "";
      if (
        !name.toLocaleLowerCase().includes(normalizedSearch) &&
        !email.toLocaleLowerCase().includes(normalizedSearch)
      ) {
        return [];
      }
      return [{ id: profile.id, name, email }];
    }).slice(0, 25);
  }
  const usage = await getWorkspaceUsage(
    context.supabase,
    context.membership.organisationId,
  );
  return NextResponse.json(
    { members, searchResults, usage },
    { headers: { "Cache-Control": "no-store" } },
  );
}
