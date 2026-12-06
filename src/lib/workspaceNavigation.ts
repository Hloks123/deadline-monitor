export type WorkspaceNavigationItem = {
  label:
    | "Overview"
    | "Monitored Records"
    | "Work / Tasks"
    | "Documents"
    | "Reports"
    | "Audit History";
  href: string | null;
  icon?: string;
};

export type WorkspaceNavigationRole =
  | "manager"
  | "member"
  | "consultant"
  | "admin";

const WORKSPACE_NAVIGATION_LABELS = [
  "Overview",
  "Monitored Records",
  "Work / Tasks",
  "Documents",
  "Reports",
  "Audit History",
] as const;

export function withWorkspaceQuery(
  path: string,
  workspaceId?: string,
): string {
  const id = workspaceId?.trim();
  if (!id) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}workspace=${encodeURIComponent(id)}`;
}

function getClientWorkspaceItems(
  workspaceId?: string,
): WorkspaceNavigationItem[] {
  const workspaceQuery = workspaceId
    ? `?workspace=${encodeURIComponent(workspaceId)}`
    : "";

  return [
    {
      label: "Overview",
      href: `/client/dashboard${workspaceQuery}`,
      icon: "▦",
    },
    {
      label: "Monitored Records",
      href: `/client/records${workspaceQuery}`,
      icon: "▤",
    },
    {
      label: "Work / Tasks",
      href: `/client/work${workspaceQuery}`,
      icon: "☷",
    },
    {
      label: "Documents",
      href: workspaceId ? `/client/documents${workspaceQuery}` : null,
      icon: "📄",
    },
    { label: "Reports", href: `/client/reports${workspaceQuery}`, icon: "▥" },
    { label: "Audit History", href: `/client/audit-history${workspaceQuery}`, icon: "📋" },
  ];
}

function getConsultantWorkspaceItems(): WorkspaceNavigationItem[] {
  return [
    { label: "Overview", href: "/dashboard", icon: "▦" },
    { label: "Monitored Records", href: "/monitored-records", icon: "▤" },
    { label: "Work / Tasks", href: "/work", icon: "☷" },
    { label: "Documents", href: null, icon: "📄" },
    { label: "Reports", href: "/reports", icon: "▥" },
    { label: "Audit History", href: "/audit-history", icon: "📋" },
  ];
}

export function getWorkspaceNavigationItems(
  role: WorkspaceNavigationRole,
  workspaceId?: string,
): WorkspaceNavigationItem[] {
  if (role === "manager" || role === "member") {
    return getClientWorkspaceItems(workspaceId);
  }

  if (role === "consultant" || role === "admin") {
    return getConsultantWorkspaceItems();
  }

  return [];
}

export function getWorkspaceNavigationLabels(): readonly string[] {
  return WORKSPACE_NAVIGATION_LABELS;
}

export function isWorkspaceNavigationItemActive(
  pathname: string,
  href: string | null,
): boolean {
  if (!href) return false;

  const hrefPathname = href.split("?")[0];

  return (
    pathname === hrefPathname ||
    pathname.startsWith(`${hrefPathname}/`)
  );
}

export function isWorkspaceNavigationLabel(
  value: unknown,
): value is WorkspaceNavigationItem["label"] {
  return WORKSPACE_NAVIGATION_LABELS.includes(value as never);
}