import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  isUuid,
} from "@/lib/clientWorkApi";
import { requireSameOrigin } from "@/lib/admin/authorization";

export const dynamic = "force-dynamic";

const taskCapabilitiesEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";
const taskLifecycleEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true";
const globalNotificationsEnabled =
  process.env.NEXT_PUBLIC_PHASE5_GLOBAL_NOTIFICATIONS_ENABLED === "true";
function unavailable() {
  return NextResponse.json(
    { error: "Task notifications are not enabled for this environment." },
    { status: 503 },
  );
}

export async function GET(request: Request) {
  if (!taskCapabilitiesEnabled) return unavailable();
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;
  const query = admin
    .from("organisation_task_notifications")
    .select("*")
    .eq("organisation_id", membership.organisationId)
    .eq("recipient_id", access.userId)
    .order("created_at", { ascending: false })
    .limit(100);
  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: "Task notifications could not be loaded." },
      { status: 500 },
    );
  }
  const notificationRows = (data ?? []).filter(isRecord);
  const eventKeys = taskLifecycleEnabled
    ? notificationRows
      .filter((notification) =>
        notification.kind === "task_reminder" &&
        typeof notification.event_key === "string")
      .map((notification) => readString(notification, "event_key"))
      .filter((eventKey): eventKey is string => eventKey !== null)
    : [];
  const deliveryByEvent = new Map<string, { status: string; attempts: number }>();
  if (eventKeys.length) {
    const { data: deliveries, error: deliveryError } = await admin
      .from("organisation_task_reminder_deliveries")
      .select("*")
      .eq("organisation_id", membership.organisationId)
      .eq("recipient_id", access.userId)
      .in("event_key", eventKeys);
    if (deliveryError) {
      return NextResponse.json(
        { error: "Reminder delivery history could not be loaded." },
        { status: 500 },
      );
    }
    for (const delivery of (deliveries ?? []).filter(isRecord)) {
      const eventKey = readString(delivery, "event_key");
      const status = readString(delivery, "status");
      const attempts = readNumber(delivery, "attempts");
      if (eventKey && status && attempts !== null) {
        deliveryByEvent.set(eventKey, { status, attempts });
      }
    }
  }
  return NextResponse.json(
    {
      notifications: notificationRows.map((notification) => ({
        ...notification,
        event_key: readString(notification, "event_key"),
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
        delivery_status: taskLifecycleEnabled
          ? deliveryByEvent.get(readString(notification, "event_key") ?? "")?.status ?? null
          : null,
        delivery_attempts: taskLifecycleEnabled
          ? deliveryByEvent.get(readString(notification, "event_key") ?? "")?.attempts ?? null
          : null,
      })),
      workspaceId: membership.organisationId,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  if (!taskCapabilitiesEnabled) return unavailable();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid notification update." }, { status: 400 });
  }
  const action = isRecord(body) && body.action === undefined
    ? "open"
    : isRecord(body) && typeof body.action === "string"
      ? body.action
      : "";
  const notificationIds = isRecord(body) && isUuidArray(body.notificationIds)
    ? body.notificationIds
    : null;
  if (
    !isRecord(body) ||
    (action === "reenable"
      ? !isUuid(body.taskId)
      : action === "read_visible"
        ? !notificationIds
        : !isUuid(body.notificationId)) ||
    !["open", "read", "read_visible", "unread", "archive", "snooze", "stop", "reenable"].includes(action) ||
    (action === "snooze" &&
      body.snoozeMinutes !== 15 &&
      body.snoozeMinutes !== 60 &&
      body.snoozeMinutes !== 300)
  ) {
    return NextResponse.json({ error: "Choose a valid notification." }, { status: 400 });
  }
  if (action === "archive" && !globalNotificationsEnabled) {
    return NextResponse.json(
      { error: "Archiving requires the prepared Global Notifications schema." },
      { status: 503 },
    );
  }
  if (!taskLifecycleEnabled && !["open", "read", "read_visible", "unread", "archive"].includes(action)) {
    return NextResponse.json(
      { error: "Reminder actions are unavailable until the Development schema is verified." },
      { status: 503 },
    );
  }
  const authorization = await authorizeClientWork(request, body);
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;
  if (action === "read_visible") {
    const { data, error } = await admin
      .from("organisation_task_notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("organisation_id", membership.organisationId)
      .eq("recipient_id", access.userId)
      .is("archived_at", null)
      .in("id", notificationIds ?? [])
      .select("id");
    if (error) {
      return NextResponse.json({ error: "Visible notifications could not be marked as read." }, { status: 500 });
    }
    return NextResponse.json({ updated: data?.length ?? 0 });
  }
  if (
    ["read", "unread", "archive"].includes(action) ||
    (action === "open" && !taskLifecycleEnabled)
  ) {
    const { data, error } = await admin
      .from("organisation_task_notifications")
      .update(action === "archive"
        ? { archived_at: new Date().toISOString() }
        : { read_at: action === "unread" ? null : new Date().toISOString() })
      .eq("organisation_id", membership.organisationId)
      .eq("recipient_id", access.userId)
      .eq("id", body.notificationId)
      .select("id, read_at, archived_at")
      .maybeSingle();
    if (error) {
      return NextResponse.json({ error: "The notification could not be updated." }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "Notification not found." }, { status: 404 });
    return NextResponse.json({ notification: data });
  }
  if (action === "reenable") {
    const { data: task, error: taskError } = await admin
      .from("organisation_tasks")
      .select("id, assigned_to")
      .eq("organisation_id", membership.organisationId)
      .eq("id", body.taskId)
      .maybeSingle();
    if (taskError) {
      return NextResponse.json({ error: "Task reminder settings could not be loaded." }, { status: 500 });
    }
    if (!task) return NextResponse.json({ error: "Task not found." }, { status: 404 });
    if (
      task.assigned_to !== access.userId &&
      membership.role !== "client_administrator"
    ) {
      return NextResponse.json({ error: "You cannot change reminders for this task." }, { status: 403 });
    }
    const { data: enabled, error: enableError } = await admin.rpc(
      "set_organisation_task_reminders",
      {
        target_organisation_id: membership.organisationId,
        target_task_id: task.id,
        target_recipient_id: task.assigned_to,
        should_enable: true,
      },
    );
    if (enableError) {
      return NextResponse.json({ error: "Task reminders could not be re-enabled." }, { status: 500 });
    }
    if (enabled !== true) {
      return NextResponse.json({ error: "Reminders are unavailable for this task." }, { status: 409 });
    }
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  }
  const { data, error } = await admin.rpc(
    "respond_to_organisation_task_reminder",
    {
      target_organisation_id: membership.organisationId,
      target_actor_id: access.userId,
      target_notification_id: body.notificationId,
      requested_action: action,
      requested_snooze_minutes: action === "snooze" ? body.snoozeMinutes : null,
    },
  );
  if (error) {
    if (error.code === "P0002") {
      return NextResponse.json({ error: "Notification not found." }, { status: 404 });
    }
    if (error.code === "22023") {
      return NextResponse.json({ error: "That reminder action is no longer available." }, { status: 400 });
    }
    return NextResponse.json(
      { error: "The notification could not be updated." },
      { status: 500 },
    );
  }
  const notification = Array.isArray(data) ? data[0] : data;
  if (!notification) return NextResponse.json({ error: "Notification not found." }, { status: 404 });
  return NextResponse.json({ notification });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: Record<string, unknown>, key: string): string | null {
  const result = value[key];
  return typeof result === "string" ? result : null;
}

function readNumber(value: Record<string, unknown>, key: string): number | null {
  const result = value[key];
  return typeof result === "number" ? result : null;
}

function isUuidArray(value: unknown): value is string[] {
  return Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 100 &&
    value.every(isUuid);
}
