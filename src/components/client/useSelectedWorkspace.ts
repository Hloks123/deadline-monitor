"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import {
  clearRejectedWorkspaceId,
  readRememberedWorkspaceId,
  rememberWorkspaceId,
  resolveSelectedWorkspaceId,
  subscribeToRememberedWorkspace,
} from "@/lib/selectedWorkspace";

export type SelectedWorkspace = {
  // False until the remembered hint can be read (a URL ID makes it true at once).
  ready: boolean;
  // URL Workspace, else remembered hint, else "". Never an invented Workspace.
  workspaceId: string;
  // Server confirmed this Workspace: remember it and put it in the URL.
  confirm: (workspaceId: string) => void;
  // Server rejected this Workspace: forget it if it was the remembered one.
  reject: (workspaceId: string) => void;
};

export default function useSelectedWorkspace(): SelectedWorkspace {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const urlWorkspaceId = searchParams.get("workspace")?.trim() ?? "";
  const queryString = searchParams.toString();

  // null on the server / before hydration, so nothing is assumed early.
  const remembered = useSyncExternalStore<string | null>(
    subscribeToRememberedWorkspace,
    readRememberedWorkspaceId,
    () => null,
  );

  const latest = useRef({ pathname, queryString, urlWorkspaceId });
  useEffect(() => {
    latest.current = { pathname, queryString, urlWorkspaceId };
  });

  const confirm = useCallback(
    (workspaceId: string) => {
      rememberWorkspaceId(workspaceId);
      const current = latest.current;
      if (current.urlWorkspaceId === workspaceId) return;
      const next = new URLSearchParams(current.queryString);
      next.set("workspace", workspaceId);
      router.replace(`${current.pathname}?${next.toString()}`);
    },
    [router],
  );

  const reject = useCallback((workspaceId: string) => {
    clearRejectedWorkspaceId(workspaceId);
  }, []);

  return {
    ready: urlWorkspaceId !== "" || remembered !== null,
    workspaceId: resolveSelectedWorkspaceId(
      urlWorkspaceId,
      remembered ?? "",
    ),
    confirm,
    reject,
  };
}
