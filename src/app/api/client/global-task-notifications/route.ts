import { NextResponse } from "next/server";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { getClientWorkspaceMemberships } from "@/lib/clientWorkspaceAuthorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const taskCapabilitiesEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED === "true";
const taskLifecycleEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true";
const personalRemindersEnabled =
  process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED === "true";

type WorkspaceInfo = { id: string; name: string };
type NotificationRow = Record<string, unknown>;

export async function GET() {
  if (!taskCapabilitiesEnabled) {
    return NextResponse.json(
      { error: "Task notifications are not enabled for this environment." },
      { status: 503 },
    );
  }

  const supabase = await createClient();
  const access = await getWorkspaceAccess(supabase);
  if (access.status !== "authorized") {
    return NextResponse.json(
      { error: "Sign in with an active Workspace account to continue." },
      { status: access.status === "unauthenticated" ? 401 : access.status === "unavailable" ? 503 : 403 },
    );
  }
  const memberships = getClientWorkspaceMemberships(access);
  if (memberships.length === 0) {
    return NextResponse.json(
      { error: "You are not authorised to access Workspace reminders." },
      { status: 403 },
    );
  }

  const workspaceIds = [...new Set(memberships.map(({ organisationId }) => organisationId))];
  const { data: organisations, error: organisationsError } = await supabase
    .from("organisations")
    .select("id, name, status")
    .in("id", workspaceIds);
  if (organisationsError) {
    return NextResponse.json(
      { error: "Workspace reminders could not be loaded." },
      { status: 500 },
    );
  }

  const workspaceById = new Map<string, WorkspaceInfo>();
  for (const organisation of organisations ?? []) {
    if (organisation.status === "active" && typeof organisation.name === "string") {
      workspaceById.set(organisation.id, { id: organisation.id, name: organisation.name });
    }
  }
  const workspaces = workspaceIds.flatMap((id) => {
    const workspace = workspaceById.get(id);
    return workspace ? [workspace] : [];
  });
  const failedWorkspaces = workspaceIds
    .filter((id) => !workspaceById.has(id))
    .map((workspaceId) => ({ workspaceId, workspaceName: null }));

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Workspace reminders are temporarily unavailable." },
      { status: 503 },
    );
  }

  const results = await Promise.all(workspaces.map(async (workspace) => {
    const { data, error } = await admin
      .from("organisation_task_notifications")
      .select("*")
      .eq("organisation_id", workspace.id)
      .eq("recipient_id", access.userId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      return { workspace, notifications: null };
    }
    return { workspace, notifications: (data ?? []).filter(isRecord) };
  }));
  const loadedResults = results.filter(
    (result): result is { workspace: WorkspaceInfo; notifications: NotificationRow[] } =>
      result.notifications !== null,
  );
  const failed = results
    .filter((result) => result.notifications === null)
    .map(({ workspace }) => ({
      workspaceId: workspace.id,
      workspaceName: workspace.name,
    }));

  const notificationRows = loadedResults.flatMap(({ workspace, notifications }) =>
    notifications.map((notification) => ({ workspace, notification })),
  );
  const taskIdsByWorkspace = new Map<string, string[]>();
  for (const { workspace, notification } of notificationRows) {
    const taskId = readString(notification, "task_id");
    if (!taskId) continue;
    const taskIds = taskIdsByWorkspace.get(workspace.id) ?? [];
    taskIds.push(taskId);
    taskIdsByWorkspace.set(workspace.id, taskIds);
  }

  const personalReminderResults = personalRemindersEnabled
    ? await Promise.all(workspaces.map(async (workspace) => {
        const { data, error } = await admin
          .from("organisation_personal_task_reminders")
          .select("id, task_id, title, description, next_reminder_at, timezone, repeat_rule, status")
          .eq("organisation_id", workspace.id)
          .eq("user_id", access.userId)
          .neq("status", "deleted")
          .order("next_reminder_at", { ascending: true })
          .limit(100);
        return { workspace, reminders: error ? null : (data ?? []).filter(isRecord) };
      }))
    : [];
  const personalReminders = personalReminderResults.flatMap(({ workspace, reminders }) =>
    (reminders ?? []).map((reminder) => ({
      id: readString(reminder, "id") ?? "",
      organisation_id: workspace.id,
      workspace_name: workspace.name,
      task_id: readString(reminder, "task_id") ?? "",
      title: readString(reminder, "title") ?? "",
      description: readString(reminder, "description") ?? "",
      next_reminder_at: readString(reminder, "next_reminder_at") ?? "",
      timezone: readString(reminder, "timezone") ?? "Africa/Johannesburg",
      repeat_rule: readString(reminder, "repeat_rule") ?? "once",
      status: readString(reminder, "status") ?? "active",
      task_title: null as string | null,
    })),
  );
  const failedPersonalReminderWorkspaces = personalReminderResults
    .filter(({ reminders }) => reminders === null)
    .map(({ workspace }) => ({
      workspaceId: workspace.id,
      workspaceName: workspace.name,
    }));
  for (const reminder of personalReminders) {
    const taskIds = taskIdsByWorkspace.get(reminder.organisation_id) ?? [];
    taskIds.push(reminder.task_id);
    taskIdsByWorkspace.set(reminder.organisation_id, taskIds);
  }

  const taskRowsByWorkspace = new Map<string, Map<string, NotificationRow>>();
  const taskFailures: Array<{ workspaceId: string; workspaceName: string }> = [];
  const taskResults = await Promise.all([...taskIdsByWorkspace].map(async ([workspaceId, taskIds]) => {
    const { data, error } = await admin
      .from("organisation_tasks")
      .select("id, title, due_date, status, priority")
      .eq("organisation_id", workspaceId)
      .in("id", [...new Set(taskIds)]);
    if (error) return { workspaceId, tasks: null };
    const tasks = new Map<string, NotificationRow>();
    for (const task of (data ?? []).filter(isRecord)) {
      const id = readString(task, "id");
      if (id) tasks.set(id, task);
    }
    return { workspaceId, tasks };
  }));
  for (const result of taskResults) {
    if (result.tasks) {
      taskRowsByWorkspace.set(result.workspaceId, result.tasks);
    } else {
      const workspace = workspaceById.get(result.workspaceId);
      if (workspace) taskFailures.push({
        workspaceId: workspace.id,
        workspaceName: workspace.name,
      });
    }
  }

  const notifications = notificationRows.map(({ workspace, notification }) => {
    const taskId = readString(notification, "task_id") ?? "";
    const task = taskRowsByWorkspace.get(workspace.id)?.get(taskId);
    const eventKey = readString(notification, "event_key");
    return {
      id: readString(notification, "id") ?? "",
      organisation_id: workspace.id,
      workspace_name: workspace.name,
      task_id: taskId,
      kind: readString(notification, "kind") ?? "",
      title: readString(notification, "title") ?? "",
      message: readString(notification, "message") ?? "",
      created_at: readString(notification, "created_at") ?? "",
      read_at: readString(notification, "read_at"),
      reminder_action: taskLifecycleEnabled
        ? readString(notification, "reminder_action") ?? "none"
        : "none",
      reminder_action_at: taskLifecycleEnabled
        ? readString(notification, "reminder_action_at")
        : null,
      reminder_opened_at: taskLifecycleEnabled
        ? readString(notification, "reminder_opened_at")
        : readString(notification, "read_at"),
      reminder_snooze_minutes: taskLifecycleEnabled
        ? readNumber(notification, "reminder_snooze_minutes")
        : null,
      delivery_status: null,
      delivery_attempts: null,
      task_title: readString(task ?? {}, "title"),
      task_due_date: readString(task ?? {}, "due_date"),
      task_status: readString(task ?? {}, "status"),
      task_priority: readString(task ?? {}, "priority"),
      archived_at: readString(notification, "archived_at"),
      ...(taskLifecycleEnabled ? { event_key: eventKey } : {}),
    };
  });
  for (const reminder of personalReminders) {
    reminder.task_title = readString(
      taskRowsByWorkspace.get(reminder.organisation_id)?.get(reminder.task_id) ?? {},
      "title",
    );
  }

  return NextResponse.json(
    {
      userId: access.userId,
      notifications,
      workspaces,
      personalReminders,
      complete: failedWorkspaces.length === 0 && failed.length === 0 && taskFailures.length === 0 && failedPersonalReminderWorkspaces.length === 0,
      failedWorkspaces: [...failedWorkspaces, ...failed, ...taskFailures, ...failedPersonalReminderWorkspaces],
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: Record<string, unknown>, key: string): string | null {
  return typeof value[key] === "string" ? value[key] as string : null;
}

function readNumber(value: Record<string, unknown>, key: string): number | null {
  return typeof value[key] === "number" ? value[key] as number : null;
}
