export type WorkspaceMembershipRole =
  | "assistant_consultant"
  | "client_administrator"
  | "client_user";

export type TargetWorkspaceRole =
  | "Workspace Manager"
  | "Workspace Member"
  | "Assistant Consultant"
  | "Administrator";

export function getWorkspaceRoleLabel(role: string): TargetWorkspaceRole | string {
  switch (role) {
    case "main_consultant":
    case "administrator":
      return "Administrator";
    case "client_administrator":
      return "Workspace Manager";
    case "client_user":
      return "Workspace Member";
    case "assistant_consultant":
      return "Assistant Consultant";
    default:
      return role;
  }
}
