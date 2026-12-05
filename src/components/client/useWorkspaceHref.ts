"use client";

import useSelectedWorkspace from "./useSelectedWorkspace";
import { withWorkspaceQuery } from "@/lib/workspaceNavigation";

// Preserves the selected Workspace (URL, else validated remembered hint); never picks a default.
export default function useWorkspaceHref() {
  const { workspaceId } = useSelectedWorkspace();
  return (path: string) => withWorkspaceQuery(path, workspaceId);
}
