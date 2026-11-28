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
export async function POST(request: Request) {
  const supabase = await createClient();

  const { data: authData, error: authError } = await supabase.auth.getUser();

  if (authError) {
    if (authError.name === "AuthSessionMissingError") {
      return NextResponse.json(
        { error: "Sign in to create a Workspace." },
        { status: 401 },
      );
    }

    return safeBackendFailure();
  }

  const user = authData.user;

  if (!user) {
    return NextResponse.json(
      { error: "Sign in to create a Workspace." },
      { status: 401 },
    );
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("active")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    return safeBackendFailure();
  }

  if (!profile?.active) {
    return NextResponse.json(
      { error: "Your account is not active." },
      { status: 403 },
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request." },
      { status: 400 },
    );
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "Invalid request." },
      { status: 400 },
    );
  }

  const input = body as {
    name?: unknown;
    workspaceType?: unknown;
    registrationNumber?: unknown;
  };

  const name =
    typeof input.name === "string"
      ? input.name.trim()
      : "";

  const workspaceType =
    typeof input.workspaceType === "string"
      ? input.workspaceType
      : "";

  const registrationNumber =
    typeof input.registrationNumber === "string"
      ? input.registrationNumber.trim()
      : "";

  const allowedWorkspaceTypes = [
    "company",
    "department",
    "client",
    "project",
    "property",
    "fleet",
    "personal",
    "other",
  ];

  if (!name || name.length > 200) {
    return NextResponse.json(
      { error: "Enter a Workspace name between 1 and 200 characters." },
      { status: 400 },
    );
  }

  if (!allowedWorkspaceTypes.includes(workspaceType)) {
    return NextResponse.json(
      { error: "Select a valid Workspace type." },
      { status: 400 },
    );
  }

  const { data, error } = await supabase.rpc(
    "create_self_service_workspace",
    {
      target_name: name,
      target_workspace_type: workspaceType,
      target_registration_number:
        registrationNumber || null,
    },
  );

  if (error) {
    console.error("[api/workspaces] Workspace creation failed.");

    return NextResponse.json(
      { error: "We could not create the Workspace. Please try again." },
      { status: 400 },
    );
  }

  if (
    !data ||
    typeof data !== "object" ||
    !("organisation" in data)
  ) {
    return safeBackendFailure();
  }

  return NextResponse.json(
    {
      workspace: data.organisation,
    },
    { status: 201 },
  );
}