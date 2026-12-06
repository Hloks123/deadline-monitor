"use client";

import Link from "next/link";
import { Suspense } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import ClientAssignedTasks from "@/components/client/work/ClientAssignedTasks";
import useWorkspaceHref from "@/components/client/useWorkspaceHref";

function AssignmentsContent() {
  const workspaceHref = useWorkspaceHref();
  return <ClientWorkspaceShell title="Company Task Assignments">
    <div className="space-y-4 p-6">
      <Link href={workspaceHref("/client/work")} className="inline-block rounded border border-slate-300 px-3 py-2 font-semibold hover:bg-slate-50">Back to My Work</Link>
      <ClientAssignedTasks />
    </div>
  </ClientWorkspaceShell>;
}

export default function AssignmentsPage() {
  return <Suspense fallback={<p role="status">Loading assignments…</p>}><AssignmentsContent /></Suspense>;
}
