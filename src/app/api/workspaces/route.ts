import { NextResponse } from "next/server";
import { safeBackendFailure } from "@/lib/admin/authorization";
import { buildOperationalWorkspaces } from "@/lib/operationalWorkspaces";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const recognisedMembershipRoles = [
  "assistant_consultant",
  "client_administrator",
  "client_user",
];
const operationalRoles = ["assistant_consultant", "client_administrator", "client_user"];

type WorkspaceSummary = {
  activeUsers: number | null;
  monitoredRecords: number | null;
};

function readActiveUserCount(value: unknown): number | null {
  if (!value || typeof value !== "object" || !("activeUsers" in value)) {
    return null;
  }
  const activeUsers = value.activeUsers;
  return typeof activeUsers === "number" &&
    Number.isSafeInteger(activeUsers) &&
    activeUsers >= 0
    ? activeUsers
    : null;
}

async function getWorkspaceSummary(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organisationId: string,
): Promise<WorkspaceSummary> {
  const activeUsersPromise = (async () => {
    try {
      const { data, error } = await supabase.rpc("get_workspace_usage", {
        target_organisation_id: organisationId,
      });
      if (error) {
        console.error("[api/workspaces] Active-user count unavailable.");
        return null;
      }
      const activeUsers = readActiveUserCount(data);
      if (activeUsers === null) {
        console.error("[api/workspaces] Active-user count unavailable.");
      }
      return activeUsers;
    } catch {
      console.error("[api/workspaces] Active-user count unavailable.");
      return null;
    }
  })();

  const monitoredRecordsPromise = (async () => {
    try {
      const { count, error } = await supabase
        .from("organisation_client_records")
        .select("record_id", { count: "exact", head: true })
        .eq("organisation_id", organisationId);
      if (
        error ||
        typeof count !== "number" ||
        !Number.isSafeInteger(count) ||
        count < 0
      ) {
        console.error("[api/workspaces] Monitored-record count unavailable.");
        return null;
      }
      return count;
    } catch {
      console.error("[api/workspaces] Monitored-record count unavailable.");
      return null;
    }
  })();

  const [activeUsers, monitoredRecords] = await Promise.all([
    activeUsersPromise,
    monitoredRecordsPromise,
  ]);
  return { activeUsers, monitoredRecords };
}

export async function GET() {
  const supabase = await createClient();
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError) {
    if (authError.name === "AuthSessionMissingError") {
      return NextResponse.json({ error: "Sign in to view your Workspaces." }, { status: 401 });
    }
    return safeBackendFailure();
  }
  const user = authData.user;
  if (!user) {
    return NextResponse.json({ error: "Sign in to view your Workspaces." }, { status: 401 });
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("active")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) return safeBackendFailure();
  if (!profile?.active) {
    return NextResponse.json(
      { error: "Your account is not active.", workspaces: [] },
      { status: 403 },
    );
  }

  const { data: memberships, error: membershipsError } = await supabase
    .from("organisation_memberships")
    .select("user_id, organisation_id, role, active")
    .eq("user_id", user.id)
    .eq("active", true)
    .in("role", recognisedMembershipRoles);
  if (membershipsError) return safeBackendFailure();

  const organisationIds = [
    ...new Set((memberships ?? []).map(({ organisation_id }) => organisation_id)),
  ];
  const { data: organisations, error: organisationsError } = organisationIds.length
    ? await supabase
        .from("organisations")
        .select("id, name, status, workspace_type")
        .in("id", organisationIds)
        .eq("status", "active")
    : { data: [], error: null };
  if (organisationsError) return safeBackendFailure();

  const candidateMemberships = (memberships ?? []).filter((membership) =>
    operationalRoles.includes(membership.role),
  );
  let platformAuthority: boolean | null = null;
  if (candidateMemberships.length === 1) {
    const { data: platformRoles, error: platformRolesError } = await supabase.rpc(
      "get_current_platform_roles",
    );
    if (platformRolesError || !Array.isArray(platformRoles)) {
      return safeBackendFailure();
    }
    platformAuthority = platformRoles.length > 0;
  }

  const workspaces = buildOperationalWorkspaces({
    userId: user.id,
    profileActive: profile.active,
    memberships: memberships ?? [],
    organisations: organisations ?? [],
    platformAuthority,
  });
  const workspacesWithSummary = await Promise.all(
    workspaces.map(async (workspace) => ({
      ...workspace,
      summary: await getWorkspaceSummary(supabase, workspace.id),
    })),
  );

  return NextResponse.json(
    { workspaces: workspacesWithSummary },
    { headers: { "Cache-Control": "no-store" } },
  );
}
