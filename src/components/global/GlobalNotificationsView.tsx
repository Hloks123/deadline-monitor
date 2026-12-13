"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import ClientTaskReminderPreferences from "@/components/client/ClientTaskReminderPreferences";
import WorkspacesNavigationShell from "@/components/navigation/WorkspacesNavigationShell";
import {
  getReminderCategory,
  isGlobalTaskNotificationUnread,
  isGlobalTaskNotificationResponse,
  type GlobalPersonalReminder,
  type GlobalTaskNotification,
  type GlobalTaskNotificationResponse,
} from "@/lib/globalTaskNotifications";
import { notifyGlobalNotificationsChanged } from "./useGlobalUnreadCount";

const tabs = ["Inbox", "Task Notifications", "Reminders", "Released Notifications", "Preferences"] as const;
type Tab = (typeof tabs)[number];
type ReadFilter = "all" | "unread" | "read" | "archived";
type InboxFilters = {
  search: string;
  workspaceId: string;
  category: string;
  readFilter: ReadFilter;
  receivedAfter: string;
  receivedBefore: string;
};
const emptyFilters: InboxFilters = {
  search: "",
  workspaceId: "",
  category: "",
  readFilter: "all",
  receivedAfter: "",
  receivedBefore: "",
};
const buttonClass = "inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 disabled:cursor-not-allowed disabled:opacity-50";
const globalNotificationsEnabled = process.env.NEXT_PUBLIC_PHASE5_GLOBAL_NOTIFICATIONS_ENABLED === "true";
const lifecycleEnabled = process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true";
const personalRemindersEnabled = process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED === "true";

function getPersonalReminderSnoozeTime() {
  return new Date(Date.now() + 15 * 60_000).toISOString();
}

export default function GlobalNotificationsView() {
  const [data, setData] = useState<GlobalTaskNotificationResponse | null>(null);
  const [tab, setTab] = useState<Tab>("Inbox");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [draftFilters, setDraftFilters] = useState<InboxFilters>(emptyFilters);
  const [filters, setFilters] = useState<InboxFilters>(emptyFilters);
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/client/global-task-notifications", { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok || !isGlobalTaskNotificationResponse(result)) {
        throw new Error(errorFrom(result, "Notifications could not be loaded."));
      }
      setData(result);
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Notifications could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const activeTabRows = useMemo(() => {
    if (!data) return [];
    const reminderTab = tab === "Reminders";
    const rows = data.notifications.filter((notification) =>
      reminderTab
        ? notification.kind === "task_reminder"
        : tab === "Task Notifications"
          ? notification.kind !== "task_reminder"
          : true,
    );
    const query = filters.search.trim().toLocaleLowerCase();
    return rows.filter((notification) => {
      const archived = Boolean(notification.archived_at);
      const isRead = notification.read_at !== null;
      if (filters.readFilter === "all" && archived) return false;
      if (filters.readFilter === "unread" && (isRead || archived)) return false;
      if (filters.readFilter === "read" && (!isRead || archived)) return false;
      if (filters.readFilter === "archived" && !archived) return false;
      if (filters.workspaceId && notification.organisation_id !== filters.workspaceId) return false;
      if (filters.category && notification.kind !== filters.category) return false;
      if (filters.receivedAfter && notification.created_at.slice(0, 10) < filters.receivedAfter) return false;
      if (filters.receivedBefore && notification.created_at.slice(0, 10) > filters.receivedBefore) return false;
      return !query || [
        notification.title,
        notification.message,
        notification.task_title ?? "",
        notification.workspace_name,
        notification.kind,
      ].some((value) => value.toLocaleLowerCase().includes(query));
    });
  }, [data, filters, tab]);
  const pageCount = Math.max(1, Math.ceil(activeTabRows.length / pageSize));
  const pageRows = activeTabRows.slice((page - 1) * pageSize, page * pageSize);
  const unreadCount = data?.notifications.filter((notification) =>
    isGlobalTaskNotificationUnread(notification),
  ).length ?? 0;

  async function notificationAction(notification: GlobalTaskNotification, action: "open" | "read" | "unread" | "archive" | "snooze" | "stop" | "reenable", snoozeMinutes?: number) {
    setBusyId(notification.id);
    setError("");
    try {
      const response = await fetch(`/api/client/task-notifications?workspace=${encodeURIComponent(notification.organisation_id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, notificationId: notification.id, taskId: notification.task_id, snoozeMinutes }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Notification action failed."));
      await load();
      notifyGlobalNotificationsChanged();
      if (action === "open") window.location.assign(taskHref(notification));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Notification action failed.");
    } finally {
      setBusyId("");
    }
  }

  async function personalReminderAction(reminder: GlobalPersonalReminder, action: "stop" | "restart" | "snooze") {
    setBusyId(reminder.id);
    setError("");
    try {
      const response = await fetch(
        `/api/client/tasks/${encodeURIComponent(reminder.task_id)}/personal-reminders/${encodeURIComponent(reminder.id)}?workspace=${encodeURIComponent(reminder.organisation_id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(action === "stop"
            ? { status: "stopped" }
            : action === "restart"
              ? { status: "active" }
              : { status: "active", nextReminderAt: getPersonalReminderSnoozeTime() }),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Personal reminder action failed."));
      await load();
      notifyGlobalNotificationsChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Personal reminder action failed.");
    } finally {
      setBusyId("");
    }
  }

  async function markVisibleAsRead() {
    const unreadRows = pageRows.filter((notification) => !notification.read_at && !notification.archived_at);
    if (!unreadRows.length) return;
    setBusyId("bulk-read");
    setError("");
    try {
      const byWorkspace = new Map<string, string[]>();
      for (const notification of unreadRows) {
        const ids = byWorkspace.get(notification.organisation_id) ?? [];
        ids.push(notification.id);
        byWorkspace.set(notification.organisation_id, ids);
      }
      for (const [id, notificationIds] of byWorkspace) {
        const response = await fetch(`/api/client/task-notifications?workspace=${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "read_visible", notificationIds }),
        });
        const result: unknown = await response.json();
        if (!response.ok) throw new Error(errorFrom(result, "Visible notifications could not all be marked as read."));
      }
      await load();
      notifyGlobalNotificationsChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Visible notifications could not all be marked as read.");
      await load();
    } finally {
      setBusyId("");
    }
  }

  const activeFilterChips = [
    filters.search ? `Search: ${filters.search}` : "",
    filters.workspaceId ? `Workspace: ${data?.workspaces?.find(({ id }) => id === filters.workspaceId)?.name ?? "Selected"}` : "",
    filters.category ? `Category: ${titleCase(filters.category)}` : "",
    filters.readFilter !== "all" ? `State: ${titleCase(filters.readFilter)}` : "",
    filters.receivedAfter ? `After: ${filters.receivedAfter}` : "",
    filters.receivedBefore ? `Before: ${filters.receivedBefore}` : "",
  ].filter(Boolean);

  return (
    <WorkspacesNavigationShell>
      <main className="min-h-full bg-slate-50">
        <header className="border-b border-slate-800 bg-slate-950 px-4 py-5 text-white sm:px-7">
          <div className="mx-auto max-w-[1500px]">
            <nav aria-label="Breadcrumb" className="text-xs font-semibold text-slate-300">
              <ol className="flex items-center gap-2">
                <li>Global</li>
                <li aria-hidden="true">/</li>
                <li aria-current="page" className="text-teal-300">Notifications</li>
              </ol>
            </nav>
            <h1 className="mt-2 text-2xl font-bold text-white">Notifications</h1>
            <p className="mt-2 text-sm text-slate-300">Authorised notifications and reminders across your active Workspaces.</p>
          </div>
        </header>
        <div className="mx-auto max-w-[1500px] space-y-4 p-4 sm:p-6">
          <nav aria-label="Notification sections" className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <div role="tablist" aria-label="Notification tabs" className="flex min-w-max gap-1 p-2">
              {tabs.map((item) => <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => { setTab(item); setPage(1); }}
                className={`min-h-10 rounded-lg px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${tab === item ? "bg-teal-800 text-white" : "text-slate-700 hover:bg-slate-100"}`}>
                {item}{item === "Inbox" && <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{unreadCount}</span>}
              </button>)}
            </div>
          </nav>
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
          {loading && <p role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">Loading notifications…</p>}
          {data && (
            <>
              {!data.complete && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Some authorised Workspace data sources are unavailable; the inbox may be incomplete.</p>}
              {(tab === "Inbox" || tab === "Task Notifications") && (
                <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <details className="border-b border-slate-200">
                    <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">Filters{activeFilterChips.length ? ` · ${activeFilterChips.length} active` : ""}</summary>
                    <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
                      <label className="text-xs font-semibold text-slate-700">Search<input className={`${fieldClass} mt-1`} type="search" value={draftFilters.search} onChange={(event) => setDraftFilters({ ...draftFilters, search: event.target.value })} placeholder="Title, task or Workspace" /></label>
                      <label className="text-xs font-semibold text-slate-700">Workspace<select className={`${fieldClass} mt-1`} value={draftFilters.workspaceId} onChange={(event) => setDraftFilters({ ...draftFilters, workspaceId: event.target.value })}><option value="">All authorised Workspaces</option>{(data.workspaces ?? []).map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label>
                      <label className="text-xs font-semibold text-slate-700">Category<select className={`${fieldClass} mt-1`} value={draftFilters.category} onChange={(event) => setDraftFilters({ ...draftFilters, category: event.target.value })}><option value="">All categories</option>{[...new Set(data.notifications.map(({ kind }) => kind))].sort().map((kind) => <option key={kind} value={kind}>{titleCase(kind)}</option>)}</select></label>
                      <label className="text-xs font-semibold text-slate-700">Read state<select className={`${fieldClass} mt-1`} value={draftFilters.readFilter} onChange={(event) => setDraftFilters({ ...draftFilters, readFilter: event.target.value as ReadFilter })}><option value="all">All active</option><option value="unread">Unread</option><option value="read">Read</option><option value="archived">Archived</option></select></label>
                      <label className="text-xs font-semibold text-slate-700">Received after<input className={`${fieldClass} mt-1`} type="date" value={draftFilters.receivedAfter} onChange={(event) => setDraftFilters({ ...draftFilters, receivedAfter: event.target.value })} /></label>
                      <label className="text-xs font-semibold text-slate-700">Received before<input className={`${fieldClass} mt-1`} type="date" value={draftFilters.receivedBefore} onChange={(event) => setDraftFilters({ ...draftFilters, receivedBefore: event.target.value })} /></label>
                      <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
                        <button type="button" className={buttonClass} onClick={() => { setFilters(draftFilters); setPage(1); }}>Apply filters</button>
                        <button type="button" className={buttonClass} onClick={() => { setDraftFilters(emptyFilters); setFilters(emptyFilters); setPage(1); }}>Clear filters</button>
                      </div>
                    </div>
                  </details>
                  {activeFilterChips.length > 0 && <div aria-label="Active filters" className="flex flex-wrap gap-2 border-b border-slate-100 px-4 py-2">{activeFilterChips.map((chip) => <span key={chip} className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700">{chip}</span>)}</div>}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                    <p className="text-xs text-slate-600">{activeTabRows.length} matching notifications</p>
                    <button type="button" className={buttonClass} disabled={busyId === "bulk-read" || !pageRows.some((row) => !row.read_at && !row.archived_at)} onClick={() => void markVisibleAsRead()}>
                      {busyId === "bulk-read" ? "Marking read…" : `Mark visible as read${pageRows.some((row) => !row.read_at && !row.archived_at) ? ` (${pageRows.filter((row) => !row.read_at && !row.archived_at).length})` : ""}`}
                    </button>
                  </div>
                  <NotificationTable
                    rows={pageRows}
                    busyId={busyId}
                    onAction={notificationAction}
                    allowArchive={globalNotificationsEnabled}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
                    <span>Showing {activeTabRows.length ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, activeTabRows.length)} of {activeTabRows.length}</span>
                    <div className="flex items-center gap-2"><button type="button" className={buttonClass} disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Previous</button><span>Page {page} of {pageCount}</span><button type="button" className={buttonClass} disabled={page >= pageCount} onClick={() => setPage((current) => current + 1)}>Next</button></div>
                  </div>
                </section>
              )}

              {tab === "Reminders" && (
                <section className="space-y-4">
                  {data.notifications.filter(({ kind }) => kind === "task_reminder").map((notification) => (
                    <TaskReminderRow key={`${notification.organisation_id}:${notification.id}`} notification={notification} busy={busyId === notification.id} onAction={notificationAction} />
                  ))}
                  {personalRemindersEnabled && (data.personalReminders ?? []).map((reminder) => (
                    <article key={`${reminder.organisation_id}:${reminder.id}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div><p className="text-xs font-semibold uppercase text-teal-800">{reminder.workspace_name}</p><h2 className="mt-1 font-bold text-slate-950">{reminder.title}</h2><p className="mt-1 text-sm text-slate-600">Task: {reminder.task_title || "Unavailable"} · Repeat: {reminder.repeat_rule} · {reminder.status}</p><p className="mt-1 text-xs text-slate-500">Scheduled {formatDate(reminder.next_reminder_at, reminder.timezone)}</p>{reminder.description && <p className="mt-2 text-sm text-slate-700">{reminder.description}</p>}</div>
                        <Link className={buttonClass} href={taskHref(reminder)}>Open task</Link>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {reminder.status === "active" ? <button className={buttonClass} disabled={busyId === reminder.id} onClick={() => void personalReminderAction(reminder, "stop")}>Stop</button> : <button className={buttonClass} disabled={busyId === reminder.id} onClick={() => void personalReminderAction(reminder, "restart")}>Restart</button>}
                        <button className={buttonClass} disabled={busyId === reminder.id} onClick={() => void personalReminderAction(reminder, "snooze")}>Snooze 15 minutes</button>
                      </div>
                    </article>
                  ))}
                  {!personalRemindersEnabled && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Personal reminders require their approved Development schema and feature activation.</p>}
                  {data.notifications.filter(({ kind }) => kind === "task_reminder").length === 0 && (data.personalReminders ?? []).length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">No reminders are available in this scope.</p>}
                </section>
              )}

              {tab === "Released Notifications" && (
                <section role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-5">
                  <h2 className="font-bold text-amber-950">Released notification source unavailable</h2>
                  <p className="mt-2 text-sm text-amber-900">The existing released notices are stored in browser-local prototype data, not in an authorised Workspace notification table. They cannot be safely aggregated across Workspaces or filtered for recipient privacy until a server-backed source is approved.</p>
                </section>
              )}

              {tab === "Preferences" && (
                <section className="space-y-4">
                  <div><h2 className="text-lg font-bold text-slate-950">Workspace notification preferences</h2><p className="mt-1 text-sm text-slate-600">Each preference remains scoped to your account and the selected Workspace.</p></div>
                  {(data.workspaces ?? []).map((workspace) => (
                    <article key={workspace.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                      <h3 className="font-semibold text-slate-950">{workspace.name}</h3>
                      <ClientTaskReminderPreferences workspaceId={workspace.id} />
                    </article>
                  ))}
                  {globalNotificationsEnabled && <p className="text-xs text-slate-500">Category preferences are saved server-side per Workspace after the additive notification migration is applied and enabled.</p>}
                  {!globalNotificationsEnabled && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Additional category preferences require the prepared Development migration and feature activation.</p>}
                </section>
              )}
            </>
          )}
        </div>
      </main>
    </WorkspacesNavigationShell>
  );
}

function NotificationTable({
  rows,
  busyId,
  onAction,
  allowArchive,
}: {
  rows: GlobalTaskNotification[];
  busyId: string;
  onAction: (notification: GlobalTaskNotification, action: "open" | "read" | "unread" | "archive") => void;
  allowArchive: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1000px] text-left text-sm">
        <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="p-3">Read state</th><th className="p-3">Notification</th><th className="p-3">Workspace</th><th className="p-3">Category</th><th className="p-3">Priority</th><th className="p-3">Received</th><th className="p-3">Actions</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.organisation_id}:${row.id}`} className="border-t border-slate-100 align-top">
              <td className="p-3">{row.archived_at ? "Archived" : row.read_at ? "Read" : "Unread"}</td>
              <td className="p-3"><strong>{row.title}</strong><p className="mt-1 text-xs text-slate-600">{row.message}</p>{row.task_title && <p className="mt-1 text-xs text-slate-500">Task: {row.task_title}</p>}</td>
              <td className="p-3">{row.workspace_name}</td><td className="p-3">{titleCase(row.kind)}</td>
              <td className="p-3">{row.task_priority ? titleCase(row.task_priority) : "—"}</td>
              <td className="p-3">{formatDate(row.created_at, "Africa/Johannesburg")}</td>
              <td className="p-3"><div className="flex flex-wrap gap-1">
                <button type="button" className={buttonClass} disabled={busyId === row.id} onClick={() => onAction(row, "open")}>Open</button>
                {!row.archived_at && <button type="button" className={buttonClass} disabled={busyId === row.id} onClick={() => onAction(row, row.read_at ? "unread" : "read")}>{row.read_at ? "Mark unread" : "Mark read"}</button>}
                {!row.archived_at && <button type="button" className={buttonClass} disabled={busyId === row.id || !allowArchive} title={!allowArchive ? "Requires prepared migration activation" : undefined} onClick={() => onAction(row, "archive")}>Archive</button>}
              </div></td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-slate-500">No notifications match these filters.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function TaskReminderRow({
  notification,
  busy,
  onAction,
}: {
  notification: GlobalTaskNotification;
  busy: boolean;
  onAction: (notification: GlobalTaskNotification, action: "open" | "read" | "unread" | "archive" | "snooze" | "stop" | "reenable", snoozeMinutes?: number) => void;
}) {
  const state = getReminderCategory(notification);
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase text-teal-800">{notification.workspace_name} · {titleCase(state)}</p><h2 className="mt-1 font-bold text-slate-950">{notification.title}</h2><p className="mt-1 text-sm text-slate-700">{notification.message}</p><p className="mt-1 text-xs text-slate-500">Task: {notification.task_title || "Unavailable"} · Due {notification.task_due_date || "not set"} · Received {formatDate(notification.created_at, "Africa/Johannesburg")}</p></div>
        {notification.read_at
          ? <Link className={buttonClass} href={taskHref(notification)}>Open task</Link>
          : <button type="button" className={buttonClass} disabled={busy} onClick={() => onAction(notification, "open")}>Open task</button>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {lifecycleEnabled && notification.read_at && notification.reminder_action === "pending" && <>
          {[15, 60, 300].map((minutes) => <button key={minutes} className={buttonClass} disabled={busy} onClick={() => onAction(notification, "snooze", minutes)}>Snooze {minutes < 60 ? `${minutes} minutes` : `${minutes / 60} hour${minutes > 60 ? "s" : ""}`}</button>)}
          <button className={buttonClass} disabled={busy} onClick={() => onAction(notification, "stop")}>Stop</button>
        </>}
        {lifecycleEnabled && notification.reminder_action === "stopped" && <button className={buttonClass} disabled={busy} onClick={() => onAction(notification, "reenable")}>Restart</button>}
      </div>
    </article>
  );
}

function taskHref(notification: { task_id: string; organisation_id: string }) {
  return `/client/work/tasks/${encodeURIComponent(notification.task_id)}?workspace=${encodeURIComponent(notification.organisation_id)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

function titleCase(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toLocaleUpperCase());
}

function formatDate(value: string, timeZone: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone }).format(date);
}

const fieldClass = "min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700";
