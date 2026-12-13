"use client";
import ClientTaskForm from "@/components/client/work/ClientTaskForm";
import { Suspense, useEffect, useRef, useState } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import ClientTasksView from "@/components/client/work/ClientTasksView";
import ClientRecurringView from "@/components/client/work/ClientRecurringView";
import ClientCompletedView from "@/components/client/work/ClientCompletedView";
import ClientAssignedTasks from "@/components/client/work/ClientAssignedTasks";
import useClientWorkspaceData, { CLIENT_ASSIGNED_TASKS_UPDATED_EVENT } from "@/components/client/useClientWorkspaceData";
import useWorkspaceHref from "@/components/client/useWorkspaceHref";
import ServerBackedMyWorkView from "@/components/client/work/ServerBackedMyWorkView";
import LegacyWorkInventoryNotice from "@/components/client/work/LegacyWorkInventoryNotice";
import { isServerBackedMyWorkEnabled } from "@/lib/serverBackedMyWorkApi";
import Link from "next/link";

type WorkTab =
  | "dashboard"
  | "tasks"
  | "assigned"
  | "available"
  | "created"
  | "recurring"
  | "completed";

const tabs: Array<{
  id: WorkTab;
  label: string;
}> = [
  { id: "dashboard", label: "My Dashboard" },
  { id: "tasks", label: "My Tasks" },
  { id: "assigned", label: "Assigned Tasks" },
  { id: "available", label: "Available Tasks" },
  { id: "created", label: "Tasks I Created" },
  { id: "recurring", label: "Recurring Tasks" },
  { id: "completed", label: "Completed Tasks" },
];

function NewTaskDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="dm-explorer-dialog" aria-label="New task" onCancel={(event) => {
    event.preventDefault(); onClose();
  }}>
    <header className="dm-dialog-header"><h2>New Task</h2>
      <button type="button" aria-label="Close New Task" title="Close" onClick={onClose}>×</button></header>
    <div className="dm-dialog-body"><ClientTaskForm onCreated={onClose} onCancel={onClose} /></div>
  </dialog>;
}

function ClientWorkContent() {
  const serverBackedEnabled = isServerBackedMyWorkEnabled();
  const {
    ready,
    role,
    authOrganisationId,
    userId,
    assignedTasks,
    error: workspaceError,
  } = useClientWorkspaceData({
    includePrototypeWork: !serverBackedEnabled,
  });
  const workspaceHref = useWorkspaceHref();
  const [activeTab, setActiveTab] =
    useState<WorkTab>("dashboard");
  const [today, setToday] = useState("");
  const [showTaskForm, setShowTaskForm] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (new URLSearchParams(window.location.search).has("task")) {
        setActiveTab("tasks");
      }
      const now = new Date();
      setToday(now.toISOString().slice(0, 10));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const myTasks = assignedTasks.filter((task) => task.assigned_to === userId);
  const availableCount = myTasks.filter((task) => task.status === "pending_acceptance").length;
  const dueSoonCount = myTasks.filter((task) =>
    task.due_date &&
    today !== "" &&
    task.due_date >= today &&
    task.due_date <= new Date(new Date(`${today}T00:00:00Z`).getTime() + 7 * 86400000).toISOString().slice(0, 10) &&
    !["completed", "cancelled", "rejected"].includes(task.status),
  ).length;
  const completedCount = myTasks.filter((task) => task.status === "completed").length;

  return (
    <ClientWorkspaceShell title="My Work">
      <div className="dm-documents-page">
        {serverBackedEnabled && <LegacyWorkInventoryNotice ready={ready} workspaceId={authOrganisationId} />}
        {!serverBackedEnabled && (
          <p role="status" className="dm-documents-status">
            Server-backed My Work is disabled pending Development schema verification. Existing browser work remains available and is not being migrated.
          </p>
        )}

        <section className="dm-explorer dm-work-explorer" aria-label="My Work explorer">
          <div className="dm-explorer-toolbar" role="toolbar" aria-label="My Work toolbar">
            {role === "client_administrator" && <Link href={workspaceHref("/client/work/assignments")} className="dm-toolbar-button">Company Task Assignments</Link>}
            {serverBackedEnabled ? (
              role === "client_administrator" && <button type="button" className="dm-toolbar-button" onClick={() => setActiveTab("recurring")}>＋ New Schedule</button>
            ) : (
              role === "client_administrator" && <button type="button" className="dm-toolbar-button" aria-expanded={showTaskForm} onClick={() => {
                setActiveTab("tasks");
                setShowTaskForm((current) => !current);
              }}>＋ New Task</button>
            )}
            <button type="button" className="dm-toolbar-button dm-toolbar-refresh" onClick={() => window.dispatchEvent(new Event(CLIENT_ASSIGNED_TASKS_UPDATED_EVENT))}>Refresh</button>
          </div>
          <div className="dm-explorer-location">
            <nav className="dm-breadcrumbs" aria-label="My Work location">
              <span>My Work</span><span aria-hidden="true">›</span><span aria-current="page">{tabs.find((tab) => tab.id === activeTab)?.label}</span>
            </nav>
          </div>
          <div className="dm-explorer-body">
            <nav aria-label="My Work navigation" className="dm-explorer-sidebar dm-work-navigation">
              <button type="button" className={`dm-tree-item ${activeTab === "dashboard" ? "is-active" : ""}`} aria-current={activeTab === "dashboard" ? "page" : undefined} onClick={() => setActiveTab("dashboard")}>▣ My Dashboard</button>
              <Link href={workspaceHref("/client/work-tracker")} className="dm-tree-item">▸ Work Tracker</Link>
              {tabs.filter((tab) => tab.id !== "dashboard").map((tab) => (
                <button key={tab.id} type="button" className={`dm-tree-item ${activeTab === tab.id ? "is-active" : ""}`} aria-current={activeTab === tab.id ? "page" : undefined} onClick={() => setActiveTab(tab.id)}>▸ {tab.label}</button>
              ))}
            </nav>

            <main className="dm-explorer-content" aria-label={`${tabs.find((tab) => tab.id === activeTab)?.label ?? "My Work"} contents`} tabIndex={0}>
              {activeTab === "dashboard" && (
                <section aria-label="My Work dashboard" className="space-y-4">
                  <div>
                    <h2 className="dm-section-heading">My Dashboard</h2>
                    <p className="dm-supporting-text">A quick view of your current workload.</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {[
                      ["Open tasks", myTasks.filter((task) => !["completed", "cancelled", "rejected"].includes(task.status)).length, "tasks"],
                      ["Available to accept", availableCount, "available"],
                      ["Due in 7 days", dueSoonCount, "tasks"],
                      ["Completed", completedCount, "completed"],
                    ].map(([label, count, tab]) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setActiveTab(tab as WorkTab)}
                        className="dm-explorer-item rounded p-4 text-left"
                      >
                        <span className="block text-sm font-medium text-slate-600">{label}</span>
                        <span className="mt-2 block text-3xl font-bold text-slate-950">{count}</span>
                      </button>
                    ))}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button type="button" onClick={() => setActiveTab("recurring")} className="dm-explorer-item rounded p-4 text-left">
                      <strong className="block text-slate-900">Recurring work</strong>
                      <span className="mt-1 block text-sm text-slate-600">Review schedules and generated occurrences.</span>
                    </button>
                    <Link href={workspaceHref("/client/work-tracker")} className="dm-explorer-item rounded p-4 text-left">
                      <strong className="block text-slate-900">Work Tracker</strong>
                      <span className="mt-1 block text-sm text-slate-600">Open the Workspace action register and summary dashboard.</span>
                    </Link>
                  </div>
                </section>
              )}
              {activeTab === "tasks" && (
                <div className="space-y-5">
                  {serverBackedEnabled && <ServerBackedMyWorkView
                    key={authOrganisationId}
                    enabled
                    tab="tasks"
                    workspaceId={authOrganisationId}
                    workspaceReady={ready}
                    workspaceError={workspaceError}
                    role={role}
                  />}
                  {!serverBackedEnabled && <ClientTasksView includeAssignedTasks={false} />}
                </div>
              )}
              {activeTab === "assigned" && <ClientAssignedTasks key={`${authOrganisationId}:assigned`} mode="inbox" includePrototypeWork={!serverBackedEnabled} />}
              {activeTab === "available" && <ClientAssignedTasks
                key={`${authOrganisationId}:available`}
                mode="inbox"
                includePrototypeWork={!serverBackedEnabled}
                initialStatusFilter="pending_acceptance"
              />}
              {activeTab === "created" && (role === "client_administrator"
                ? <ClientAssignedTasks mode="manager" includePrototypeWork={!serverBackedEnabled} />
                : <p role="status" className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Task creation and assignment are available to Workspace Managers.</p>)}
              {activeTab === "recurring" && (serverBackedEnabled
                ? <ServerBackedMyWorkView key={`${authOrganisationId}:recurring`} enabled tab="recurring" workspaceId={authOrganisationId} workspaceReady={ready} workspaceError={workspaceError} role={role} />
                : <ClientRecurringView />)}
              {activeTab === "completed" && (serverBackedEnabled
                ? <ServerBackedMyWorkView key={`${authOrganisationId}:completed`} enabled tab="completed" workspaceId={authOrganisationId} workspaceReady={ready} workspaceError={workspaceError} role={role} />
                : <ClientCompletedView />)}
            </main>
          </div>
        </section>
      </div>
      {!serverBackedEnabled && showTaskForm && (
        <NewTaskDialog onClose={() => setShowTaskForm(false)} />
      )}
    </ClientWorkspaceShell>
  );
}

export default function ClientWorkPage() {
  return <Suspense fallback={<p role="status">Loading My Work…</p>}><ClientWorkContent /></Suspense>;
}