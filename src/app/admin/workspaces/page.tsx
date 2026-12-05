"use client";

import { useCallback, useEffect, useState } from "react";
import OrganisationForm from "@/components/clients/OrganisationForm";
import WorkspaceShell from "@/components/workspace/WorkspaceShell";
import type { ManagedOrganisation } from "@/lib/admin/organisations";
import { formatWorkspaceUsage } from "@/lib/workspaceCapacity";

export default function PlatformWorkspacesPage() {
  const [organisations, setOrganisations] = useState<ManagedOrganisation[]>([]);
  const [editing, setEditing] = useState<ManagedOrganisation | "new" | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/organisations?includeInactive=true", { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok || !result || typeof result !== "object" ||
          !("organisations" in result) || !Array.isArray(result.organisations)) {
        throw new Error("Workspace administration data could not be loaded.");
      }
      setOrganisations(result.organisations);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Workspace administration data could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { void load(); });
    return () => window.cancelAnimationFrame(frame);
  }, [load]);

  return (
    <WorkspaceShell title="Workspace administration">
      <div className="mx-auto max-w-5xl space-y-5 p-5">
        <p className="text-sm text-slate-600">Manage Workspace capacity and appoint the first Manager without granting yourself operational access.</p>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {editing ? (
          <>
            <button type="button" onClick={() => setEditing(null)} className="font-semibold text-teal-700">Back to Workspaces</button>
            <OrganisationForm
              key={editing === "new" ? "new" : editing.id}
              initialOrganisation={editing === "new" ? undefined : editing}
              onSaved={() => { setEditing(null); void load(); }}
            />
          </>
        ) : (
          <>
            <button type="button" onClick={() => setEditing("new")} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white">Create Workspace</button>
            {loading ? <p role="status">Loading Workspaces...</p> : (
              <ul className="space-y-3">
                {organisations.map((organisation) => (
                  <li key={organisation.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
                    <div>
                      <p className="font-semibold">{organisation.name}</p>
                      <p className="text-sm text-slate-600">{organisation.status} · {formatWorkspaceUsage(organisation.usage ?? null)}</p>
                    </div>
                    <button type="button" onClick={() => setEditing(organisation)} className="font-semibold text-teal-700">Manage</button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </WorkspaceShell>
  );
}
