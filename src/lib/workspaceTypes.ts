export const WORKSPACE_TYPE_LABELS = {
  company: "Company",
  department: "Department",
  client: "Client",
  project: "Project",
  property: "Property",
  fleet: "Fleet",
  personal: "Personal",
  other: "Other",
} as const;

export type WorkspaceType = keyof typeof WORKSPACE_TYPE_LABELS;
export type WorkspaceTypeLabel = (typeof WORKSPACE_TYPE_LABELS)[WorkspaceType];

export function isWorkspaceType(value: unknown): value is WorkspaceType {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(WORKSPACE_TYPE_LABELS, value)
  );
}

export function getWorkspaceTypeLabel(
  value: string,
): WorkspaceTypeLabel | null {
  return isWorkspaceType(value) ? WORKSPACE_TYPE_LABELS[value] : null;
}

export function isCompanyWorkspaceType(value: unknown): boolean {
  return value === "company";
}
