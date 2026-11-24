import { getWorkspaceRoleLabel } from "@/lib/workspaceRoles";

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
};

export type OperationalWorkspace = {
  id: string;
  name: string;
  roleLabel: "Workspace Manager" | "Workspace Member";
  statusLabel: "Active";
  canOpen: boolean;
};

const operationalRoles = new Set(["client_administrator", "client_user"]);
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
    if (!organisation) continue;

    const roleLabel = getWorkspaceRoleLabel(membership.role);
    if (roleLabel !== "Workspace Manager" && roleLabel !== "Workspace Member") {
      continue;
    }

    seenOrganisationIds.add(membership.organisation_id);
    workspaces.push({
      id: organisation.id,
      name: organisation.name,
      roleLabel,
      statusLabel: "Active",
      canOpen: openable,
    });
  }

  return workspaces.sort((left, right) => left.name.localeCompare(right.name));
}
