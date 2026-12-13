"use client";

import { useCallback, useEffect, useState } from "react";
import AccountSecurityPanel from "@/components/account/AccountSecurityPanel";
import WorkspacesNavigationShell from "@/components/navigation/WorkspacesNavigationShell";

type Workspace = { id: string; name: string; type: string; role: string };
type Assignment = {
  workspaceId: string;
  workspaceName: string;
  role: string;
  active: boolean;
  createdAt: string;
};
type Member = {
  id: string;
  name: string;
  email: string;
  active: boolean;
  assignments: Assignment[];
};
type Invitation = {
  id: string;
  userId: string;
  name: string;
  email: string;
  workspaceId: string;
  workspaceName: string;
  role: string;
  status: string;
  createdAt: string;
};
type SearchUser = { id: string; name: string; email: string };
type GlobalAccountsData = {
  role: "manager" | "member";
  user: { id: string; name: string; email: string; active: boolean };
  workspaces: Workspace[];
  members: Member[];
  invitations: Invitation[];
  searchResults: SearchUser[];
};
type Tab = "My Profile" | "Users" | "Invitations" | "Workspace Access" | "Security";
type AssignmentRole = "client_administrator" | "client_user";

const tabs: Tab[] = ["My Profile", "Users", "Invitations", "Workspace Access", "Security"];
const buttonClass = "inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 disabled:cursor-not-allowed disabled:opacity-50";
const fieldClass = "min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700";

export default function GlobalAccountsView() {
  const [data, setData] = useState<GlobalAccountsData | null>(null);
  const [tab, setTab] = useState<Tab>("My Profile");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showAddUser, setShowAddUser] = useState(false);
  const [search, setSearch] = useState("");
  const [loadedSearch, setLoadedSearch] = useState("");
  const [selectedUserId, setSelectedUserId] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [selectedWorkspaceIds, setSelectedWorkspaceIds] = useState<string[]>([]);
  const [rolesByWorkspace, setRolesByWorkspace] = useState<Record<string, AssignmentRole>>({});

  const load = useCallback(async (query = "") => {
    try {
      const suffix = query ? `?search=${encodeURIComponent(query)}` : "";
      const response = await fetch(`/api/client/global-accounts${suffix}`, { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok || !isGlobalAccountsData(result)) {
        throw new Error(errorFrom(result, "Global Accounts could not be loaded."));
      }
      setData(result);
      if (query) setLoadedSearch(query.trim());
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Global Accounts could not be loaded.");
      if (query) setLoadedSearch("");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const query = search.trim();
    if (query.length < 2) return;
    const timer = window.setTimeout(() => void load(query), 250);
    return () => window.clearTimeout(timer);
  }, [data?.role, load, search]);

  const manager = data?.role === "manager";

  function toggleWorkspace(workspaceId: string) {
    setSelectedWorkspaceIds((current) =>
      current.includes(workspaceId)
        ? current.filter((id) => id !== workspaceId)
        : [...current, workspaceId],
    );
    setRolesByWorkspace((current) => ({
      ...current,
      [workspaceId]: current[workspaceId] ?? "client_user",
    }));
  }

  async function submitUser(mode: "existing" | "new") {
    if (!data || selectedWorkspaceIds.length === 0) {
      setError("Select at least one authorised Workspace.");
      return;
    }
    if (mode === "existing" && !selectedUserId) {
      setError("Choose an existing active user.");
      return;
    }
    if (mode === "new" && (!fullName.trim() || !email.trim())) {
      setError("Enter the user's full name and email address.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const failures: string[] = [];
    let completed = 0;
    for (const workspaceId of selectedWorkspaceIds) {
      const workspace = data.workspaces.find(({ id }) => id === workspaceId);
      const body = mode === "existing"
        ? { userId: selectedUserId, role: rolesByWorkspace[workspaceId] ?? "client_user" }
        : { name: fullName.trim(), email: email.trim(), role: rolesByWorkspace[workspaceId] ?? "client_user" };
      try {
        const response = await fetch(`/api/client/team?workspace=${encodeURIComponent(workspaceId)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const result: unknown = await response.json();
        if (!response.ok) {
          failures.push(`${workspace?.name ?? "Workspace"}: ${errorFrom(result, "assignment failed")}`);
        } else {
          completed += 1;
        }
      } catch {
        failures.push(`${workspace?.name ?? "Workspace"}: request failed; verify before retrying`);
      }
    }
    if (failures.length) {
      setError(`${completed ? `${completed} assignment(s) completed. ` : ""}${failures.join(" · ")}`);
    } else {
      setNotice(mode === "new"
        ? "Workspace invitation(s) created. Access remains pending until the invitee accepts."
        : "Workspace access assigned.");
      setSelectedUserId("");
      setFullName("");
      setEmail("");
      setSearch("");
      setSelectedWorkspaceIds([]);
    }
    await load();
    setBusy(false);
  }

  async function updateAssignment(assignment: Assignment, userId: string, change: { role?: AssignmentRole; active?: false }) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/client/team?workspace=${encodeURIComponent(assignment.workspaceId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, ...change }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Workspace access could not be updated."));
      setNotice(change.active === false ? "Workspace access removed." : "Workspace role updated.");
      await load();
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : "Workspace access could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelInvitation(invitation: Invitation) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/client/team?workspace=${encodeURIComponent(invitation.workspaceId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitationId: invitation.id, cancel: true }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "The invitation could not be cancelled."));
      setNotice("Pending invitation cancelled.");
      await load();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "The invitation could not be cancelled.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspacesNavigationShell>
      <main className="min-h-full bg-slate-50">
        <header className="border-b border-slate-200 bg-white px-4 py-5 sm:px-7">
          <div className="mx-auto max-w-[1500px]">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-teal-700">Global</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-950">Accounts</h1>
            <p className="mt-2 text-sm text-slate-600">Manage your profile and, where authorised, Workspace memberships.</p>
          </div>
        </header>
        <div className="mx-auto max-w-[1500px] space-y-5 p-4 sm:p-6">
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
          {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
          {loading && <p role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">Loading account access…</p>}
          {data && (
            <>
              <nav aria-label="Account sections" className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <div role="tablist" aria-label="Account tabs" className="flex min-w-max gap-1 p-2">
                  {(manager ? tabs : ["My Profile" as const, "Security" as const]).map((item) => (
                    <button key={item} type="button" role="tab" aria-selected={tab === item}
                      onClick={() => setTab(item)}
                      className={`min-h-10 rounded-lg px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${tab === item ? "bg-teal-800 text-white" : "text-slate-700 hover:bg-slate-100"}`}>
                      {item}
                    </button>
                  ))}
                </div>
              </nav>
              {tab === "My Profile" && <AccountSecurityPanel section="profile" />}
              {tab === "Security" && <AccountSecurityPanel section="security" />}
              {manager && tab === "Users" && (
                <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div><h2 className="text-lg font-bold text-slate-950">Users</h2><p className="mt-1 text-sm text-slate-600">Only users in Workspaces you manage are listed.</p></div>
                    <button type="button" className={buttonClass} onClick={() => setShowAddUser((current) => !current)}>{showAddUser ? "Close form" : "Add New User"}</button>
                  </div>
                  {showAddUser && (
                    <section className="space-y-4 rounded-lg border border-teal-200 bg-teal-50/40 p-4">
                      <h3 className="font-bold text-slate-950">Add or invite users</h3>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="text-sm font-semibold text-slate-700">Full name<input className={`${fieldClass} mt-1`} maxLength={120} value={fullName} onChange={(event) => setFullName(event.target.value)} /></label>
                        <label className="text-sm font-semibold text-slate-700">Email address<input className={`${fieldClass} mt-1`} type="email" maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} /></label>
                      </div>
                      <div className="space-y-2">
                        <h4 className="text-sm font-semibold text-slate-700">Workspace assignments and roles</h4>
                        {data.workspaces.map((workspace) => (
                          <div key={workspace.id} className="grid gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-[minmax(0,1fr)_180px] sm:items-center">
                            <label className="flex items-center gap-2 text-sm text-slate-800"><input type="checkbox" checked={selectedWorkspaceIds.includes(workspace.id)} onChange={() => toggleWorkspace(workspace.id)} />{workspace.name}</label>
                            <select className={fieldClass} value={rolesByWorkspace[workspace.id] ?? "client_user"} onChange={(event) => setRolesByWorkspace((current) => ({ ...current, [workspace.id]: event.target.value as AssignmentRole }))}>
                              <option value="client_user">Member</option><option value="client_administrator">Manager</option>
                            </select>
                          </div>
                        ))}
                      </div>
                      <p className="text-xs text-slate-600">Workspace capacity is checked separately for each assignment. Department and Team assignment are not available in the active membership schema yet.</p>
                      <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3">
                        <label className="text-sm font-semibold text-slate-700">Search existing active users<input className={`${fieldClass} mt-1`} type="search" value={search} onChange={(event) => { setSearch(event.target.value); setLoadedSearch(""); }} placeholder="Enter at least two characters" /></label>
                        {loadedSearch === search.trim() && data.searchResults.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            <select className={`${fieldClass} max-w-xl`} value={selectedUserId} onChange={(event) => setSelectedUserId(event.target.value)}>
                              <option value="">Select an existing user</option>
                              {data.searchResults.map((user) => <option key={user.id} value={user.id}>{user.name} — {user.email}</option>)}
                            </select>
                            <button type="button" className={buttonClass} disabled={busy} onClick={() => void submitUser("existing")}>Assign selected user</button>
                          </div>
                        )}
                        <button type="button" className="min-h-10 justify-self-start rounded-lg bg-teal-800 px-4 text-sm font-semibold text-white hover:bg-teal-900 disabled:opacity-50" disabled={busy} onClick={() => void submitUser("new")}>
                          {busy ? "Processing…" : "Send secure invitation"}
                        </button>
                      </div>
                    </section>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[850px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="p-3">User</th><th className="p-3">Email</th><th className="p-3">Account status</th><th className="p-3">Workspace roles</th><th className="p-3">Date added</th></tr></thead>
                      <tbody>
                        {data.members.map((member) => (
                          <tr key={member.id} className="border-t border-slate-100 align-top">
                            <td className="p-3 font-semibold">{member.name || "Unnamed user"}</td><td className="p-3">{member.email}</td><td className="p-3">{member.active ? "Active" : "Inactive"}</td>
                            <td className="space-y-2 p-3">
                              {member.assignments.map((assignment) => (
                                <div key={assignment.workspaceId} className="flex flex-wrap items-center gap-2">
                                  <span className="min-w-40">{assignment.workspaceName}</span>
                                  {assignment.active ? (
                                    <>
                                      <select aria-label={`Role for ${member.name} in ${assignment.workspaceName}`} className="min-h-9 rounded border border-slate-300 bg-white px-2 text-xs" value={assignment.role} disabled={busy}
                                        onChange={(event) => void updateAssignment(assignment, member.id, { role: event.target.value as AssignmentRole })}>
                                        <option value="client_user">Member</option><option value="client_administrator">Manager</option>
                                      </select>
                                      <button type="button" className="text-xs font-semibold text-red-700 underline" disabled={busy} onClick={() => void updateAssignment(assignment, member.id, { active: false })}>Remove access</button>
                                    </>
                                  ) : <span className="text-xs text-slate-500">Inactive membership</span>}
                                </div>
                              ))}
                            </td>
                            <td className="p-3">{formatDate(member.assignments[0]?.createdAt)}</td>
                          </tr>
                        ))}
                        {data.members.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-slate-500">No users are assigned to your managed Workspaces.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
              {manager && tab === "Invitations" && (
                <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
                  <h2 className="mb-4 text-lg font-bold text-slate-950">Workspace invitations</h2>
                  <table className="w-full min-w-[850px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr><th className="p-3">Invited user</th><th className="p-3">Email</th><th className="p-3">Workspace</th><th className="p-3">Role</th><th className="p-3">Date</th><th className="p-3">Status</th><th className="p-3">Action</th></tr></thead>
                    <tbody>{data.invitations.map((invitation) => (
                      <tr key={invitation.id} className="border-t border-slate-100"><td className="p-3">{invitation.name || "—"}</td><td className="p-3">{invitation.email}</td><td className="p-3">{invitation.workspaceName}</td><td className="p-3">{roleLabel(invitation.role)}</td><td className="p-3">{formatDate(invitation.createdAt)}</td><td className="p-3">{invitation.status}</td><td className="p-3">{invitation.status === "pending" && <button type="button" className="font-semibold text-red-700 underline" disabled={busy} onClick={() => void cancelInvitation(invitation)}>Cancel</button>}</td></tr>
                    ))}{data.invitations.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-500">No Workspace invitations are available.</td></tr>}</tbody>
                  </table>
                  <p className="mt-3 text-xs text-slate-500">The current invitation schema does not record expiry dates or support resend history.</p>
                </section>
              )}
              {manager && tab === "Workspace Access" && (
                <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
                  <h2 className="text-lg font-bold text-slate-950">Workspace access</h2>
                  <p className="text-sm text-slate-600">Each assignment has its own Manager or Member role. Changes are enforced by the existing Workspace Team / Access API.</p>
                  {data.workspaces.map((workspace) => {
                    const count = data.members.filter((member) => member.assignments.some((assignment) => assignment.workspaceId === workspace.id && assignment.active)).length;
                    return <article key={workspace.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-4"><div><h3 className="font-semibold text-slate-950">{workspace.name}</h3><p className="text-xs text-slate-600">{workspace.type} · You are a Manager</p></div><p className="text-sm text-slate-700">{count} assigned user{count === 1 ? "" : "s"}</p></article>;
                  })}
                </section>
              )}
            </>
          )}
        </div>
      </main>
    </WorkspacesNavigationShell>
  );
}

function isGlobalAccountsData(value: unknown): value is GlobalAccountsData {
  return isRecord(value) &&
    (value.role === "manager" || value.role === "member") &&
    isRecord(value.user) &&
    typeof value.user.id === "string" &&
    typeof value.user.name === "string" &&
    typeof value.user.email === "string" &&
    Array.isArray(value.workspaces) &&
    value.workspaces.every((workspace) => isRecord(workspace) && typeof workspace.id === "string" && typeof workspace.name === "string" && typeof workspace.type === "string" && typeof workspace.role === "string") &&
    Array.isArray(value.members) &&
    value.members.every((member) => isRecord(member) && typeof member.id === "string" && typeof member.name === "string" && typeof member.email === "string" && typeof member.active === "boolean" && Array.isArray(member.assignments)) &&
    Array.isArray(value.invitations) &&
    value.invitations.every((invitation) => isRecord(invitation) && typeof invitation.id === "string" && typeof invitation.workspaceId === "string" && typeof invitation.status === "string") &&
    Array.isArray(value.searchResults) &&
    value.searchResults.every((user) => isRecord(user) && typeof user.id === "string" && typeof user.name === "string" && typeof user.email === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

function roleLabel(role: string) {
  return role === "client_administrator" ? "Manager" : "Member";
}

function formatDate(value: string | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}
