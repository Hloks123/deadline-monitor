export type GlobalTaskNotification = {
  id: string;
  organisation_id: string;
  workspace_name: string;
  task_id: string;
  kind: string;
  title: string;
  message: string;
  created_at: string;
  read_at: string | null;
  reminder_action: string;
  reminder_action_at: string | null;
  reminder_opened_at: string | null;
  reminder_snooze_minutes: number | null;
  delivery_status: string | null;
  delivery_attempts: number | null;
  task_title: string | null;
  task_due_date: string | null;
  task_status: string | null;
  task_priority?: string | null;
  archived_at?: string | null;
};

export type GlobalPersonalReminder = {
  id: string;
  organisation_id: string;
  workspace_name: string;
  task_id: string;
  title: string;
  description: string;
  next_reminder_at: string;
  timezone: string;
  repeat_rule: string;
  status: string;
  task_title: string | null;
};

export type GlobalTaskNotificationResponse = {
  userId: string;
  notifications: GlobalTaskNotification[];
  workspaces?: Array<{ id: string; name: string }>;
  personalReminders?: GlobalPersonalReminder[];
  complete: boolean;
  failedWorkspaces: Array<{ workspaceId: string; workspaceName: string | null }>;
};

export function isGlobalTaskNotification(value: unknown): value is GlobalTaskNotification {
  return isRecord(value) &&
    isString(value.id) &&
    isString(value.organisation_id) &&
    isString(value.workspace_name) &&
    isString(value.task_id) &&
    isString(value.kind) &&
    isString(value.title) &&
    isString(value.message) &&
    isString(value.created_at) &&
    isNullableString(value.read_at) &&
    isString(value.reminder_action) &&
    isNullableString(value.reminder_action_at) &&
    isNullableString(value.reminder_opened_at) &&
    (typeof value.reminder_snooze_minutes === "number" || value.reminder_snooze_minutes === null) &&
    isNullableString(value.delivery_status) &&
    (typeof value.delivery_attempts === "number" || value.delivery_attempts === null) &&
    isNullableString(value.task_title) &&
    isNullableString(value.task_due_date) &&
    isNullableString(value.task_status) &&
    (value.task_priority === undefined || isNullableString(value.task_priority)) &&
    (value.archived_at === undefined || isNullableString(value.archived_at));
}

export function isGlobalTaskNotificationUnread(notification: GlobalTaskNotification): boolean {
  return notification.read_at === null && !notification.archived_at;
}

export function isGlobalTaskNotificationResponse(value: unknown): value is GlobalTaskNotificationResponse {
  return isRecord(value) &&
    isString(value.userId) && value.userId.length > 0 &&
    typeof value.complete === "boolean" &&
    Array.isArray(value.notifications) &&
    value.notifications.every(isGlobalTaskNotification) &&
    (value.workspaces === undefined || (
      Array.isArray(value.workspaces) &&
      value.workspaces.every((workspace) =>
        isRecord(workspace) && isString(workspace.id) && isString(workspace.name),
      )
    )) &&
    (value.personalReminders === undefined || (
      Array.isArray(value.personalReminders) &&
      value.personalReminders.every((reminder) =>
        isRecord(reminder) &&
        isString(reminder.id) &&
        isString(reminder.organisation_id) &&
        isString(reminder.workspace_name) &&
        isString(reminder.task_id) &&
        isString(reminder.title) &&
        isString(reminder.description) &&
        isString(reminder.next_reminder_at) &&
        isString(reminder.timezone) &&
        isString(reminder.repeat_rule) &&
        isString(reminder.status) &&
        isNullableString(reminder.task_title),
      )
    )) &&
    Array.isArray(value.failedWorkspaces) &&
    value.failedWorkspaces.every((failure) =>
      isRecord(failure) &&
      isString(failure.workspaceId) &&
      isNullableString(failure.workspaceName),
    );
}

export function getReminderCategory(
  notification: GlobalTaskNotification,
  today = new Date().toISOString().slice(0, 10),
): "overdue" | "upcoming" | "opened" | "snoozed" | "stopped" | "history" {
  if (notification.reminder_action === "stopped") return "stopped";
  if (notification.reminder_action === "snoozed") return "snoozed";
  if (notification.read_at) return "opened";
  if (notification.task_status === "completed" || notification.task_status === "cancelled") {
    return "history";
  }
  if (notification.task_due_date && notification.task_due_date < today &&
      notification.task_status !== "completed" && notification.task_status !== "cancelled") {
    return "overdue";
  }
  if (notification.kind === "task_reminder") return "upcoming";
  return "history";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNullableString(value: unknown): value is string | null {
  return typeof value === "string" || value === null;
}
