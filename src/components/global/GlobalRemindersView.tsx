"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import WorkspacesNavigationShell from "@/components/navigation/WorkspacesNavigationShell";
import { playGentleNotificationTone } from "@/lib/gentleNotificationTone";
import { defaultPersonalSettings, readPersonalSettings } from "@/lib/globalSettingsStore";
import {
  getReminderCategory,
  isGlobalTaskNotificationResponse,
  type GlobalTaskNotification,
} from "@/lib/globalTaskNotifications";

const lifecycleEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true";

const categories = [
  ["upcoming", "Upcoming"],
  ["overdue", "Overdue"],
  ["opened", "Opened"],
  ["snoozed", "Snoozed"],
  ["stopped", "Stopped"],
  ["history", "History"],
] as const;

type Category = (typeof categories)[number][0];
type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      notifications: GlobalTaskNotification[];
      complete: boolean;
      failedWorkspaces: Array<{ workspaceId: string; workspaceName: string | null }>;
    };

export default function GlobalRemindersView() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [selectedCategory, setSelectedCategory] = useState<Category>("upcoming");
  const [busyId, setBusyId] = useState("");
  const [actionError, setActionError] = useState("");
  const seenNotificationIds = useRef<Set<string> | null>(null);
  const [displayTimeZone, setDisplayTimeZone] = useState(defaultPersonalSettings.timezone);
  const today = useMemo(() => calendarDateInTimeZone(new Date(), displayTimeZone), [displayTimeZone]);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/client/global-task-notifications", {
        cache: "no-store",
      });
      const result: unknown = await response.json();
      if (!response.ok || !isGlobalTaskNotificationResponse(result)) {
        throw new Error(readError(result, "Task reminders could not be loaded."));
      }
      const previousIds = seenNotificationIds.current;
      const currentIds = new Set(result.notifications.map((notification) =>
        `${notification.organisation_id}:${notification.id}`,
      ));
      seenNotificationIds.current = currentIds;
      try {
        const preferences = readPersonalSettings(window.localStorage, result.userId);
        setDisplayTimeZone(preferences.timezone);
        if (previousIds && result.notifications.some((notification) =>
          !previousIds.has(`${notification.organisation_id}:${notification.id}`) &&
          notification.read_at === null,
        ) && preferences.notificationSound) {
            await playGentleNotificationTone();
        }
      } catch (soundError) {
        setActionError(soundError instanceof Error
          ? soundError.message
          : "Personal notification preferences could not be read.");
      }
      setState({
        status: "ready",
        notifications: result.notifications,
        complete: result.complete,
        failedWorkspaces: result.failedWorkspaces,
      });
    } catch (error) {
      setState({
        status: "error",
        message: error instanceof Error ? error.message : "Task reminders could not be loaded.",
      });
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const visibleNotifications = useMemo(() => state.status !== "ready"
    ? []
    : state.notifications.filter((notification) =>
        selectedCategory === "history" ||
        getReminderCategory(notification, today) === selectedCategory,
      ), [selectedCategory, state, today]);

  async function respond(
    notification: GlobalTaskNotification,
    action: "open" | "snooze" | "stop" | "reenable",
    snoozeMinutes?: number,
  ) {
    setBusyId(notification.id);
    setActionError("");
    try {
      const response = await fetch(
        `/api/client/task-notifications?workspace=${encodeURIComponent(notification.organisation_id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            notificationId: notification.id,
            taskId: notification.task_id,
            snoozeMinutes,
          }),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(readError(result, "The reminder action is unavailable."));
      await load();
      return true;
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "The reminder action is unavailable.");
      return false;
    } finally {
      setBusyId("");
    }
  }

  function taskHref(notification: GlobalTaskNotification) {
    return `/client/work/tasks/${encodeURIComponent(notification.task_id)}?workspace=${encodeURIComponent(notification.organisation_id)}`;
  }

  return (
    <WorkspacesNavigationShell>
      <main className="mx-auto max-w-[1500px] space-y-5 p-4 sm:p-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-teal-800">Global</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-950">Reminders</h1>
            <p className="mt-1 text-sm text-slate-600">Task notifications across Workspaces you are authorised to access.</p>
          </div>
          <button type="button" onClick={() => { setState({ status: "loading" }); void load(); }}
            className="inline-flex min-h-10 items-center rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            Refresh
          </button>
        </header>

        {!lifecycleEnabled && (
          <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            Snooze, stop and re-enable controls are disabled until the Development reminder-lifecycle schema is verified.
          </p>
        )}
        {actionError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{actionError}</p>}
        {state.status === "loading" && <p role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">Loading reminders…</p>}
        {state.status === "error" && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{state.message}</p>}
        {state.status === "ready" && (
          <>
            {!state.complete && (
              <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                Some Workspaces could not be loaded: {state.failedWorkspaces.map((workspace) => workspace.workspaceName ?? workspace.workspaceId).join(", ")}.
              </p>
            )}
            <nav aria-label="Reminder categories" className="flex gap-2 overflow-x-auto border-b border-slate-200">
              {categories.map(([category, label]) => {
                const count = category === "history"
                  ? state.notifications.length
                  : state.notifications.filter((notification) =>
                      getReminderCategory(notification, today) === category,
                    ).length;
                return (
                  <button key={category} type="button" onClick={() => setSelectedCategory(category)}
                    aria-current={selectedCategory === category ? "page" : undefined}
                    className={`shrink-0 border-b-2 px-3 py-3 text-sm font-semibold ${
                      selectedCategory === category
                        ? "border-teal-700 text-teal-800"
                        : "border-transparent text-slate-600 hover:text-slate-950"
                    }`}>
                    {label} <span className="ml-1 text-xs text-slate-500">{count}</span>
                  </button>
                );
              })}
            </nav>
            <section aria-label={`${selectedCategory} reminders`} className="space-y-3">
              {visibleNotifications.map((notification) => (
                <article key={`${notification.organisation_id}:${notification.id}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-teal-800">{notification.workspace_name}</p>
                      <h2 className="mt-1 text-base font-semibold text-slate-950">{notification.title}</h2>
                      <p className="mt-1 text-sm text-slate-700">{notification.message}</p>
                      {notification.task_title && <p className="mt-2 text-sm text-slate-600">Task: {notification.task_title}</p>}
                      {notification.task_due_date && <p className="mt-1 text-xs text-slate-500">Target date: {notification.task_due_date}</p>}
                      <p className="mt-1 text-xs text-slate-500">Received {formatDate(notification.created_at, displayTimeZone)}</p>
                      {notification.reminder_opened_at && <p className="mt-1 text-xs text-slate-500">Opened {formatDate(notification.reminder_opened_at, displayTimeZone)}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {!notification.read_at && (
                        <button type="button" disabled={busyId === notification.id}
                          onClick={() => void respond(notification, "open")}
                          className="min-h-9 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">
                          Open notification
                        </button>
                      )}
                      <Link href={taskHref(notification)}
                        onClick={(event) => {
                          if (notification.read_at) return;
                          event.preventDefault();
                          void respond(notification, "open").then((opened) => {
                            if (opened) window.location.assign(taskHref(notification));
                          });
                        }}
                        className="inline-flex min-h-9 items-center rounded-md bg-teal-700 px-3 text-sm font-semibold text-white hover:bg-teal-800">
                        Open Task
                      </Link>
                    </div>
                  </div>
                  {lifecycleEnabled && notification.kind === "task_reminder" &&
                    notification.read_at && notification.reminder_action === "pending" && (
                      <div className="mt-3 flex flex-wrap gap-2" aria-label="Reminder actions">
                        {[[15, "Snooze 15 minutes"], [60, "Snooze 1 hour"], [300, "Snooze 5 hours"]].map(([minutes, label]) => (
                          <button key={minutes} type="button" disabled={busyId === notification.id}
                            onClick={() => void respond(notification, "snooze", Number(minutes))}
                            className="min-h-9 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">
                            {label}
                          </button>
                        ))}
                        <button type="button" disabled={busyId === notification.id}
                          onClick={() => void respond(notification, "stop")}
                          className="min-h-9 rounded-md border border-red-300 px-3 text-sm font-semibold text-red-700 disabled:opacity-50">
                          Stop reminders
                        </button>
                      </div>
                    )}
                  {lifecycleEnabled && notification.reminder_action === "stopped" && (
                    <button type="button" disabled={busyId === notification.id}
                      onClick={() => void respond(notification, "reenable")}
                      className="mt-3 min-h-9 rounded-md border border-teal-700 px-3 text-sm font-semibold text-teal-800 disabled:opacity-50">
                      Re-enable reminders
                    </button>
                  )}
                  {notification.reminder_action === "snoozed" && notification.reminder_snooze_minutes !== null && (
                    <p className="mt-3 text-xs text-slate-500">Snoozed for {notification.reminder_snooze_minutes} minutes</p>
                  )}
                  {notification.reminder_action === "stopped" && (
                    <p className="mt-3 text-xs text-slate-500">Reminders stopped</p>
                  )}
                </article>
              ))}
              {visibleNotifications.length === 0 && (
                <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600">No {selectedCategory} reminders.</p>
              )}
            </section>
          </>
        )}
      </main>
    </WorkspacesNavigationShell>
  );
}

function readError(value: unknown, fallback: string) {
  return typeof value === "object" && value !== null &&
      "error" in value && typeof value.error === "string"
    ? value.error
    : fallback;
}

function formatDate(value: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(value));
}

function calendarDateInTimeZone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  }).formatToParts(date);
  const values = new Map(parts.map(({ type, value }) => [type, value]));
  return `${values.get("year")}-${values.get("month")}-${values.get("day")}`;
}
