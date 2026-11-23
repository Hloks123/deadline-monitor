import type { PlatformRole, WorkspaceRole } from "@/lib/auth/workspace";

type OrganisationMembership = {
  organisationId: string;
  role: WorkspaceRole;
};

export function canAccessMonitoredRecordOrganisation(
  organisationId: string,
  _platformRoles: PlatformRole[],
  memberships: OrganisationMembership[],
) {
  return memberships.some(
      (membership) =>
        membership.organisationId === organisationId &&
        membership.role === "assistant_consultant",
    );
}
