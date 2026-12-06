"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import DocumentsExplorer from "@/components/client/DocumentsExplorer";
import useSelectedWorkspace from "@/components/client/useSelectedWorkspace";
import type { Folder } from "@/components/client/DocumentMonitoring";

function isFolder(value: unknown): value is Folder {
  if (!value || typeof value !== "object") return false;
  const folder = value as Record<string, unknown>;
  return typeof folder.id === "string" && typeof folder.name === "string" &&
    (folder.parent_id === null || typeof folder.parent_id === "string") &&
    (folder.template_key === null || typeof folder.template_key === "string") &&
    (folder.archived_at === null || typeof folder.archived_at === "string");
}

async function folderRequest(workspace: string, method: "POST" | "PATCH", body: object) {
  const response = await fetch("/api/client/documents/folders", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, workspace }),
  });
  const result: unknown = await response.json();
  if (!response.ok) {
    const message = result && typeof result === "object" && "error" in result && typeof result.error === "string"
      ? result.error : "The folder operation could not be completed.";
    throw new Error(message);
  }
  return result;
}

function FolderArea() {
  const { workspaceId } = useSelectedWorkspace();
  const [data, setData] = useState<{ workspace: string; folders: Folder[] } | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/client/documents/folders?workspace=${encodeURIComponent(workspaceId)}`, {
      cache: "no-store",
      signal,
    });
    const result: unknown = await response.json();
    if (!response.ok || !result || typeof result !== "object" || !("folders" in result) ||
        !Array.isArray(result.folders) || !result.folders.every(isFolder)) {
      throw new Error("Workspace folders could not be loaded.");
    }
    if (!signal?.aborted) {
      setData({ workspace: workspaceId, folders: result.folders });
      setError("");
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    const frame = window.requestAnimationFrame(() => {
      void load(controller.signal).catch(() => {
        if (!controller.signal.aborted) setError("Workspace folders could not be loaded. Please try again.");
      });
    });
    return () => { window.cancelAnimationFrame(frame); controller.abort(); };
  }, [workspaceId, load]);

  async function createFolder(name: string, parentId: string | null, templateKey: string | null) {
    const result = await folderRequest(workspaceId, "POST", { name, parentId, templateKey });
    if (!result || typeof result !== "object" || !("id" in result) || typeof result.id !== "string") {
      throw new Error("The folder response was invalid.");
    }
    return result.id;
  }

  async function updateFolder(folderId: string, operation: "rename" | "move" | "archive" | "restore", name: string | null, parentId: string | null) {
    await folderRequest(workspaceId, "PATCH", { folderId, operation, name, parentId });
  }

  const folders = data?.workspace === workspaceId ? data.folders : [];
  if (!workspaceId) {
    return <p role="status" className="dm-loading">Select a Workspace before opening the Workspace dashboard.</p>;
  }
  return (
    <div className="dm-documents-page">
      {error && <p role="alert" className="dm-explorer-alert">
        {error}{" "}
        <button type="button" className="dm-inline-retry" onClick={() => {
          setError("");
          void load().catch(() => setError("Workspace folders could not be loaded. Please try again."));
        }}>Retry</button>
      </p>}
      {data?.workspace !== workspaceId ? <p role="status" className="dm-loading">
        {error ? "Folder loading failed." : "Loading folders…"}
      </p> : (
        <>
          <p role="status" className="dm-documents-status">
            Documents workflows are available for Workspace use; unverified actions remain subject to manual acceptance.
          </p>
          <DocumentsExplorer workspace={workspaceId} folders={folders} createFolder={createFolder}
            updateFolder={updateFolder} refreshFolders={() => load()} />
        </>
      )}
    </div>
  );
}

function DocumentsScreen() {
  const { workspaceId } = useSelectedWorkspace();
  return <ClientWorkspaceShell title="Documents"><FolderArea key={workspaceId} /></ClientWorkspaceShell>;
}

export default function DocumentsPage() {
  return <Suspense fallback={<p>Loading Documents…</p>}><DocumentsScreen /></Suspense>;
}
