import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  isValidTimeZone,
} from "@/lib/clientWorkApi";
import { requireSameOrigin } from "@/lib/admin/authorization";

export const dynamic = "force-dynamic";

const taskCapabilitiesEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";
const taskLifecycleEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true";
const globalNotificationsEnabled =
  process.env.NEXT_PUBLIC_PHASE5_GLOBAL_NOTIFICATIONS_ENABLED === "true";
const reminderTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function unavailable() {
  return NextResponse.json(
    { error: "Task reminders are not enabled for this environment." },
    { status: 503 },
  );
}

export async function GET(request: Request) {
  if (!taskCapabilitiesEnabled) return unavailable();
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;
  const { data, error } = await admin
    .from("organisation_task_reminder_preferences")
    .select("*")
    .eq("organisation_id", membership.organisationId)
    .eq("user_id", access.userId)
    .maybeSingle();
  if (error) {
    return NextResponse.json(
      { error: "Reminder preferences could not be loaded." },
      { status: 500 },
    );
  }
  return NextResponse.json({
    preferences: {
      reminders_enabled: data?.reminders_enabled ?? true,
      overdue_enabled: data?.overdue_enabled ?? true,
      reminder_time: data?.reminder_time ?? "09:00:00",
      timezone: data?.timezone ?? "Africa/Johannesburg",
      quiet_hours_enabled: taskLifecycleEnabled && data
        ? readBoolean(data, "quiet_hours_enabled") ?? true
        : true,
      quiet_hours_start: taskLifecycleEnabled && data
        ? readString(data, "quiet_hours_start") ?? "22:00:00"
        : "22:00:00",
      quiet_hours_end: taskLifecycleEnabled && data
        ? readString(data, "quiet_hours_end") ?? "07:00:00"
        : "07:00:00",
      task_assignments_enabled: globalNotificationsEnabled && data
        ? readBoolean(data, "task_assignments_enabled") ?? true
        : true,
      manager_reviews_enabled: globalNotificationsEnabled && data
        ? readBoolean(data, "manager_reviews_enabled") ?? true
        : true,
      comments_mentions_enabled: globalNotificationsEnabled && data
        ? readBoolean(data, "comments_mentions_enabled") ?? true
        : true,
      work_tracker_enabled: globalNotificationsEnabled && data
        ? readBoolean(data, "work_tracker_enabled") ?? true
        : true,
      personal_reminders_enabled: globalNotificationsEnabled && data
        ? readBoolean(data, "personal_reminders_enabled") ?? true
        : true,
    },
  });
}

export async function PATCH(request: Request) {
  if (!taskCapabilitiesEnabled) return unavailable();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid reminder preferences." }, { status: 400 });
  }
  if (
    !isRecord(body) ||
    typeof body.remindersEnabled !== "boolean" ||
    typeof body.overdueEnabled !== "boolean" ||
    typeof body.reminderTime !== "string" ||
    !reminderTimePattern.test(body.reminderTime) ||
    (taskLifecycleEnabled && (
      typeof body.quietHoursEnabled !== "boolean" ||
      typeof body.quietHoursStart !== "string" ||
      !reminderTimePattern.test(body.quietHoursStart) ||
      typeof body.quietHoursEnd !== "string" ||
      !reminderTimePattern.test(body.quietHoursEnd)
    )) ||
    !isValidTimeZone(body.timezone) ||
    (globalNotificationsEnabled && (
      typeof body.taskAssignmentsEnabled !== "boolean" ||
      typeof body.managerReviewsEnabled !== "boolean" ||
      typeof body.commentsMentionsEnabled !== "boolean" ||
      typeof body.workTrackerEnabled !== "boolean" ||
      typeof body.personalRemindersEnabled !== "boolean"
    ))
  ) {
    return NextResponse.json({ error: "Enter valid reminder preferences." }, { status: 400 });
  }
  const authorization = await authorizeClientWork(request, body);
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;
  const { data, error } = await admin
    .from("organisation_task_reminder_preferences")
    .upsert(
      {
        organisation_id: membership.organisationId,
        user_id: access.userId,
        reminders_enabled: body.remindersEnabled,
        overdue_enabled: body.overdueEnabled,
        reminder_time: body.reminderTime,
        timezone: body.timezone,
        ...(taskLifecycleEnabled ? {
          quiet_hours_enabled: body.quietHoursEnabled,
          quiet_hours_start: body.quietHoursStart,
          quiet_hours_end: body.quietHoursEnd,
        } : {}),
        ...(globalNotificationsEnabled ? {
          task_assignments_enabled: body.taskAssignmentsEnabled,
          manager_reviews_enabled: body.managerReviewsEnabled,
          comments_mentions_enabled: body.commentsMentionsEnabled,
          work_tracker_enabled: body.workTrackerEnabled,
          personal_reminders_enabled: body.personalRemindersEnabled,
        } : {}),
      },
      { onConflict: "organisation_id,user_id" },
    )
    .select("*")
    .maybeSingle();
  if (error || !data) {
    return NextResponse.json(
      { error: "Reminder preferences could not be saved." },
      { status: 500 },
    );
  }
  return NextResponse.json({
    preferences: {
      reminders_enabled: data.reminders_enabled,
      overdue_enabled: data.overdue_enabled,
      reminder_time: data.reminder_time,
      timezone: data.timezone,
      quiet_hours_enabled: taskLifecycleEnabled ? readBoolean(data, "quiet_hours_enabled") ?? true : true,
      quiet_hours_start: taskLifecycleEnabled ? readString(data, "quiet_hours_start") ?? "22:00:00" : "22:00:00",
      quiet_hours_end: taskLifecycleEnabled ? readString(data, "quiet_hours_end") ?? "07:00:00" : "07:00:00",
      task_assignments_enabled: globalNotificationsEnabled ? readBoolean(data, "task_assignments_enabled") ?? true : true,
      manager_reviews_enabled: globalNotificationsEnabled ? readBoolean(data, "manager_reviews_enabled") ?? true : true,
      comments_mentions_enabled: globalNotificationsEnabled ? readBoolean(data, "comments_mentions_enabled") ?? true : true,
      work_tracker_enabled: globalNotificationsEnabled ? readBoolean(data, "work_tracker_enabled") ?? true : true,
      personal_reminders_enabled: globalNotificationsEnabled ? readBoolean(data, "personal_reminders_enabled") ?? true : true,
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: Record<string, unknown>, key: string): string | null {
  const result = value[key];
  return typeof result === "string" ? result : null;
}

function readBoolean(value: Record<string, unknown>, key: string): boolean | null {
  const result = value[key];
  return typeof result === "boolean" ? result : null;
}
