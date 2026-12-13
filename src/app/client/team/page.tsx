"use client";

import { useCallback, useEffect, useState } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import ClientWorkspaceBranding from "@/components/client/ClientWorkspaceBranding";
import useSelectedWorkspace from "@/components/client/useSelectedWorkspace";
import { getWorkspaceRoleLabel } from "@/lib/workspaceRoles";

type Member = {
  id: string;
  name: string;
  email: string;
  active: boolean;
  isSeniorManager: boolean;
  jobTitle: string;
  role: "client_administrator" | "client_user";
};

type PendingInvitation = {
  id: string;
  email: string;
  name: string;
  role: "client_administrator" | "client_user";
  createdAt: string;
};

type UsageDiagnostic = {
  source: string;
  code: string;
};

const fieldClass = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900";

export default function ClientTeamPage() {
  const { workspaceId } = useSelectedWorkspace();
  return (
    <ClientWorkspaceShell title="Team / Access">
      {workspaceId && <ClientTeamContent key={workspaceId} workspaceId={workspaceId} />}
    </ClientWorkspaceShell>
  );
}

function ClientTeamContent({ workspaceId }: { workspaceId: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<Array<{ id: string; name: string; email: string }>>([]);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [assignmentRole, setAssignmentRole] = useState<"client_administrator" | "client_user">("client_user");
  const [adding, setAdding] = useState(false);
  const [success, setSuccess] = useState("");
  const [usage, setUsage] = useState<null | { activeUsers: number; limit: number | null; unlimited: boolean; remaining: number | null; overLimit: boolean }>(null);
  const [usageDiagnostic, setUsageDiagnostic] = useState<UsageDiagnostic | null>(null);
  const [error, setError] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"client_administrator" | "client_user">("client_user");
  const [inviting, setInviting] = useState(false);
  const [pendingInvitations, setPendingInvitations] = useState<PendingInvitation[]>([]);
  const [pendingInvitationsReady, setPendingInvitationsReady] = useState(true);
  const [canManage, setCanManage] = useState(false);

  const loadMembers = useCallback(async (query = "") => {
    try {
      const response = await fetch(
        `/api/client/team?workspace=${encodeURIComponent(workspaceId)}${query ? `&search=${encodeURIComponent(query)}` : ""}`,
        { cache: "no-store" },
      );
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !Array.isArray(result.members)) {
        throw new Error(errorFrom(result, "Company users could not be loaded."));
      }
      setMembers(result.members.filter(isMember));
      setSearchResults(
        isRecord(result) && Array.isArray(result.searchResults)
          ? result.searchResults.flatMap((item) =>
              isRecord(item) &&
              typeof item.id === "string" &&
              typeof item.name === "string" &&
              typeof item.email === "string"
                ? [{ id: item.id, name: item.name, email: item.email }]
                : [],
            )
          : [],
      );
      setUsage(isRecord(result) ? result.usage as typeof usage : null);
      setUsageDiagnostic(
        isRecord(result) && isUsageDiagnostic(result.usageDiagnostic)
          ? result.usageDiagnostic
          : null,
      );
      setCanManage(isRecord(result) && result.canManage === true);
      setPendingInvitations(
        isRecord(result) && Array.isArray(result.pendingInvitations)
          ? result.pendingInvitations.filter(isPendingInvitation)
          : [],
      );
      setPendingInvitationsReady(
        !isRecord(result) || result.pendingInvitationsReady !== false,
      );
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Company users could not be loaded.");
    }
  }, [workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadMembers(), 0);
    return () => window.clearTimeout(timer);
  }, [loadMembers]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => void loadMembers(search),
      search ? 250 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [loadMembers, search]);

  async function inviteUser() {
    if (!inviteEmail.trim()) {
      setError("Enter an email address.");
      return;
    }
    setInviting(true);
    setError("");
    setSuccess("");
    try {
      const response = await fetch(`/api/client/team?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "The Workspace invitation could not be created."));
      setSuccess("Workspace invitation sent.");
      setInviteEmail("");
      await loadMembers();
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : "The Workspace invitation could not be created.");
    } finally {
      setInviting(false);
    }
  }

  async function cancelInvitation(invitationId: string) {
    setError("");
    setSuccess("");
    try {
      const response = await fetch(`/api/client/team?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitationId, cancel: true }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "The invitation could not be cancelled."));
      setSuccess("Pending invitation cancelled.");
      await loadMembers();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "The invitation could not be cancelled.");
    }
  }

  async function addUser() {
    if (!selectedUserId) {
      setError("Select an existing active user.");
      return;
    }
    setAdding(true);
    setError("");
    setSuccess("");
    try {
      const response = await fetch(`/api/client/team?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: selectedUserId,
          role: assignmentRole,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        await loadMembers();
        throw new Error(errorFrom(result, "The user could not be added."));
      }
      setSuccess("User added to the Workspace.");
      setSelectedUserId("");
      setSearch("");
      await loadMembers();
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : "The user could not be added.");
    } finally {
      setAdding(false);
    }
  }

  async function changeMember(member: Member, role: "client_administrator" | "client_user") {
    setError("");
    setSuccess("");
    try {
      const response = await fetch(`/api/client/team?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: member.id, role }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "The Workspace role could not be changed."));
      setSuccess("Workspace role updated.");
      await loadMembers();
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : "The Workspace role could not be changed.");
      await loadMembers();
    }
  }

  async function removeMember(member: Member) {
    setError("");
    setSuccess("");
    try {
      const response = await fetch(`/api/client/team?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: member.id, active: false }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Workspace access could not be removed."));
      setSuccess("Workspace access removed.");
      await loadMembers();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Workspace access could not be removed.");
      await loadMembers();
    }
  }

  async function reactivateMember(member: Member) {
    setError("");
    setSuccess("");
    try {
      const response = await fetch(`/api/client/team?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: member.id, active: true }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Workspace access could not be reactivated."));
      setSuccess("Workspace access reactivated.");
      await loadMembers();
    } catch (reactivateError) {
      setError(reactivateError instanceof Error ? reactivateError.message : "Workspace access could not be reactivated.");
      await loadMembers();
    }
  }

  return (
      <div className="space-y-5 p-4 sm:p-6 lg:p-8">
        <ClientWorkspaceBranding workspaceId={workspaceId} />
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-2xl font-bold text-slate-950">Team / Access</h2>
          <p className="mt-2 text-sm text-slate-600">
            Review Workspace members and existing active users. This screen does not create accounts or change membership.
          </p>
        </section>
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">{error}</p>}
        {success && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-800">{success}</p>}
        <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
          <div>
            <h3 className="font-bold text-slate-950">Workspace capacity</h3>
            <p className="mt-1 text-sm text-slate-700">
              {usage
                ? usage.unlimited
                  ? `${usage.activeUsers} users · Unlimited`
                  : usage.overLimit
                    ? `${usage.activeUsers} of ${usage.limit} used · Over limit`
                    : `${usage.activeUsers} of ${usage.limit} used`
                : "Usage unavailable"}
            </p>
            {usage && !usage.unlimited && usage.activeUsers >= (usage.limit ?? 0) && (
              <p className="mt-2 text-sm font-semibold text-red-700">
                User limit reached. An Administrator must increase the Workspace limit before another user can be added.
              </p>
            )}
          </div>
          <label className="text-sm font-semibold text-slate-700">
            Search existing active users
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or email"
              className={`${fieldClass} mt-1`}
            />
          </label>
        </section>
        {!pendingInvitationsReady && (
          <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
            Workspace invitation management is unavailable because its database schema is not active. Existing members remain viewable; invitation actions are disabled.
          </p>
        )}
        {!usage && canManage && (
          <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
            Workspace capacity could not be verified. Adding or inviting a user is disabled until capacity can be confirmed.
            {usageDiagnostic && ` Diagnostic: ${usageDiagnostic.source}/${usageDiagnostic.code}.`}
          </p>
        )}
        {canManage && (
        <section aria-label="Invite or manage Workspace users" className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 lg:grid-cols-2">
          <div>
            <h3 className="font-bold text-slate-950">Add Existing User</h3>
            <p className="mt-1 text-sm text-slate-600">Search registered active users and assign their Workspace role above.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <label className="text-sm font-semibold text-slate-700">
              Email address
              <input
                type="email"
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
                placeholder="name@example.com"
                className={`${fieldClass} mt-1`}
                disabled={!pendingInvitationsReady || !usage}
              />
            </label>
            <label className="text-sm font-semibold text-slate-700">
              Role
              <select
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value as "client_administrator" | "client_user")}
                className={`${fieldClass} mt-1`}
                disabled={!pendingInvitationsReady || !usage}
              >
                <option value="client_user">Workspace Member</option>
                <option value="client_administrator">Workspace Manager</option>
              </select>
            </label>
            <button
              type="button"
              disabled={inviting || !pendingInvitationsReady || !usage}
              onClick={() => void inviteUser()}
              className="min-h-11 self-end rounded-lg bg-teal-700 px-5 font-semibold text-white disabled:opacity-60 sm:col-span-2"
            >
              {inviting ? "Sending..." : "Invite User"}
            </button>
          </div>
        </section>
        )}
        {canManage && pendingInvitationsReady && pendingInvitations.length > 0 && (
          <section aria-label="Pending Workspace invitations" className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="font-bold text-slate-950">Pending invitations</h3>
            <div className="mt-3 divide-y divide-slate-200">
              {pendingInvitations.map((invitation) => (
                <div key={invitation.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-semibold text-slate-900">{invitation.name || invitation.email}</p>
                    <p className="text-sm text-slate-600">{invitation.email} · {getWorkspaceRoleLabel(invitation.role)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void cancelInvitation(invitation.id)}
                    className="min-h-11 rounded-lg border border-red-300 px-4 font-semibold text-red-700"
                  >
                    Cancel invitation
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
        {canManage && search && (
          <section aria-label="Active user search" className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="font-bold text-slate-950">Search results</h3>
            {searchResults.length === 0 ? (
              <p className="mt-3 text-sm text-slate-600">No matching active users found.</p>
            ) : (
              <div className="mt-3 divide-y divide-slate-200">
                {searchResults
                  .filter((user) =>
                    `${user.name} ${user.email}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
                  )
                  .map((user) => (
                    <div key={user.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <label className="flex cursor-pointer items-center gap-3">
                        <input
                          type="radio"
                          name="selected-team-user"
                          checked={selectedUserId === user.id}
                          onChange={() => setSelectedUserId(user.id)}
                        />
                        <span>
                          <span className="block font-semibold text-slate-900">{user.name}</span>
                          <span className="block text-sm text-slate-600">{user.email}</span>
                        </span>
                      </label>
                      {members.some((member) => member.id === user.id) && (
                        <span className="text-xs font-semibold text-slate-500">Already has Workspace access</span>
                      )}
                    </div>
                  ))}
              </div>
            )}
            {selectedUserId && (
              <div className="mt-4 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-[1fr_auto]">
                <label className="text-sm font-semibold text-slate-700">
                  Workspace role
                  <select
                    value={assignmentRole}
                    onChange={(event) => setAssignmentRole(event.target.value as "client_administrator" | "client_user")}
                    className={`${fieldClass} mt-1`}
                  >
                    <option value="client_user">Workspace Member</option>
                    <option value="client_administrator">Workspace Manager</option>
                  </select>
                </label>
                <button
                  type="button"
                  disabled={adding}
                  onClick={() => void addUser()}
                  className="min-h-11 self-end rounded-lg bg-teal-700 px-5 font-semibold text-white disabled:opacity-60"
                >
                  {adding ? "Adding..." : "Add to Workspace"}
                </button>
              </div>
            )}
          </section>
        )}
        <section aria-label="Company users" className="space-y-4">
          {members.map((member) => (
            <article key={member.id} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 md:grid-cols-2">
              <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-slate-950">{member.isSeniorManager ? `${member.name} (Senior Manager)` : member.name}</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-800">
                    {getWorkspaceRoleLabel(member.role)}
                  </span>
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${member.active ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700"}`}>{member.active ? "Active" : "Suspended"}</span>
                </div>
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2 md:col-span-2">
                <div><dt className="font-semibold text-slate-500">Email</dt><dd className="mt-1 text-slate-800">{member.email || "No email"}</dd></div>
                <div><dt className="font-semibold text-slate-500">Job title</dt><dd className="mt-1 text-slate-800">{member.jobTitle || "Not set"}</dd></div>
              </dl>
              {member.active ? (
                canManage ? (
                <div className="grid gap-3 border-t border-slate-100 pt-4 md:col-span-2 sm:grid-cols-[1fr_auto]">
                  <label className="text-sm font-semibold text-slate-700">
                    Workspace role
                    <select
                      value={member.role}
                      onChange={(event) => void changeMember(member, event.target.value as "client_administrator" | "client_user")}
                      className={`${fieldClass} mt-1`}
                    >
                      <option value="client_administrator">Workspace Manager</option>
                      <option value="client_user">Workspace Member</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => void removeMember(member)}
                    className="min-h-11 self-end rounded-lg border border-red-300 px-4 font-semibold text-red-700"
                  >
                    Remove access
                  </button>
                </div>
                ) : null
              ) : (
                canManage ? (
                <div className="md:col-span-2 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={() => void reactivateMember(member)}
                    className="min-h-11 rounded-lg border border-teal-700 px-4 font-semibold text-teal-800"
                  >
                    Reactivate Workspace access
                  </button>
                </div>
                ) : null
              )}
            </article>
          ))}
          {members.length === 0 && !error && <p role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">No company users were found.</p>}
        </section>
      </div>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

function isMember(value: unknown): value is Member {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.email === "string" &&
    typeof value.active === "boolean" &&
    typeof value.isSeniorManager === "boolean" &&
    typeof value.jobTitle === "string" &&
    (value.role === "client_administrator" || value.role === "client_user");
}

function isPendingInvitation(value: unknown): value is PendingInvitation {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.email === "string" &&
    typeof value.name === "string" &&
    typeof value.createdAt === "string" &&
    (value.role === "client_administrator" || value.role === "client_user");
}

function isUsageDiagnostic(value: unknown): value is UsageDiagnostic {
  return isRecord(value) && typeof value.source === "string" && typeof value.code === "string";
}
