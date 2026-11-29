import type {
  PlatformRole,
  WorkspaceRole,
} from "@/lib/auth/workspace";

type OrganisationMembership = {
  organisationId: string;
  role: WorkspaceRole;
};

const monitoredRecordRoles =
  new Set<WorkspaceRole>([
    "assistant_consultant",
    "client_administrator",
    "client_user",
  ]);

export function canAccessMonitoredRecordOrganisation(
  organisationId: string,
  _platformRoles: PlatformRole[],
  memberships: OrganisationMembership[],
) {
  if (!organisationId) {
    return false;
  }

  return memberships.some(
    (membership) =>
      membership.organisationId ===
        organisationId &&
      monitoredRecordRoles.has(
        membership.role,
      ),
  );
}