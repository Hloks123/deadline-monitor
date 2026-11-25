export type GlobalNavigationAccess = {
  platformRoles: string[];
  memberships: Array<{ role: string }>;
};

export type GlobalNavigationItem = {
  label: "Dashboard" | "Workspaces" | "Calendar" | "Reminders" | "Settings" | "Account";
  href: string | null;
  icon: string;
};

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
  const client = roles.length === 0 && memberships.length === 1 &&
    (memberships[0].role === "client_administrator" || memberships[0].role === "client_user");
  const consultantOperations = assistant && (mainConsultant || !administrator);
  const administratorDashboard = administrator && !mainConsultant;

  return [
    { label: "Dashboard", href: client ? "/client/dashboard" : consultantOperations || administratorDashboard ? "/dashboard" : null, icon: "▦" },
    { label: "Workspaces", href: "/workspaces", icon: "▤" },
    { label: "Calendar", href: client ? "/client/calendar" : consultantOperations ? "/calendar" : null, icon: "▦" },
    { label: "Reminders", href: consultantOperations ? "/reminders" : null, icon: "♧" },
    { label: "Settings", href: mainConsultant || administrator ? "/settings" : null, icon: "⚙" },
    { label: "Account", href: client ? "/client/account" : mainConsultant || administrator || assistant ? "/account" : null, icon: "◉" },
  ];
}

export function isGlobalNavigationItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
