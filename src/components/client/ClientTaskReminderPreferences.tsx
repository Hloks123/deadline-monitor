"use client";

import { useCallback, useEffect, useState } from "react";

type Preferences = {
  reminders_enabled: boolean;
  overdue_enabled: boolean;
  reminder_time: string;
  timezone: string;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  task_assignments_enabled: boolean;
  manager_reviews_enabled: boolean;
  comments_mentions_enabled: boolean;
  work_tracker_enabled: boolean;
  personal_reminders_enabled: boolean;
};

const enabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";
const lifecycleEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true";
const globalNotificationsEnabled =
  process.env.NEXT_PUBLIC_PHASE5_GLOBAL_NOTIFICATIONS_ENABLED === "true";

export default function ClientTaskReminderPreferences({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const [preferences, setPreferences] = useState<Preferences>({
    reminders_enabled: true,
    overdue_enabled: true,
    reminder_time: "09:00",
    timezone: "Africa/Johannesburg",
    quiet_hours_enabled: true,
    quiet_hours_start: "22:00",
    quiet_hours_end: "07:00",
    task_assignments_enabled: true,
    manager_reviews_enabled: true,
    comments_mentions_enabled: true,
    work_tracker_enabled: true,
    personal_reminders_enabled: true,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    if (!enabled || !workspaceId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/client/task-reminders?workspace=${encodeURIComponent(workspaceId)}`,
        { cache: "no-store" },
      );
      const result: unknown = await response.json();
      const next = isRecord(result) ? result.preferences : null;
      if (!response.ok || !isPreferences(next)) {
        throw new Error(errorFrom(result, "Reminder preferences could not be loaded."));
      }
      setPreferences({
        ...next,
        reminder_time: next.reminder_time.slice(0, 5),
        quiet_hours_start: next.quiet_hours_start.slice(0, 5),
        quiet_hours_end: next.quiet_hours_end.slice(0, 5),
        task_assignments_enabled: next.task_assignments_enabled ?? true,
        manager_reviews_enabled: next.manager_reviews_enabled ?? true,
        comments_mentions_enabled: next.comments_mentions_enabled ?? true,
        work_tracker_enabled: next.work_tracker_enabled ?? true,
        personal_reminders_enabled: next.personal_reminders_enabled ?? true,
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Reminder preferences could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => void load(),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [load]);

  async function save() {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/client/task-reminders?workspace=${encodeURIComponent(workspaceId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remindersEnabled: preferences.reminders_enabled,
            overdueEnabled: preferences.overdue_enabled,
            reminderTime: preferences.reminder_time,
            timezone: preferences.timezone,
            quietHoursEnabled: preferences.quiet_hours_enabled,
            quietHoursStart: preferences.quiet_hours_start,
            quietHoursEnd: preferences.quiet_hours_end,
            ...(globalNotificationsEnabled ? {
              taskAssignmentsEnabled: preferences.task_assignments_enabled,
              managerReviewsEnabled: preferences.manager_reviews_enabled,
              commentsMentionsEnabled: preferences.comments_mentions_enabled,
              workTrackerEnabled: preferences.work_tracker_enabled,
              personalRemindersEnabled: preferences.personal_reminders_enabled,
            } : {}),
          }),
        },
      );
      const result: unknown = await response.json();
      const next = isRecord(result) ? result.preferences : null;
      if (!response.ok || !isPreferences(next)) {
        throw new Error(errorFrom(result, "Reminder preferences could not be saved."));
      }
      setNotice("Reminder preferences saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Reminder preferences could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  if (!enabled) return null;
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 className="text-xl font-bold text-slate-950">Task reminder preferences</h2>
        <p className="mt-1 text-sm text-slate-600">High-priority reminders repeat every 5 minutes, medium every hour, and low every 5 hours until opened. Quiet hours defer delivery.</p>
        {!lifecycleEnabled && <p role="status" className="mt-2 text-sm text-amber-800">Enhanced reminder controls are waiting for the local Development migration to be verified and enabled.</p>}
      </div>
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {loading ? <p role="status" className="text-sm text-slate-600">Loading preferences…</p> : (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={preferences.reminders_enabled}
              onChange={(event) => setPreferences((current) => ({ ...current, reminders_enabled: event.target.checked }))}
            />
            Enable deadline reminders
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={preferences.overdue_enabled}
              onChange={(event) => setPreferences((current) => ({ ...current, overdue_enabled: event.target.checked }))}
            />
            Enable overdue reminders
          </label>
          <label className="text-sm font-medium text-slate-700">
            Reminder time
            <input
              type="time"
              value={preferences.reminder_time}
              onChange={(event) => setPreferences((current) => ({ ...current, reminder_time: event.target.value }))}
              className="mt-1 block min-h-10 rounded border border-slate-300 px-2"
            />
          </label>
          <label className="text-sm font-medium text-slate-700">
            Time zone
            <input
              required
              maxLength={100}
              value={preferences.timezone}
              onChange={(event) => setPreferences((current) => ({ ...current, timezone: event.target.value }))}
              className="mt-1 block min-h-10 w-full rounded border border-slate-300 px-2"
              placeholder="Africa/Johannesburg"
            />
          </label>
          {lifecycleEnabled && <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={preferences.quiet_hours_enabled}
              onChange={(event) => setPreferences((current) => ({ ...current, quiet_hours_enabled: event.target.checked }))}
            />
            Defer reminders during quiet hours
          </label>}
          {lifecycleEnabled && <label className="text-sm font-medium text-slate-700">
            Quiet hours start
            <input
              type="time"
              value={preferences.quiet_hours_start}
              onChange={(event) => setPreferences((current) => ({ ...current, quiet_hours_start: event.target.value }))}
              className="mt-1 block min-h-10 rounded border border-slate-300 px-2"
            />
          </label>}
          {globalNotificationsEnabled && (
            <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3 sm:col-span-2">
              <legend className="px-1 text-sm font-semibold text-slate-800">Notification categories</legend>
              {([
                ["task_assignments_enabled", "Task assignments"],
                ["manager_reviews_enabled", "Manager reviews"],
                ["comments_mentions_enabled", "Comments and mentions"],
                ["work_tracker_enabled", "Work Tracker updates"],
                ["personal_reminders_enabled", "Personal reminders"],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={preferences[key]}
                    onChange={(event) => setPreferences((current) => ({ ...current, [key]: event.target.checked }))} />
                  {label}
                </label>
              ))}
            </fieldset>
          )}
          {lifecycleEnabled && <label className="text-sm font-medium text-slate-700">
            Quiet hours end
            <input
              type="time"
              value={preferences.quiet_hours_end}
              onChange={(event) => setPreferences((current) => ({ ...current, quiet_hours_end: event.target.value }))}
              className="mt-1 block min-h-10 rounded border border-slate-300 px-2"
            />
          </label>}
          <button type="button" disabled={saving} onClick={() => void save()} className="min-h-10 justify-self-start rounded bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Save reminder preferences</button>
        </div>
      )}
    </section>
  );
}

function isPreferences(value: unknown): value is Preferences {
  return isRecord(value) &&
    typeof value.reminders_enabled === "boolean" &&
    typeof value.overdue_enabled === "boolean" &&
    typeof value.reminder_time === "string" &&
    typeof value.timezone === "string" &&
    typeof value.quiet_hours_enabled === "boolean" &&
    typeof value.quiet_hours_start === "string" &&
    typeof value.quiet_hours_end === "string" &&
    typeof value.task_assignments_enabled === "boolean" &&
    typeof value.manager_reviews_enabled === "boolean" &&
    typeof value.comments_mentions_enabled === "boolean" &&
    typeof value.work_tracker_enabled === "boolean" &&
    typeof value.personal_reminders_enabled === "boolean";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : fallback;
}
