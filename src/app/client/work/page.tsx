"use client";
import ClientTaskForm from "@/components/client/work/ClientTaskForm";
import { Suspense, useEffect, useRef, useState } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import ClientTasksView from "@/components/client/work/ClientTasksView";
import ClientChecklistsView from "@/components/client/work/ClientChecklistsView";
import ClientRecurringView from "@/components/client/work/ClientRecurringView";
import ClientCompletedView from "@/components/client/work/ClientCompletedView";
import ClientAssignedTasks from "@/components/client/work/ClientAssignedTasks";
import useClientWorkspaceData from "@/components/client/useClientWorkspaceData";
import useWorkspaceHref from "@/components/client/useWorkspaceHref";
import Link from "next/link";

type WorkTab =
  | "tasks"
  | "checklists"
  | "recurring"
  | "completed";

const tabs: Array<{
  id: WorkTab;
  label: string;
}> = [
  {
    id: "tasks",
    label: "Tasks",
  },
  {
    id: "checklists",
    label: "Checklists",
  },
  {
    id: "recurring",
    label: "Recurring",
  },
  {
    id: "completed",
    label: "Completed",
  },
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
  const { role } = useClientWorkspaceData();
  const workspaceHref = useWorkspaceHref();
  const [activeTab, setActiveTab] =
    useState<WorkTab>("tasks");
const [
  showTaskForm,
  setShowTaskForm,
] = useState(false);
  const [
    checklistCreateSignal,
    setChecklistCreateSignal,
  ] = useState(0);

  return (
    <ClientWorkspaceShell title="My Work">
      <div className="space-y-6 p-6 lg:p-8">
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="text-2xl font-bold text-slate-950">
                My Work
              </h2>

              <p className="mt-2 text-slate-600">
                Manage tasks, checklists and recurring
                work in one place.
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              {role === "client_administrator" && <Link href={workspaceHref("/client/work/assignments")} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold hover:bg-slate-50">Company Task Assignments</Link>}
              <button
  type="button"
  aria-expanded={showTaskForm}
  onClick={() => {
    setActiveTab("tasks");
    setShowTaskForm(
      (current) => !current
    );
  }}
  className="min-h-11 cursor-pointer rounded-lg bg-teal-700 px-5 py-2.5 font-semibold text-white transition-colors hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2"
>
  + New Task
</button>

              <details>
              <summary className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50">More</summary>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("checklists");

                  setChecklistCreateSignal(
                    (current) => current + 1
                  );
                }}
                className="min-h-11 cursor-pointer rounded-lg border border-slate-300 bg-white px-5 py-2.5 font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2"
              >
                + New Checklist
              </button>
              </details>
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div
            role="tablist"
            aria-label="My Work sections"
            className="flex overflow-x-auto border-b border-slate-200 px-4"
          >
            {tabs.map((tab) => {
              const isActive =
                activeTab === tab.id;

              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() =>
                    setActiveTab(tab.id)
                  }

                  className={`min-h-14 shrink-0 cursor-pointer border-b-2 px-5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500 ${
                    isActive
                      ? "border-teal-600 text-teal-700"
                      : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-900"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div
            role="tabpanel"
            className="min-h-[260px] p-6"
          >
            {activeTab === "tasks" && (
  <div className="space-y-5">
    <ClientAssignedTasks mode="inbox" />
    <ClientTasksView />
  </div>
)}

            {activeTab === "checklists" && (
              <ClientChecklistsView
                createSignal={
                  checklistCreateSignal
                }
              />
            )}

            {activeTab === "recurring" && (
              <ClientRecurringView />
            )}

            {activeTab === "completed" && (
              <ClientCompletedView />
            )}
          </div>
        </section>
      </div>
      {showTaskForm && <NewTaskDialog onClose={() => setShowTaskForm(false)} />}
    </ClientWorkspaceShell>
  );
}

export default function ClientWorkPage() {
  return <Suspense fallback={<p role="status">Loading My Work…</p>}><ClientWorkContent /></Suspense>;
}