import type { SupabaseClient } from "@supabase/supabase-js";

export type ActiveUserLimit = number | null;

export type WorkspaceUsage = {
  activeUsers: number;
  limit: ActiveUserLimit;
  unlimited: boolean;
  remaining: number | null;
  overLimit: boolean;
};

export type WorkspaceUsageDiagnostic = {
  source: string;
  code: string;
};

type WorkspaceUsageDiagnosticHandler = (diagnostic: WorkspaceUsageDiagnostic) => void;

export type OperationalMembershipInput = {
  role: string;
  active: boolean;
  profileActive: boolean;
  userId: string;
};

export function isValidActiveUserLimit(value: unknown): value is ActiveUserLimit {
  return value === null ||
    (typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value > 0);
}

export function formatActiveUserLimit(limit: ActiveUserLimit): string {
  return limit === null ? "Unlimited" : String(limit);
}

export function canWorkspaceAcceptFirstManager(
  limit: ActiveUserLimit,
): boolean {
  return limit === null || (isValidActiveUserLimit(limit) && limit >= 1);
}

export function countActiveOperationalUsers(
  memberships: OperationalMembershipInput[],
): number {
  const countedUserIds = new Set<string>();
  for (const membership of memberships) {
    if (
      membership.active &&
      membership.profileActive &&
      (
        membership.role === "assistant_consultant" ||
        membership.role === "client_administrator" ||
        membership.role === "client_user"
      )
    ) {
      countedUserIds.add(membership.userId);
    }
  }
  return countedUserIds.size;
}

export function calculateWorkspaceUsage(
  activeUsers: number,
  limit: ActiveUserLimit,
): WorkspaceUsage {
  const unlimited = limit === null;
  const remaining = unlimited
    ? null
    : Math.max(limit - activeUsers, 0);
  return {
    activeUsers,
    limit,
    unlimited,
    remaining,
    overLimit: !unlimited && activeUsers > limit,
  };
}

export function formatWorkspaceUsage(usage: WorkspaceUsage | null | undefined): string {
  if (!usage) return "Usage unavailable";
  if (usage.unlimited) {
    return `${usage.activeUsers} users · Unlimited`;
  }
  if (usage.overLimit) {
    const excess = usage.activeUsers - (usage.limit ?? usage.activeUsers);
    return `${usage.activeUsers} of ${usage.limit} used · Over limit by ${excess}`;
  }
  return `${usage.activeUsers} of ${usage.limit} used`;
}

export function validateWorkspaceLimitReduction(
  currentUsage: WorkspaceUsage,
  proposedLimit: ActiveUserLimit,
): { ok: true } | { ok: false; error: string } {
  if (
    proposedLimit !== null &&
    (!isValidActiveUserLimit(proposedLimit) ||
      proposedLimit < currentUsage.activeUsers)
  ) {
    if (proposedLimit !== null && proposedLimit <= 0) {
      return {
        ok: false,
        error: "Workspace active-user limit must be positive or Unlimited.",
      };
    }
    return {
      ok: false,
      error: `Workspace limit cannot be lower than the current ${currentUsage.activeUsers} active users. Remove or deactivate users before reducing the limit.`,
    };
  }
  return { ok: true };
}

function isMissingWorkspaceUsageFunction(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  return error.code === "42883" || error.code === "PGRST202";
}

async function getWorkspaceUsageFromMemberships(
  supabase: SupabaseClient,
  organisationId: string,
  onDiagnostic?: WorkspaceUsageDiagnosticHandler,
): Promise<WorkspaceUsage | null> {
  const organisationResult = await supabase
    .from("organisations")
    .select("active_user_limit")
    .eq("id", organisationId)
    .maybeSingle();
  if (organisationResult.error || !organisationResult.data) {
    reportWorkspaceUsageDiagnostic(
      onDiagnostic,
      "organisations",
      organisationResult.error ?? "missing data",
    );
    return null;
  }
  const limit = organisationResult.data.active_user_limit;
  if (!isValidActiveUserLimit(limit)) {
    reportWorkspaceUsageDiagnostic(onDiagnostic, "organisations", "invalid limit");
    return null;
  }

  const membershipsResult = await supabase
    .from("organisation_memberships")
    .select("user_id,role,active")
    .eq("organisation_id", organisationId)
    .in("role", ["assistant_consultant", "client_administrator", "client_user"]);
  if (membershipsResult.error) {
    reportWorkspaceUsageDiagnostic(onDiagnostic, "organisation memberships", membershipsResult.error);
    return null;
  }
  const memberships = membershipsResult.data ?? [];
  const userIds = [...new Set(memberships.map(({ user_id }) => user_id))];
  const profilesResult = userIds.length
    ? await supabase.from("profiles").select("id,active").in("id", userIds)
    : { data: [], error: null };
  if (profilesResult.error) {
    reportWorkspaceUsageDiagnostic(onDiagnostic, "profiles", profilesResult.error);
    return null;
  }
  const activeProfileIds = new Set(
    (profilesResult.data ?? []).filter(({ active }) => active).map(({ id }) => id),
  );
  const activeUsers = countActiveOperationalUsers(memberships.map((membership) => ({
    userId: membership.user_id,
    role: membership.role,
    active: membership.active,
    profileActive: activeProfileIds.has(membership.user_id),
  })));
  return calculateWorkspaceUsage(activeUsers, limit);
}

export async function getWorkspaceUsage(
  supabase: SupabaseClient,
  organisationId: string,
  onDiagnostic?: WorkspaceUsageDiagnosticHandler,
): Promise<WorkspaceUsage | null> {
  const { data, error } = await supabase.rpc("get_workspace_usage", {
    target_organisation_id: organisationId,
  });
  if (error) {
    if (isMissingWorkspaceUsageFunction(error)) {
      return getWorkspaceUsageFromMemberships(supabase, organisationId, onDiagnostic);
    }
    reportWorkspaceUsageDiagnostic(onDiagnostic, "get_workspace_usage", error);
    return null;
  }
  if (!data || typeof data !== "object") {
    reportWorkspaceUsageDiagnostic(onDiagnostic, "get_workspace_usage", "invalid response");
    return null;
  }

  const value = data as Record<string, unknown>;
  if (
    typeof value.activeUsers !== "number" ||
    !Number.isSafeInteger(value.activeUsers) ||
    value.activeUsers < 0 ||
    !(value.limit === null ||
      (typeof value.limit === "number" &&
        Number.isSafeInteger(value.limit) &&
        value.limit > 0)) ||
    typeof value.unlimited !== "boolean" ||
    !(value.remaining === null || typeof value.remaining === "number") ||
    typeof value.overLimit !== "boolean"
  ) {
    reportWorkspaceUsageDiagnostic(onDiagnostic, "get_workspace_usage", "invalid response");
    return null;
  }

  return {
    activeUsers: value.activeUsers,
    limit: value.limit,
    unlimited: value.unlimited,
    remaining: value.remaining as number | null,
    overLimit: value.overLimit,
  };
}

function reportWorkspaceUsageDiagnostic(
  onDiagnostic: WorkspaceUsageDiagnosticHandler | undefined,
  source: string,
  error: unknown,
) {
  const code = typeof error === "object" && error !== null && "code" in error &&
    typeof error.code === "string" && /^[A-Z0-9]{5}$/.test(error.code)
    ? error.code
    : "invalid_response";
  onDiagnostic?.({ source, code });
}
