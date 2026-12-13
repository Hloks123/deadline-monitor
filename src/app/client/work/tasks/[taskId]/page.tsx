import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import ClientTaskWorkspace from "@/components/client/work/ClientTaskWorkspace";

export default async function ClientTaskWorkspacePage({
  params,
}: {
  params: Promise<{ taskId: string }>;
}) {
  const { taskId } = await params;
  return (
    <ClientWorkspaceShell title="Task workspace">
      <ClientTaskWorkspace taskId={taskId} />
    </ClientWorkspaceShell>
  );
}
