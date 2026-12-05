"use client";

import { useEffect, useState } from "react";
import WorkspacesNavigationShell from "@/components/navigation/WorkspacesNavigationShell";
import { isGlobalOperations, type GlobalOperations } from "@/lib/globalOperationsSelectors";
import GlobalDashboard from "./GlobalDashboard";
import GlobalCalendar from "./GlobalCalendar";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: GlobalOperations };

export default function GlobalOperationsView({ view }: { view: "dashboard" | "calendar" }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let controller = new AbortController();
    async function load(current: AbortController) {
      try {
        const response = await fetch("/api/client/global-operations", {
          cache: "no-store",
          signal: current.signal,
        });
        if (!response.ok) {
          if (!current.signal.aborted) setState({
            status: "error",
            message: response.status === 401 || response.status === 403
              ? "You are not authorised to access Workspace operations."
              : `Workspace operations could not be loaded (HTTP ${response.status}).`,
          });
          return;
        }
        const data: unknown = await response.json();
        if (!isGlobalOperations(data)) throw new Error("Invalid aggregation response");
        if (!current.signal.aborted) setState({ status: "ready", data });
      } catch {
        if (!current.signal.aborted) setState({
          status: "error",
          message: "Workspace operations could not be loaded. Please try again.",
        });
      }
    }
    function refresh() {
      controller.abort();
      controller = new AbortController();
      setState({ status: "loading" });
      void load(controller);
    }
    void load(controller);
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); window.removeEventListener("focus", refresh); };
  }, []);

  return (
    <WorkspacesNavigationShell>
      <main className="mx-auto max-w-[1600px] space-y-5 p-4 sm:p-6">
        <header>
          <h1 className="text-2xl font-bold text-slate-950">Global {view === "dashboard" ? "Dashboard" : "Calendar"}</h1>
          <p className="mt-1 text-sm text-slate-600">Across your authorised Workspaces</p>
        </header>
        {state.status === "loading" && <p role="status">Loading Workspace operations...</p>}
        {state.status === "error" && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{state.message}</p>}
        {state.status === "ready" && (
          <>
            {!state.data.complete && (
              <section role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
                <p className="font-bold">Incomplete data: totals and events include only Workspaces that loaded successfully.</p>
                <p>Unavailable: {state.data.failedWorkspaces.map((failure) => failure.workspaceName || failure.workspaceId).join(", ")}.</p>
              </section>
            )}
            {view === "dashboard" ? <GlobalDashboard data={state.data} /> : <GlobalCalendar data={state.data} />}
          </>
        )}
      </main>
    </WorkspacesNavigationShell>
  );
}
