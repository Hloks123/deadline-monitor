import Link from "next/link";
import { clientBusinessToday } from "@/lib/clientWorkspaceSelectors";
import { globalDashboardSummary, type GlobalOperations } from "@/lib/globalOperationsSelectors";

export default function GlobalDashboard({ data }: { data: GlobalOperations }) {
  const today = clientBusinessToday();
  const summary = globalDashboardSummary(data.items, today);
  const prefix = data.complete ? "" : "Loaded ";
  const metrics = [
    [`${prefix}monitored records`, summary.records],
    [`${prefix}expiring within 14 days`, summary.expiring],
    [`${prefix}overdue records`, summary.overdue],
    [`${prefix}outstanding assigned tasks`, summary.tasks],
  ] as const;
  const failed = new Set(data.failedWorkspaces.map(({ workspaceId }) => workspaceId));

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(([label, count]) => (
          <section key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-600">{label}</h2>
            <p className="mt-2 text-3xl font-bold text-slate-950">{count}</p>
          </section>
        ))}
      </div>
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-bold text-slate-950">Workspaces</h2>
        <ul className="mt-3 divide-y divide-slate-100">
          {data.workspaces.map((workspace) => {
            const totals = globalDashboardSummary(data.items.filter((item) => item.workspaceId === workspace.id), today);
            return (
              <li key={workspace.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="font-semibold">{workspace.name || workspace.id}</span>
                {failed.has(workspace.id) ? <span className="text-amber-800">Data unavailable</span> : (
                  <span className="text-sm text-slate-600">{totals.records} records · {totals.tasks} outstanding assigned tasks</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      {([
        ["Overdue records", summary.overdueRecords],
        ["Expiring within 14 days", summary.expiringRecords],
        ["Outstanding assigned tasks", summary.outstandingTasks],
      ] as const).map(([label, records]) => (
        <section key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-lg font-bold text-slate-950">{label}{data.complete ? "" : " (loaded Workspaces)"}</h2>
          {records.length === 0 ? <p className="mt-3 text-sm text-slate-600">None in loaded data.</p> : (
            <ul className="mt-3 divide-y divide-slate-100">
              {records.map((item) => (
                <li key={item.identity} className="flex flex-wrap justify-between gap-2 py-3">
                  <Link href={item.href} className="font-semibold text-teal-700 underline underline-offset-2">{item.title}</Link>
                  <span className="text-sm text-slate-600">{item.workspaceName} · {item.date || "No deadline"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-bold text-slate-950">Upcoming deadlines{data.complete ? "" : " (loaded Workspaces)"}</h2>
        {summary.upcoming.length === 0 ? <p className="mt-3 text-sm text-slate-600">No upcoming deadlines in loaded data.</p> : (
          <ul className="mt-3 divide-y divide-slate-100">
            {summary.upcoming.map((item) => (
              <li key={item.identity} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <Link href={item.href} className="font-semibold text-teal-700 underline underline-offset-2">{item.title}</Link>
                <span className="text-sm text-slate-600">{item.workspaceName} · {item.itemType === "record" ? "Record expiry" : "Assigned task"} · {item.date}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
