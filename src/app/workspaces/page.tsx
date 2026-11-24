"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type WorkspaceListItem = {
  id: string;
  name: string;
  roleLabel: "Workspace Manager" | "Workspace Member";
  statusLabel: "Active";
  canOpen: boolean;
};

type PageState =
  | { status: "loading" }
  | { status: "error"; message: string; unauthenticated: boolean }
  | { status: "ready"; workspaces: WorkspaceListItem[] };

export default function WorkspacesPage() {
  const [pageState, setPageState] = useState<PageState>({ status: "loading" });

  useEffect(() => {
    let active = true;

    async function loadWorkspaces() {
      try {
        const response = await fetch("/api/workspaces", { cache: "no-store" });
        const result: unknown = await response.json();
        if (!active) return;

        if (!response.ok || !isWorkspaceListResponse(result)) {
          setPageState({
            status: "error",
            message:
              response.status === 401
                ? "Sign in to view your Workspaces."
                : "We could not verify your Workspace access. Please try again.",
            unauthenticated: response.status === 401,
          });
          return;
        }

        setPageState({ status: "ready", workspaces: result.workspaces });
      } catch {
        if (active) {
          setPageState({
            status: "error",
            message: "We could not load your Workspaces. Check your connection and try again.",
            unauthenticated: false,
          });
        }
      }
    }

    void loadWorkspaces();
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-6">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-teal-800">
              Deadline Monitor
            </p>
            <h1 className="mt-1 text-3xl font-bold">Workspaces</h1>
          </div>
          {pageState.status === "error" && pageState.unauthenticated && (
            <Link href="/login" className="font-semibold text-teal-800 underline">
              Sign in
            </Link>
          )}
        </div>
      </header>

      <section className="mx-auto max-w-5xl space-y-5 px-5 py-8">
        <p className="text-slate-600">
          Workspaces assigned to your account.
        </p>

        {pageState.status === "loading" && (
          <p role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">
            Loading your Workspaces…
          </p>
        )}

        {pageState.status === "error" && (
          <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
            {pageState.message}
          </p>
        )}

        {pageState.status === "ready" && pageState.workspaces.length === 0 && (
          <p className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-600">
            No Workspaces are currently assigned to your account.
          </p>
        )}

        {pageState.status === "ready" && pageState.workspaces.length > 0 && (
          <ul className="space-y-3">
            {pageState.workspaces.map((workspace) => (
              <li
                key={workspace.id}
                className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <h2 className="text-lg font-bold">{workspace.name}</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    {workspace.roleLabel} · {workspace.statusLabel}
                  </p>
                </div>
                {workspace.canOpen ? (
                  <Link
                    href="/client/dashboard"
                    className="inline-flex min-h-11 items-center justify-center rounded-lg bg-teal-700 px-5 font-semibold text-white hover:bg-teal-800"
                  >
                    Open Workspace
                  </Link>
                ) : (
                  <p className="max-w-sm text-sm text-slate-500">
                    Opening a selected Workspace is not available in the current experience yet.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

function isWorkspaceListResponse(value: unknown): value is {
  workspaces: WorkspaceListItem[];
} {
  if (!value || typeof value !== "object" || !("workspaces" in value)) return false;
  const workspaces = value.workspaces;
  return Array.isArray(workspaces) && workspaces.every((workspace) =>
    Boolean(
      workspace &&
        typeof workspace === "object" &&
        "id" in workspace &&
        typeof workspace.id === "string" &&
        "name" in workspace &&
        typeof workspace.name === "string" &&
        "roleLabel" in workspace &&
        (workspace.roleLabel === "Workspace Manager" ||
          workspace.roleLabel === "Workspace Member") &&
        "statusLabel" in workspace &&
        workspace.statusLabel === "Active" &&
        "canOpen" in workspace &&
        typeof workspace.canOpen === "boolean",
    ),
  );
}
