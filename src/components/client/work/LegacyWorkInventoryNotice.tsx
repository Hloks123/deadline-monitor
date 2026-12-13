"use client";

import { useEffect, useState } from "react";
import {
  buildLegacyWorkArchive,
  readLegacyWorkInventory,
} from "@/lib/legacyWorkInventory";
import type {
  LegacyWorkInventory,
  LegacyWorkInventoryResult,
} from "@/lib/legacyWorkInventory";

export default function LegacyWorkInventoryNotice({
  ready,
  workspaceId,
}: {
  ready: boolean;
  workspaceId: string;
}) {
  const [result, setResult] = useState<LegacyWorkInventoryResult>({
    status: "blocked",
    message: "Select a verified Workspace to inspect browser-local work.",
  });
  const [exportError, setExportError] = useState("");

  useEffect(() => {
    if (!ready || !workspaceId) return;
    const refresh = () => setResult(readLegacyWorkInventory(workspaceId));
    refresh();
    window.addEventListener("deadline-monitor-updated", refresh);
    return () => window.removeEventListener("deadline-monitor-updated", refresh);
  }, [ready, workspaceId]);

  if (!ready || !workspaceId) return null;

  function exportArchive(inventory: LegacyWorkInventory) {
    setExportError("");
    try {
      const archive = buildLegacyWorkArchive(inventory);
      const blob = new Blob([JSON.stringify(archive, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `deadline-monitor-legacy-work-${inventory.workspaceId}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      console.error("Could not export browser-local work inventory.", error);
      setExportError("The browser-local work archive could not be downloaded.");
    }
  }

  return (
    <section
      aria-label="Browser-local work inventory"
      className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4"
    >
      <div>
        <h2 className="font-bold text-amber-950">Legacy browser work — preserved, not imported</h2>
        <p className="mt-1 text-sm text-amber-950">
          This inventory does not change browser data. Workspace and owner identities need explicit reconciliation;
          ambiguous records are not imported automatically. Keep the downloaded archive secure.
        </p>
      </div>
      {result.status === "blocked" ? (
        <p role="alert" className="text-sm text-red-800">{result.message}</p>
      ) : (
        <>
          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div><dt className="text-amber-900">Recurring schedules</dt><dd className="font-bold text-amber-950">{result.inventory.recurringTasks.length}</dd></div>
            <div><dt className="text-amber-900">Occurrences</dt><dd className="font-bold text-amber-950">{result.inventory.occurrences.length}</dd></div>
            <div><dt className="text-amber-900">Local trackers</dt><dd className="font-bold text-amber-950">{result.inventory.workspaceState.trackers.length}</dd></div>
            <div><dt className="text-amber-900">Local checklist items</dt><dd className="font-bold text-amber-950">{result.inventory.workspaceState.items.length}</dd></div>
          </dl>
          <p className="break-all text-xs text-amber-900">
            Source identity: {result.inventory.sourceOrganisationId} · Development Workspace: {result.inventory.workspaceId}
          </p>
          <button
            type="button"
            onClick={() => exportArchive(result.inventory)}
            className="min-h-10 rounded-lg border border-amber-800 px-4 text-sm font-semibold text-amber-950 hover:bg-amber-100"
          >
            Download browser-work archive
          </button>
        </>
      )}
      {exportError && <p role="alert" className="text-sm text-red-800">{exportError}</p>}
    </section>
  );
}
