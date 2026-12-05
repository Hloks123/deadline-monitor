import type { WorkspaceAccess } from "@/lib/auth/workspace";

export function getClientWorkspaceMemberships(
  access: WorkspaceAccess,
  options: { allowAdministrator?: boolean } = {},
) {
  if (access.status !== "authorized") return [];
  if (
    access.memberships.some(({ role }) => role === "assistant_consultant") ||
    access.platformRoles.includes("main_consultant")
  ) {
    return [];
  }
  if (
    access.platformRoles.includes("administrator") &&
    !options.allowAdministrator
  ) {
    return [];
  }

  return access.memberships.filter(
    ({ role }) =>
      role === "client_administrator" ||
      role === "client_user",
  );
}
