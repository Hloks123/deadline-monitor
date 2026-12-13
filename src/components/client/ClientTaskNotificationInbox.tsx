"use client";

import { useCallback, useEffect, useState } from "react";

type TaskNotification = {
  id: string;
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
};

export default function ClientTaskNotificationInbox({
  workspaceId,
  taskId,
}: {
  workspaceId: string;
  taskId?: string;
}) {
  const [notifications, setNotifications] = useState<TaskNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const enabled =
    process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";
  const lifecycleEnabled =
    process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true";

  const loadNotifications = useCallback(async () => {
    if (!enabled || !workspaceId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/client/task-notifications?workspace=${encodeURIComponent(workspaceId)}`,
        { cache: "no-store" },
      );
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !Array.isArray(result.notifications)) {
        throw new Error(errorFrom(result, "Task notifications could not be loaded."));
      }
      if (!result.notifications.every(isTaskNotification)) {
        throw new Error("Task notifications returned invalid data.");
      }
      setNotifications(taskId
        ? result.notifications.filter((notification) => notification.task_id === taskId)
        : result.notifications);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Task notifications could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [enabled, taskId, workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => void loadNotifications(),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [loadNotifications]);

  async function respondToNotification(
    notificationId: string,
    action: "open" | "snooze" | "stop",
    snoozeMinutes?: number,
  ): Promise<boolean> {
    setBusyId(notificationId);
    setError("");
    try {
      const response = await fetch(
        `/api/client/task-notifications?workspace=${encodeURIComponent(workspaceId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notificationId, action, snoozeMinutes }),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "The notification could not be updated."));
      await loadNotifications();
      return true;
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "The notification could not be updated.");
      return false;
    } finally {
      setBusyId("");
    }
  }

  async function reenableTaskReminders(taskId: string) {
    setBusyId(taskId);
    setError("");
    try {
      const response = await fetch(
        `/api/client/task-notifications?workspace=${encodeURIComponent(workspaceId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reenable", taskId }),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Task reminders could not be re-enabled."));
      await loadNotifications();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Task reminders could not be re-enabled.");
    } finally {
      setBusyId("");
    }
  }

  if (!enabled) return null;
  return (
    <section aria-label="Task notifications" className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 className="text-xl font-bold text-slate-950">Task notifications</h2>
        <p className="mt-1 text-sm text-slate-600">Workspace-scoped task assignment, review, and reminder updates.</p>
      </div>
      {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {loading && <p role="status" className="text-sm text-slate-600">Loading task notifications…</p>}
      {!loading && notifications.map((notification) => (
        <article key={notification.id} className={`rounded-lg border p-3 ${notification.read_at ? "border-slate-200" : "border-blue-200 bg-blue-50"}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-slate-900">{notification.title}</h3>
              <p className="mt-1 text-sm text-slate-700">{notification.message}</p>
              <p className="mt-1 text-xs text-slate-500">Received {new Date(notification.created_at).toLocaleString()}</p>
              {notification.reminder_opened_at && <p className="mt-1 text-xs text-slate-500">Opened {new Date(notification.reminder_opened_at).toLocaleString()}</p>}
              {notification.kind === "task_reminder" && notification.delivery_status && <p className="mt-1 text-xs text-slate-500">Delivery: {notification.delivery_status} · {notification.delivery_attempts ?? 0} attempt(s)</p>}
              {notification.reminder_action === "snoozed" && notification.reminder_snooze_minutes !== null && <p className="mt-1 text-xs text-slate-500">Snoozed for {notification.reminder_snooze_minutes} minutes</p>}
              {notification.reminder_action === "stopped" && <p className="mt-1 text-xs text-slate-500">Reminders stopped {notification.reminder_action_at ? new Date(notification.reminder_action_at).toLocaleString() : ""}</p>}
            </div>
            {!notification.read_at && <button
              type="button"
              disabled={busyId === notification.id}
              onClick={() => void respondToNotification(notification.id, "open")}
              className="rounded border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
            >{notification.kind === "task_reminder" ? "Open reminder" : "Mark read"}</button>}
          </div>
          {lifecycleEnabled && notification.kind === "task_reminder" &&
            notification.read_at &&
            notification.reminder_action === "pending" && (
              <div className="mt-3 flex flex-wrap gap-2" aria-label="Reminder actions">
                <button
                  type="button"
                  disabled={busyId === notification.id}
                  onClick={() => void respondToNotification(notification.id, "snooze", 15)}
                  className="rounded border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
                >Snooze 15 minutes</button>
                <button
                  type="button"
                  disabled={busyId === notification.id}
                  onClick={() => void respondToNotification(notification.id, "snooze", 60)}
                  className="rounded border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
                >Snooze 1 hour</button>
                <button
                  type="button"
                  disabled={busyId === notification.id}
                  onClick={() => void respondToNotification(notification.id, "snooze", 300)}
                  className="rounded border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
                >Snooze 5 hours</button>
                <button
                  type="button"
                  disabled={busyId === notification.id}
                  onClick={() => void respondToNotification(notification.id, "stop")}
                  className="rounded border border-red-300 bg-white px-3 py-2 text-sm font-semibold text-red-700 disabled:opacity-50"
                >Stop reminders</button>
              </div>
            )}
          {lifecycleEnabled && notification.kind === "task_reminder" && notification.reminder_action === "stopped" && (
            <button
              type="button"
              disabled={busyId === notification.id}
              onClick={() => void reenableTaskReminders(notification.task_id)}
              className="mt-3 rounded border border-teal-700 px-3 py-2 text-sm font-semibold text-teal-800 disabled:opacity-50"
            >Re-enable reminders</button>
          )}
          {notification.kind.startsWith("task_") && (
            <a
              href={`/client/work/tasks/${encodeURIComponent(notification.task_id)}?workspace=${encodeURIComponent(workspaceId)}`}
              onClick={(event) => {
                event.preventDefault();
                const href = event.currentTarget.href;
                void (async () => {
                  if (!notification.read_at && !await respondToNotification(notification.id, "open")) return;
                  window.location.assign(href);
                })();
              }}
              className="mt-3 inline-flex rounded bg-teal-700 px-3 py-2 text-sm font-semibold text-white"
            >Open Task</a>
          )}
        </article>
      ))}
      {!loading && notifications.length === 0 && <p className="text-sm text-slate-500">No task notifications.</p>}
    </section>
  );
}

function isTaskNotification(value: unknown): value is TaskNotification {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.task_id === "string" &&
    typeof value.kind === "string" &&
    typeof value.title === "string" &&
    typeof value.message === "string" &&
    typeof value.created_at === "string" &&
    (typeof value.read_at === "string" || value.read_at === null) &&
    typeof value.reminder_action === "string" &&
    (typeof value.reminder_action_at === "string" || value.reminder_action_at === null) &&
    (typeof value.reminder_opened_at === "string" || value.reminder_opened_at === null) &&
    (typeof value.reminder_snooze_minutes === "number" || value.reminder_snooze_minutes === null) &&
    (typeof value.delivery_status === "string" || value.delivery_status === null) &&
    (typeof value.delivery_attempts === "number" || value.delivery_attempts === null);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : fallback;
}
