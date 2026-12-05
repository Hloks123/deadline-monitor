import { scheduledStatus, type ClientActivity } from "@/lib/clientActivities";
import { businessDateKey, shiftClientDate } from "@/lib/clientWorkspaceSelectors";
import type {
  GlobalOperationalItem,
  GlobalWorkspaceFailure,
  GlobalWorkspaceRosterEntry,
} from "@/lib/globalWorkspaceAggregation";

export type GlobalOperations = {
  complete: boolean;
  workspaces: GlobalWorkspaceRosterEntry[];
  items: GlobalOperationalItem[];
  failedWorkspaces: GlobalWorkspaceFailure[];
};

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isGlobalOperations(value: unknown): value is GlobalOperations {
  if (!object(value) || typeof value.complete !== "boolean" ||
      !Array.isArray(value.workspaces) || !Array.isArray(value.items) ||
      !Array.isArray(value.failedWorkspaces)) return false;
  const roster = new Map<string, string | null>();
  for (const workspace of value.workspaces) {
    if (!object(workspace) || typeof workspace.id !== "string" || !workspace.id ||
        !(typeof workspace.name === "string" || workspace.name === null) ||
        roster.has(workspace.id)) return false;
    roster.set(workspace.id, workspace.name);
  }
  const failed = new Set<string>();
  for (const failure of value.failedWorkspaces) {
    if (!object(failure) || typeof failure.workspaceId !== "string" ||
        !roster.has(failure.workspaceId) || failed.has(failure.workspaceId) ||
        failure.workspaceName !== roster.get(failure.workspaceId) ||
        failure.status !== "unavailable") return false;
    failed.add(failure.workspaceId);
  }
  if (value.complete !== (failed.size === 0)) return false;
  const identities = new Set<string>();
  for (const item of value.items) {
    if (!object(item) || typeof item.workspaceId !== "string" ||
        typeof item.workspaceName !== "string" ||
        item.workspaceName !== roster.get(item.workspaceId) || failed.has(item.workspaceId) ||
        typeof item.itemId !== "string" || !item.itemId ||
        (item.itemType !== "record" && item.itemType !== "task") ||
        typeof item.identity !== "string" ||
        item.identity !== `${item.workspaceId}:${item.itemType}:${item.itemId}` ||
        typeof item.title !== "string" || typeof item.status !== "string" ||
        !(typeof item.date === "string" || item.date === null) ||
        typeof item.href !== "string" || identities.has(item.identity) ||
        (item.itemType === "task" && typeof item.assignedToCurrentUser !== "boolean")) return false;
    const expectedHref = `/client/${item.itemType === "record" ? "records" : "tasks"}?workspace=${encodeURIComponent(item.workspaceId)}`;
    if (item.href !== expectedHref) return false;
    identities.add(item.identity);
  }
  return true;
}

export function isOutstandingTask(item: GlobalOperationalItem): boolean {
  return item.itemType === "task" && item.assignedToCurrentUser === true &&
    !["completed", "cancelled", "canceled", "rejected", "archived"].includes(item.status.trim().toLowerCase());
}

export function globalCalendarActivities(items: GlobalOperationalItem[], today: string, workspaceId = "all"): ClientActivity[] {
  return items.flatMap((item) => {
    if (workspaceId !== "all" && item.workspaceId !== workspaceId) return [];
    if (item.itemType === "task" &&
        (!item.assignedToCurrentUser || item.status.trim().toLowerCase() === "rejected")) return [];
    const date = businessDateKey(item.date);
    if (!date) return [];
    return [{
      id: item.identity,
      organisationId: item.workspaceId,
      organisationName: item.workspaceName,
      title: item.title,
      activityType: item.itemType === "record" ? "record_expiry" : "assigned_task",
      sourceEntityType: item.itemType,
      sourceEntityId: item.itemId,
      responsiblePerson: item.itemType === "task" ? "You" : undefined,
      date,
      status: scheduledStatus(item.status === "pending_acceptance" ? "awaiting_confirmation" : item.status, date, today, item.itemType === "record"),
      route: item.href,
    }];
  });
}

export function globalDashboardSummary(items: GlobalOperationalItem[], today: string) {
  const records = items.filter((item) => item.itemType === "record");
  const tasks = items.filter(isOutstandingTask);
  const activeRecords = records.filter((record) => {
    const status = record.status.trim().toLowerCase();
    return !["completed", "paused", "awaiting client", "awaiting confirmation"].includes(status);
  });
  const dateOf = (item: GlobalOperationalItem) => businessDateKey(item.date);
  const soon = shiftClientDate(today, 14);
  const overdueRecords = activeRecords.filter((item) => dateOf(item) && dateOf(item) < today);
  const expiringRecords = activeRecords.filter((item) => dateOf(item) >= today && dateOf(item) <= soon);
  return {
    records: records.length,
    overdue: overdueRecords.length,
    expiring: expiringRecords.length,
    overdueRecords,
    expiringRecords,
    tasks: tasks.length,
    outstandingTasks: tasks,
    upcoming: [...activeRecords, ...tasks]
      .filter((item) => dateOf(item) && dateOf(item) >= today)
      .sort((a, b) => dateOf(a).localeCompare(dateOf(b)) || a.title.localeCompare(b.title)),
  };
}
