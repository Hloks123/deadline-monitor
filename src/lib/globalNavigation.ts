import type { GlobalOperations } from "@/lib/globalOperationsSelectors";

export type GlobalNavigationAccess = {
  platformRoles: string[];
  memberships: Array<{ role: string; organisationId?: string }>;
};

export type GlobalNavigationItem = {
  label: "Dashboard" | "Workspaces" | "Team Performance" | "Accounts" | "Notifications" | "Calendar" | "Reminders" | "Settings" | "Account";
  href: string | null;
  icon: string;
};

export function getSingleWorkspaceId(access: GlobalNavigationAccess, roster: GlobalOperations): string | null {
  if (!roster.complete || roster.workspaces.length !== 1 ||
      access.platformRoles.includes("main_consultant") ||
      access.memberships.some(({ role }) => role === "assistant_consultant")) return null;
  const workspace = roster.workspaces[0];
  if (!workspace.name) return null;
  return access.memberships.some(({ organisationId, role }) =>
    organisationId === workspace.id && (role === "client_administrator" || role === "client_user"),
  ) ? workspace.id : null;
}

export function parseGlobalNavigationAccess(value: unknown): GlobalNavigationAccess | null {
  if (!value || typeof value !== "object" || !("status" in value) ||
      value.status !== "authorized" || !("platformRoles" in value) ||
      !Array.isArray(value.platformRoles) ||
      !value.platformRoles.every((role: unknown) => typeof role === "string") ||
      !("memberships" in value) || !Array.isArray(value.memberships) ||
      !value.memberships.every((membership: unknown) =>
        Boolean(membership && typeof membership === "object" &&
          "role" in membership && typeof membership.role === "string"),
      )) {
    return null;
  }
  return {
    platformRoles: value.platformRoles,
    memberships: value.memberships,
  };
}

export function getGlobalNavigationItems(access: GlobalNavigationAccess | null): GlobalNavigationItem[] {
  const roles = access?.platformRoles ?? [];
  const memberships = access?.memberships ?? [];
  const mainConsultant = roles.includes("main_consultant");
  const administrator = roles.includes("administrator");
  const assistant = memberships.some(({ role }) => role === "assistant_consultant");
  const client = !mainConsultant && !assistant &&
    memberships.some(({ role }) => role === "client_administrator" || role === "client_user");
  const consultantOperations = assistant && (mainConsultant || !administrator);
  const administratorDashboard = administrator && !mainConsultant;
  const taskCapabilitiesEnabled =
    process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true" &&
    process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED === "true";

  const items: GlobalNavigationItem[] = [
    { label: "Dashboard", href: client ? "/client/global-dashboard" : consultantOperations || administratorDashboard ? "/dashboard" : null, icon: "▦" },
    { label: "Workspaces", href: "/workspaces", icon: "▤" },
    ...(client ? [{ label: "Team Performance" as const, href: "/team-performance", icon: "◎" }] : []),
    ...(client ? [{ label: "Accounts" as const, href: "/global-accounts", icon: "♙" }] : []),
    ...(client ? [{ label: "Notifications" as const, href: taskCapabilitiesEnabled ? "/global-notifications" : null, icon: "♧" }] : []),
    { label: "Calendar", href: client ? "/client/global-calendar" : consultantOperations ? "/calendar" : null, icon: "▦" },
    ...(!client ? [{ label: "Reminders" as const, href: consultantOperations ? "/reminders" : null, icon: "♧" }] : []),
    { label: "Settings", href: client ? "/global-settings" : mainConsultant || administrator ? "/settings" : assistant ? "/global-settings" : null, icon: "⚙" },
    ...(!client ? [{ label: "Account" as const, href: administrator || mainConsultant || assistant ? "/account" : null, icon: "◉" }] : []),
  ];
  return items;
}

export function isGlobalNavigationItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
