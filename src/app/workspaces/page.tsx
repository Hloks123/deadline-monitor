"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  getWorkspaceTypeLabel,
  isWorkspaceType,
  type WorkspaceType,
  type WorkspaceTypeLabel,
} from "@/lib/workspaceTypes";
import { searchOperationalWorkspaces } from "@/lib/operationalWorkspaces";
import WorkspacesNavigationShell from "@/components/navigation/WorkspacesNavigationShell";

type WorkspaceListItem = {
  id: string;
  name: string;
  workspaceType: WorkspaceType;
  workspaceTypeLabel: WorkspaceTypeLabel;
  roleLabel: "Workspace Manager" | "Workspace Member";
  role: "assistant_consultant" | "client_administrator" | "client_user";
  statusLabel: "Active";
  canOpen: boolean;
  summary: {
    activeUsers: number | null;
    monitoredRecords: number | null;
  };
};

type PageState =
  | { status: "loading" }
  | { status: "error"; message: string; unauthenticated: boolean }
  | { status: "ready"; workspaces: WorkspaceListItem[] };

export default function WorkspacesPage() {
  const [pageState, setPageState] = useState<PageState>({ status: "loading" });
  const [search, setSearch] = useState("");
const [showCreateWorkspace, setShowCreateWorkspace] = useState(false);
const [workspaceName, setWorkspaceName] = useState("");
const [workspaceType, setWorkspaceType] = useState<WorkspaceType>("company");
const [registrationNumber, setRegistrationNumber] = useState("");
const [creatingWorkspace, setCreatingWorkspace] = useState(false);
const [createError, setCreateError] = useState("");
const [userSearch, setUserSearch] = useState("");
const [userSearchResults, setUserSearchResults] = useState<
  Array<{
    id: string;
    name: string;
    email: string;
  }>
>([]);
const [searchingUsers, setSearchingUsers] = useState(false);

const [selectedUsers, setSelectedUsers] = useState<
  Array<{
    id: string;
    name: string;
    email: string;
    role: "client_administrator" | "client_user";
  }>
>([]);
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
  async function searchActiveUsers() {
  const term = userSearch.trim();

  if (term.length < 2 || searchingUsers) {
    setUserSearchResults([]);
    return;
  }

  setSearchingUsers(true);
  setCreateError("");

  try {
    const response = await fetch(
      `/api/workspaces/users?search=${encodeURIComponent(term)}`,
      {
        cache: "no-store",
      },
    );

    const result: unknown = await response.json();

    if (
      !response.ok ||
      !result ||
      typeof result !== "object" ||
      !("users" in result) ||
      !Array.isArray(result.users)
    ) {
      setUserSearchResults([]);
      setCreateError("We could not search active users.");
      return;
    }

    const users = result.users.flatMap((candidate) => {
      if (
        !candidate ||
        typeof candidate !== "object" ||
        !("id" in candidate) ||
        typeof candidate.id !== "string" ||
        !("name" in candidate) ||
        typeof candidate.name !== "string" ||
        !("email" in candidate) ||
        typeof candidate.email !== "string"
      ) {
        return [];
      }

      return [
        {
          id: candidate.id,
          name: candidate.name,
          email: candidate.email,
        },
      ];
    });

    setUserSearchResults(
      users.filter(
        (candidate) =>
          !selectedUsers.some(
            (selectedUser) => selectedUser.id === candidate.id,
          ),
      ),
    );
  } catch {
    setUserSearchResults([]);
    setCreateError(
      "We could not search active users. Check your connection and try again.",
    );
  } finally {
    setSearchingUsers(false);
  }
}
async function createWorkspace() {
  if (!workspaceName.trim() || creatingWorkspace) return;

  setCreatingWorkspace(true);
  setCreateError("");

  try {
    const response = await fetch("/api/workspaces", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: workspaceName.trim(),
        workspaceType,
        registrationNumber: registrationNumber.trim(),
      }),
    });

    const result: unknown = await response.json();

    if (!response.ok) {
      const message =
        result &&
        typeof result === "object" &&
        "error" in result &&
        typeof result.error === "string"
          ? result.error
          : "We could not create the Workspace.";

      setCreateError(message);
      return;
    }

    setWorkspaceName("");
    setWorkspaceType("company");
    setRegistrationNumber("");
    setShowCreateWorkspace(false);

    const refreshResponse = await fetch("/api/workspaces", {
      cache: "no-store",
    });

    const refreshResult: unknown = await refreshResponse.json();

    if (
      refreshResponse.ok &&
      isWorkspaceListResponse(refreshResult)
    ) {
      setPageState({
        status: "ready",
        workspaces: refreshResult.workspaces,
      });
    }
  } catch {
    setCreateError(
      "We could not create the Workspace. Check your connection and try again.",
    );
  } finally {
    setCreatingWorkspace(false);
  }
}
  const searchResult =
    pageState.status === "ready"
      ? searchOperationalWorkspaces(pageState.workspaces, search)
      : null;

  const content = (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-slate-900 text-white">
  <div className="mx-auto flex max-w-5xl flex-col gap-4 px-5 py-7 sm:flex-row sm:items-center sm:justify-between">
    <div>
      <p className="text-sm font-semibold uppercase tracking-wide text-teal-300">
        Deadline Monitor
      </p>

      <h1 className="mt-1 text-3xl font-bold">
        Workspaces
      </h1>

      <p className="mt-2 text-sm text-slate-300">
        Create and manage the Workspaces you use in Deadline Monitor.
      </p>
    </div>

    {pageState.status === "ready" && (
      <button
        type="button"
        onClick={() => setShowCreateWorkspace(true)}
        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-teal-500 px-5 font-semibold text-white transition hover:bg-teal-400"
      >
        + New Workspace
      </button>
    )}

    {pageState.status === "error" && pageState.unauthenticated && (
      <Link
        href="/login"
        className="font-semibold text-teal-300 underline"
      >
        Sign in
      </Link>
    )}
  </div>
</header>

      <section className="mx-auto max-w-5xl space-y-5 px-5 py-8">
      {showCreateWorkspace && (
  <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
    <div className="flex items-start justify-between gap-4">
      <div>
        <h2 className="text-xl font-bold text-slate-900">
          New Workspace
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Create a separate area for a company, client, project or other work.
        </p>
      </div>

      <button
        type="button"
        onClick={() => {
          setShowCreateWorkspace(false);
          setCreateError("");
        }}
        className="text-sm font-semibold text-slate-600 hover:text-slate-900"
      >
        Cancel
      </button>
    </div>

    <div className="mt-6 grid gap-4 sm:grid-cols-2">
      <label className="block text-sm font-semibold text-slate-700">
        Workspace name
        <input
          type="text"
          value={workspaceName}
          onChange={(event) => setWorkspaceName(event.target.value)}
          placeholder="Example: TNM Cargo"
          maxLength={200}
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 font-normal text-slate-900"
        />
      </label>

      <label className="block text-sm font-semibold text-slate-700">
        Workspace type
        <select
          value={workspaceType}
          onChange={(event) =>
            setWorkspaceType(event.target.value as WorkspaceType)
          }
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 font-normal text-slate-900"
        >
          <option value="company">Company</option>
          <option value="department">Department</option>
          <option value="client">Client</option>
          <option value="project">Project</option>
          <option value="property">Property / Portfolio</option>
          <option value="fleet">Fleet / Assets</option>
          <option value="personal">Personal Administration</option>
          <option value="other">Other</option>
        </select>
      </label>

      <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
        Registration number
        <span className="ml-1 font-normal text-slate-500">
          (optional)
        </span>
        <input
          type="text"
          value={registrationNumber}
          onChange={(event) => setRegistrationNumber(event.target.value)}
          placeholder="Leave blank if not applicable"
          className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 font-normal text-slate-900"
        />
      </label>
    </div>

    {createError && (
      <p
        role="alert"
        className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
      >
        {createError}
      </p>
    )}

    <div className="mt-6 flex justify-end">
      <button
        type="button"
        onClick={() => void createWorkspace()}
        disabled={creatingWorkspace || !workspaceName.trim()}
        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-teal-700 px-5 font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {creatingWorkspace ? "Creating..." : "Create Workspace"}
      </button>
    </div>
  </div>
)}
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

        {pageState.status === "ready" && searchResult?.emptyState === "no-authorised-workspaces" && (
          <p className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-600">
            No Workspaces are currently assigned to your account.
          </p>
        )}

        {pageState.status === "ready" && searchResult?.emptyState !== "no-authorised-workspaces" && (
          <div className="space-y-4">
            <label className="block text-sm font-semibold text-slate-700">
              Search Workspaces
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Workspace name or type"
                className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 font-normal text-slate-900"
              />
            </label>

            {searchResult?.emptyState === "no-search-results" ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
                <h2 className="font-semibold text-slate-900">No Workspaces found</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Try another Workspace name or type.
                </p>
              </div>
            ) : (
              <ul className="space-y-3">
                {searchResult?.workspaces.map((workspace) => (
                  <li
                    key={workspace.id}
                    className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold">{workspace.name}</h2>
                        <span className="inline-flex rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-900">
                          {workspace.workspaceTypeLabel}
                        </span>
                      </div>
                      <p className="text-sm text-slate-600">
                        {workspace.roleLabel} · {workspace.statusLabel}
                      </p>
                      <p className="text-sm text-slate-600">
                        Users: {workspace.summary.activeUsers ?? "—"} · Records:{" "}
                        {workspace.summary.monitoredRecords ?? "—"}
                      </p>
                    </div>
                    {workspace.role === "assistant_consultant" ? (
                      <Link
                        href={`/monitored-records?workspace=${encodeURIComponent(workspace.id)}`}
                        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-teal-700 px-5 font-semibold text-white hover:bg-teal-800"
                      >
                        View Monitored Records
                      </Link>
                    ) : workspace.canOpen ? (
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
          </div>
        )}
      </section>
    </main>
  );
  return pageState.status === "error" && pageState.unauthenticated
    ? content
    : <WorkspacesNavigationShell>{content}</WorkspacesNavigationShell>;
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
        "workspaceType" in workspace &&
        isWorkspaceType(workspace.workspaceType) &&
        "workspaceTypeLabel" in workspace &&
        getWorkspaceTypeLabel(workspace.workspaceType) ===
          workspace.workspaceTypeLabel &&
        "roleLabel" in workspace &&
        (workspace.roleLabel === "Workspace Manager" ||
          workspace.roleLabel === "Workspace Member") &&
        "statusLabel" in workspace &&
        workspace.statusLabel === "Active" &&
        "canOpen" in workspace &&
        typeof workspace.canOpen === "boolean" &&
        "summary" in workspace &&
        isWorkspaceSummary(workspace.summary),
    ),
  );
}

function isWorkspaceSummary(value: unknown): value is WorkspaceListItem["summary"] {
  if (!value || typeof value !== "object" || !("activeUsers" in value) || !("monitoredRecords" in value)) {
    return false;
  }
  const isCount = (count: unknown) =>
    count === null ||
    (typeof count === "number" && Number.isSafeInteger(count) && count >= 0);
  return isCount(value.activeUsers) && isCount(value.monitoredRecords);
}
