"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import ClientTaskReminderPreferences from "@/components/client/ClientTaskReminderPreferences";
import WorkspacesNavigationShell from "@/components/navigation/WorkspacesNavigationShell";
import {
  loadGlobalSettingsBootstrap,
  type GlobalSettingsAccess,
  type GlobalSettingsWorkspace,
} from "@/lib/globalSettingsBootstrap";
import {
  defaultPersonalSettings,
  readPersonalSettings,
  writePersonalSettings,
  type PersonalSettings,
} from "@/lib/globalSettingsStore";
import { playGentleNotificationTone } from "@/lib/gentleNotificationTone";

const workspaceRemindersEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED === "true";
export default function GlobalSettingsView() {
  const [access, setAccess] = useState<GlobalSettingsAccess | null>(null);
  const [workspaces, setWorkspaces] = useState<GlobalSettingsWorkspace[]>([]);
  const [selectedWorkspace, setSelectedWorkspace] = useState("");
  const [settings, setSettings] = useState<PersonalSettings>(defaultPersonalSettings);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [workspaceError, setWorkspaceError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await loadGlobalSettingsBootstrap(fetch);
        if (!active) return;
        setAccess(result.access);
        setWorkspaces(result.workspaces);
        setSelectedWorkspace(result.workspaces[0]?.id ?? "");
        setWorkspaceError(result.workspaceError);
        setSettings(readPersonalSettings(window.localStorage, result.access.userId));
        setStatus("ready");
      } catch (loadError) {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : "Personal settings could not be loaded.");
        setStatus("error");
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  function saveSettings() {
    if (!access) return;
    setError("");
    setSaved(false);
    try {
      writePersonalSettings(window.localStorage, access.userId, settings);
      setSaved(true);
    } catch {
      setError("Personal settings could not be saved in this browser.");
    }
  }

  const managerWorkspace = workspaces.find(({ id }) =>
    access?.memberships.some((membership) =>
      membership.organisationId === id && membership.role === "client_administrator",
    ),
  );
  const accountHref = access?.memberships.some((membership) =>
    membership.role === "client_user" || membership.role === "client_administrator",
  ) ? "/client/account" : "/account";

  return (
    <WorkspacesNavigationShell>
      <main className="mx-auto max-w-[1200px] space-y-5 p-4 sm:p-6">
        <header>
          <p className="text-sm font-semibold text-teal-800">Global</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-950">Settings</h1>
          <p className="mt-1 text-sm text-slate-600">Manage personal preferences across your authorised Workspaces.</p>
        </header>

        {status === "loading" && <p role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">Loading settings…</p>}
        {status === "error" && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
        {status === "ready" && (
          <>
            {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div>
                <h2 className="text-lg font-semibold text-slate-950">Personal preferences</h2>
                <p className="mt-1 text-sm text-slate-600">These display preferences are saved in this browser for your signed-in account. Reminder timing is saved securely per Workspace below.</p>
              </div>
              <label className="flex items-start gap-3 text-sm text-slate-700">
                <input type="checkbox" checked={settings.notificationSound}
                  onChange={(event) => { setSaved(false); setSettings((current) => ({ ...current, notificationSound: event.target.checked })); }}
                  className="mt-1" />
                <span><span className="font-semibold">Enable optional notification sounds</span><span className="block text-xs text-slate-500">A short, gentle tone plays when a new reminder appears in the Global Reminders inbox.</span></span>
              </label>
              <label className="block max-w-sm text-sm font-medium text-slate-700">
                Time zone for display
                <input value={settings.timezone} maxLength={100}
                  onChange={(event) => { setSaved(false); setSettings((current) => ({ ...current, timezone: event.target.value })); }}
                  className="mt-1 block min-h-10 w-full rounded-md border border-slate-300 px-3" />
              </label>
              <button type="button" onClick={() => {
                setError("");
                void playGentleNotificationTone().then(
                  () => setSaved(false),
                  (soundError: unknown) => setError(
                    soundError instanceof Error ? soundError.message : "Notification sound could not be played.",
                  ),
                );
              }}
                className="min-h-9 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                Test gentle notification sound
              </button>
              <label className="flex items-center gap-3 text-sm text-slate-700">
                <input type="checkbox" checked={settings.compactDisplay}
                  onChange={(event) => { setSaved(false); setSettings((current) => ({ ...current, compactDisplay: event.target.checked })); }} />
                Use compact display where supported
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={saveSettings}
                  className="min-h-10 rounded-md bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800">
                  Save personal preferences
                </button>
                {saved && <p role="status" className="text-sm text-emerald-800">Personal preferences saved in this browser.</p>}
              </div>
            </section>

            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div>
                <h2 className="text-lg font-semibold text-slate-950">Workspace reminder preferences</h2>
                <p className="mt-1 text-sm text-slate-600">Reminder settings are private to your account and the selected Workspace.</p>
              </div>
              {workspaceError ? (
                <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{workspaceError}</p>
              ) : workspaces.length > 0 ? (
                <>
                  <label className="block max-w-xl text-sm font-medium text-slate-700">
                    Workspace
                    <select value={selectedWorkspace} onChange={(event) => setSelectedWorkspace(event.target.value)}
                      className="mt-1 block min-h-10 w-full rounded-md border border-slate-300 bg-white px-3">
                      {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
                    </select>
                  </label>
                  {selectedWorkspace && workspaceRemindersEnabled
                    ? <ClientTaskReminderPreferences key={selectedWorkspace} workspaceId={selectedWorkspace} />
                    : <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Workspace reminder preferences are unavailable until server-backed task capabilities are verified and enabled.</p>}
                </>
              ) : (
                <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                  Workspace reminder preferences are available only for client Workspaces with verified task capabilities.
                </p>
              )}
            </section>

            <section className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-5">
              <Link href={accountHref} className="inline-flex min-h-10 items-center rounded-md border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                Account preferences
              </Link>
              {managerWorkspace && (
                <Link href={`/client/team?workspace=${encodeURIComponent(managerWorkspace.id)}`}
                  className="inline-flex min-h-10 items-center rounded-md border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                  Workspace administration
                </Link>
              )}
              {access?.platformRoles.some((role) => role === "main_consultant" || role === "administrator") && (
                <Link href="/settings" className="inline-flex min-h-10 items-center rounded-md border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                  Platform administration
                </Link>
              )}
            </section>
          </>
        )}
      </main>
    </WorkspacesNavigationShell>
  );
}
