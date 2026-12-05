"use client";

import { usePathname } from "next/navigation";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import WorkspaceShell from "@/components/workspace/WorkspaceShell";

export default function MonitoredRecordShell({
  children,
  title,
  eyebrow,
  actions,
}: {
  children: React.ReactNode;
  title: string;
  eyebrow?: string;
  actions?: React.ReactNode;
}) {
  const isClient = usePathname().startsWith("/client/");
  return isClient ? (
    <ClientWorkspaceShell title={title} actions={actions}>{children}</ClientWorkspaceShell>
  ) : (
    <WorkspaceShell title={title} eyebrow={eyebrow} actions={actions}>{children}</WorkspaceShell>
  );
}
