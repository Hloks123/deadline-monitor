export const checklistPackageStatuses = [
  "Not Started",
  "In Progress",
  "Completed",
  "Reopened",
] as const;

export type ChecklistPackageStatus = (typeof checklistPackageStatuses)[number];

export function isChecklistPackageStatus(value: unknown): value is ChecklistPackageStatus {
  return typeof value === "string" &&
    checklistPackageStatuses.includes(value as ChecklistPackageStatus);
}

export function isChecklistPackageTitle(value: unknown): value is string {
  return typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 200;
}

export function isChecklistStepTitle(value: unknown): value is string {
  return typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 500;
}

export function isChecklistPackageDescription(value: unknown): value is string {
  return typeof value === "string" && value.length <= 2000;
}

export function isChecklistResponsibleMemberList(value: unknown): value is string[] {
  return Array.isArray(value) &&
    value.every(isChecklistUuid) &&
    new Set(value).size === value.length;
}

export function isChecklistPackageDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isChecklistUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function checklistPackagesEnabled() {
  return process.env.PHASE5_TASK_CHECKLIST_PACKAGES_ENABLED === "true";
}
