import type { AuthError, SupabaseClient, User } from "@supabase/supabase-js";

export type PlatformRole = "administrator" | "main_consultant";

export type WorkspaceRole =
  | "assistant_consultant"
  | "client_administrator"
  | "client_user";

export type WorkspaceAccess =
  | { status: "unauthenticated" }
  | { status: "profile_missing" }
  | { status: "profile_inactive" }
  | { status: "no_membership" }
  | { status: "unavailable" }
  | {
      status: "authorized";
      userId: string;
      displayName: string;
      platformRoles: PlatformRole[];
      memberships: Array<{
        organisationId: string;
        role: WorkspaceRole;
        isPrimary: boolean;
        jobTitle: string;
      }>;
      defaultWorkspace: "consultant" | "client";
    };

export type WorkspaceMembershipRow = {
  user_id: string;
  organisation_id: string;
  role: string;
  is_primary: boolean;
  job_title: string;
  active: boolean;
};

const consultantRoles = new Set<WorkspaceRole>(["assistant_consultant"]);
const clientRoles = new Set<WorkspaceRole>(["client_administrator", "client_user"]);

function isWorkspaceRole(role: string): role is WorkspaceRole {
  return (
    role === "assistant_consultant" ||
    role === "client_administrator" ||
    role === "client_user"
  );
}

export function selectVisibleActiveWorkspaceMemberships(
  rows: WorkspaceMembershipRow[],
  userId: string,
  visibleOrganisationIds: Set<string>,
): Array<{
  organisationId: string;
  role: WorkspaceRole;
  isPrimary: boolean;
  jobTitle: string;
}> {
  return rows.flatMap((row) => {
    if (
      row.user_id !== userId ||
      !row.active ||
      !isWorkspaceRole(row.role) ||
      !visibleOrganisationIds.has(row.organisation_id)
    ) {
      return [];
    }

    return [{
      organisationId: row.organisation_id,
      role: row.role,
      isPrimary: row.is_primary,
      jobTitle: row.job_title,
    }];
  });
}

export async function getWorkspaceAccess(
  supabase: SupabaseClient,
  authResult?: { user: User | null; error: AuthError | null },
): Promise<WorkspaceAccess> {
  let user: User | null;
  let userError: AuthError | null;

  if (authResult) {
    user = authResult.user;
    userError = authResult.error;
  } else {
    const result = await supabase.auth.getUser();
    user = result.data.user;
    userError = result.error;
  }

  if (userError?.name === "AuthSessionMissingError") {
    return { status: "unauthenticated" };
  }
  if (userError) return { status: "unavailable" };
  if (!user) return { status: "unauthenticated" };

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, display_name, active")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) return { status: "unavailable" };
  if (!profile) return { status: "profile_missing" };
  if (!profile.active) return { status: "profile_inactive" };

  const { data: rawPlatformRoles, error: platformRoleError } = await supabase.rpc(
    "get_current_platform_roles",
  );
  if (platformRoleError) return { status: "unavailable" };
  const platformRoles = Array.isArray(rawPlatformRoles)
    ? rawPlatformRoles.filter(
        (role): role is PlatformRole =>
          role === "administrator" || role === "main_consultant",
      )
    : [];

  const { data: rows, error: membershipsError } = await supabase
    .from("organisation_memberships")
    .select("user_id, organisation_id, role, is_primary, job_title, active")
    .eq("user_id", user.id)
    .eq("active", true);

  if (membershipsError) return { status: "unavailable" };

  const organisationIds = [...new Set((rows ?? []).map((row) => row.organisation_id))];
  const { data: visibleOrganisations, error: organisationsError } = organisationIds.length
    ? await supabase.from("organisations").select("id").in("id", organisationIds)
    : { data: [], error: null };
  if (organisationsError) return { status: "unavailable" };
  const visibleOrganisationIds = new Set(
    (visibleOrganisations ?? []).map((organisation) => organisation.id),
  );
console.log("[workspace-access]", {
  rawMembershipCount: rows?.length ?? 0,
  requestedOrganisationCount: organisationIds.length,
  visibleOrganisationCount: visibleOrganisations?.length ?? 0,
});
  const memberships = selectVisibleActiveWorkspaceMemberships(
    rows ?? [],
    user.id,
    visibleOrganisationIds,
  );

  const hasConsultantAccess = memberships.some(({ role }) =>
    consultantRoles.has(role),
  );
  const clientMemberships = memberships.filter(({ role }) =>
    clientRoles.has(role),
  );
  const hasClientAccess =
    !memberships.some(({ role }) => consultantRoles.has(role)) &&
    clientMemberships.length > 0;
  const hasAdministratorAccess = platformRoles.includes("administrator");
  const hasPlatformConsultantAccess =
    platformRoles.includes("main_consultant");

  if (
    !hasConsultantAccess &&
    !hasClientAccess &&
    !hasAdministratorAccess &&
    !hasPlatformConsultantAccess
  ) {
    return { status: "no_membership" };
  }

  return {
    status: "authorized",
    userId: user.id,
    displayName: profile.display_name,
    platformRoles,
    memberships,
    defaultWorkspace:
      hasConsultantAccess ||
      (!hasClientAccess && (hasAdministratorAccess || hasPlatformConsultantAccess))
        ? "consultant"
        : "client",
  };
}

export function canAccessWorkspace(
  access: WorkspaceAccess,
  workspace: "consultant" | "client",
): boolean {
  if (access.status !== "authorized") return false;
  if (workspace === "consultant") {
    return access.memberships.some(({ role }) => consultantRoles.has(role));
  }
  if (
    access.memberships.some(({ role }) => consultantRoles.has(role))
  ) {
    return false;
  }
  const roles = clientRoles;
  return access.memberships.some(({ role }) => roles.has(role));
}

export function canAccessConsultantRoute(
  access: WorkspaceAccess,
  pathname: string,
): boolean {
  if (access.status !== "authorized") return false;

  const isMainConsultant = access.platformRoles.includes("main_consultant");
  const hasAssistantMembership = access.memberships.some(
    ({ role }) => role === "assistant_consultant",
  );
  if (!isMainConsultant && !hasAssistantMembership) {
    if (access.platformRoles.includes("administrator")) {
      return (
        pathname === "/dashboard" ||
        pathname === "/settings" ||
        pathname === "/account"
      );
    }
    return false;
  }
  if (isMainConsultant && !hasAssistantMembership) {
    return pathname === "/settings" || pathname === "/account";
  }
  if (!isMainConsultant && access.platformRoles.includes("administrator")) {
    return (
      pathname === "/dashboard" ||
      pathname === "/settings" ||
      pathname === "/account"
    );
  }

  if (pathname === "/settings") {
    return isMainConsultant || access.platformRoles.includes("administrator");
  }
  if (pathname === "/clients/new") {
    return isMainConsultant;
  }

  if (!isMainConsultant && (
    pathname === "/monitored-records/new" ||
    /^\/monitored-records\/[^/]+\/edit$/.test(pathname) ||
    pathname === "/recurring-tasks" ||
    pathname.startsWith("/recurring-tasks/")
  )) {
    return false;
  }

  return canAccessWorkspace(access, "consultant");
}

export function getWorkspacePath(
  access: Extract<WorkspaceAccess, { status: "authorized" }>,
): string {
  if (access.defaultWorkspace === "client") {
  const clientWorkspaceIds = new Set(
    access.memberships
      .filter(
        ({ role }) =>
          role === "client_administrator" || role === "client_user",
      )
      .map(({ organisationId }) => organisationId),
  );

  return clientWorkspaceIds.size > 1
    ? "/workspaces"
    : "/client/dashboard";
}
  if (
    access.platformRoles.includes("main_consultant") &&
    !access.memberships.some(({ role }) => role === "assistant_consultant")
  ) {
    return "/settings";
  }
  return "/dashboard";
}
