import { getWorkspaceRoleLabel } from "@/lib/workspaceRoles";
import {
  getWorkspaceTypeLabel,
  isWorkspaceType,
  type WorkspaceType,
  type WorkspaceTypeLabel,
} from "@/lib/workspaceTypes";

export type OperationalWorkspaceMembershipRow = {
  user_id: string;
  organisation_id: string;
  role: string;
  active: boolean;
};

export type OperationalOrganisationRow = {
  id: string;
  name: string;
  status: string;
  workspace_type: string;
};

export type OperationalWorkspace = {
  id: string;
  name: string;
  workspaceType: WorkspaceType;
  workspaceTypeLabel: WorkspaceTypeLabel;
  roleLabel: "Workspace Manager" | "Workspace Member";
  role: "assistant_consultant" | "client_administrator" | "client_user";
  statusLabel: "Active";
  canOpen: boolean;
};

export type OperationalWorkspaceSearchResult<T> = {
  workspaces: T[];
  emptyState: "no-authorised-workspaces" | "no-search-results" | null;
};

// Phase 3.5: Transitional operational roles during workspace migration
// - assistant_consultant: preserves existing canonical Monitored Records flow
// - client_administrator / client_user: existing client dashboard access
// Platform authority alone grants NO operational workspace access.
// Future role migration must align Manager/Member authorization, API checks, and RLS together.
const operationalRoles = new Set(["assistant_consultant", "client_administrator", "client_user"]);
const recognisedMembershipRoles = new Set([
  "assistant_consultant",
  "client_administrator",
  "client_user",
]);

export function buildOperationalWorkspaces(input: {
  userId: string | null;
  profileActive: boolean;
  memberships: OperationalWorkspaceMembershipRow[];
  organisations: OperationalOrganisationRow[];
  platformAuthority: boolean | null;
}): OperationalWorkspace[] {
  if (!input.userId || !input.profileActive) return [];

  const activeMemberships = input.memberships.filter(
    (membership) =>
      membership.user_id === input.userId &&
      membership.active &&
      recognisedMembershipRoles.has(membership.role),
  );
  const activeOrganisations = new Map(
    input.organisations
      .filter((organisation) => organisation.status === "active")
      .map((organisation) => [organisation.id, organisation]),
  );
  const accessibleMemberships = activeMemberships.filter((membership) =>
    activeOrganisations.has(membership.organisation_id),
  );
  const openable =
    input.platformAuthority === false &&
    accessibleMemberships.length === 1 &&
    operationalRoles.has(accessibleMemberships[0].role);
  const seenOrganisationIds = new Set<string>();
  const workspaces: OperationalWorkspace[] = [];

  for (const membership of accessibleMemberships) {
    if (
      !operationalRoles.has(membership.role) ||
      seenOrganisationIds.has(membership.organisation_id)
    ) {
      continue;
    }

    const organisation = activeOrganisations.get(membership.organisation_id);
    if (!organisation || !isWorkspaceType(organisation.workspace_type)) continue;

    const roleLabel = getWorkspaceRoleLabel(membership.role);
    const workspaceTypeLabel = getWorkspaceTypeLabel(organisation.workspace_type);
    if (roleLabel !== "Workspace Manager" && roleLabel !== "Workspace Member") {
      continue;
    }
    if (!workspaceTypeLabel) continue;

    seenOrganisationIds.add(membership.organisation_id);
    workspaces.push({
      id: organisation.id,
      name: organisation.name,
      workspaceType: organisation.workspace_type,
      workspaceTypeLabel,
      roleLabel,
      role: membership.role as "assistant_consultant" | "client_administrator" | "client_user",
      statusLabel: "Active",
      canOpen: openable,
    });
  }

  return workspaces.sort((left, right) => left.name.localeCompare(right.name));
}

export function searchOperationalWorkspaces<
  T extends Pick<OperationalWorkspace, "name" | "workspaceTypeLabel">,
>(
  workspaces: T[],
  searchTerm: string,
): OperationalWorkspaceSearchResult<T> {
  const normalisedTerm = searchTerm.trim().toLowerCase();
  const filteredWorkspaces = normalisedTerm
    ? workspaces.filter(
        (workspace) =>
          workspace.name.toLowerCase().includes(normalisedTerm) ||
          workspace.workspaceTypeLabel.toLowerCase().includes(normalisedTerm),
      )
    : workspaces;

  return {
    workspaces: filteredWorkspaces,
    emptyState:
      workspaces.length === 0
        ? "no-authorised-workspaces"
        : filteredWorkspaces.length === 0
          ? "no-search-results"
          : null,
  };
}
