"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import ClientPayslipGenerator from "@/components/client/ClientPayslipGenerator";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import useSelectedWorkspace from "@/components/client/useSelectedWorkspace";
import { isCompanyWorkspaceType } from "@/lib/workspaceTypes";

type WorkspaceAccessState = {
  workspaceId: string;
  isCompany?: boolean;
  error?: string;
};

function PayslipsScreen() {
  const { workspaceId } = useSelectedWorkspace();
  const [workspaceAccess, setWorkspaceAccess] = useState<WorkspaceAccessState | null>(null);

  useEffect(() => {
    if (!workspaceId) return;

    const controller = new AbortController();
    const selectedWorkspaceId = workspaceId;

    void fetch("/api/workspaces", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result: unknown = await response.json();
        if (!response.ok || !result || typeof result !== "object" ||
            !("workspaces" in result) || !Array.isArray(result.workspaces)) {
          throw new Error("Workspace access could not be verified.");
        }
        const selected = result.workspaces.find((workspace) =>
          typeof workspace === "object" && workspace !== null &&
          "id" in workspace && workspace.id === selectedWorkspaceId,
        );
        if (!selected || typeof selected !== "object" || !("workspaceType" in selected)) {
          throw new Error("The selected Workspace could not be verified.");
        }
        if (!controller.signal.aborted) {
          setWorkspaceAccess({
            workspaceId: selectedWorkspaceId,
            isCompany: isCompanyWorkspaceType(selected.workspaceType),
          });
        }
      })
      .catch((loadError: unknown) => {
        if (!controller.signal.aborted) {
          setWorkspaceAccess({
            workspaceId: selectedWorkspaceId,
            error: loadError instanceof Error ? loadError.message : "Workspace access could not be verified.",
          });
        }
      });

    return () => controller.abort();
  }, [workspaceId]);

  const currentAccess = workspaceAccess?.workspaceId === workspaceId
    ? workspaceAccess
    : null;

  return (
    <ClientWorkspaceShell title="Payroll / Payslips">
      <div className="space-y-5">
        <Link href="/client/documents" className="inline-flex min-h-9 items-center text-sm font-medium text-teal-800 underline">
          Back to Documents
        </Link>
        {!workspaceId ? (
          <p role="status" className="text-sm text-slate-600">Select a Workspace to continue.</p>
        ) : !currentAccess ? (
          <p role="status" className="text-sm text-slate-600">Verifying the selected Workspace…</p>
        ) : currentAccess.error ? (
          <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{currentAccess.error}</p>
        ) : !currentAccess.isCompany ? (
          <p role="alert" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Payroll and Payslips are available only in Company Workspaces.
          </p>
        ) : (
          <ClientPayslipGenerator key={workspaceId} workspaceId={workspaceId} />
        )}
      </div>
    </ClientWorkspaceShell>
  );
}

export default function PayslipsPage() {
  return (
    <Suspense fallback={<p>Loading Payroll / Payslips…</p>}>
      <PayslipsScreen />
    </Suspense>
  );
}
