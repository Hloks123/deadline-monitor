"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import DocumentMonitoring from "@/components/client/DocumentMonitoring";
import useSelectedWorkspace from "@/components/client/useSelectedWorkspace";
import { folderTemplates, resolveFolderTemplateSelection, type FolderTemplateSelection } from "@/lib/documents/folderTemplates";

type Folder = {
  id: string;
  parent_id: string | null;
  name: string;
  template_key: string | null;
  archived_at: string | null;
};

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
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [renameId, setRenameId] = useState("");
  const [renameName, setRenameName] = useState("");
  const [moveId, setMoveId] = useState("");
  const [moveParent, setMoveParent] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/client/documents/folders?workspace=${encodeURIComponent(workspaceId)}`, {
      cache: "no-store", signal,
    });
    const result: unknown = await response.json();
    if (!response.ok || !result || typeof result !== "object" || !("folders" in result) ||
        !Array.isArray(result.folders) || !result.folders.every(isFolder)) {
      throw new Error("Workspace folders could not be loaded.");
    }
    if (!signal?.aborted) setData({ workspace: workspaceId, folders: result.folders });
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

  const folders = data?.workspace === workspaceId ? data.folders : [];
  const available = folders.filter((folder) => !folder.archived_at);
  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await operation();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The folder operation failed.");
      try { await load(); } catch { setError("The operation failed and folders could not be refreshed."); }
    } finally {
      setBusy(false);
    }
  }

  async function create(folderName: string, parentId: string | null, templateKey: string | null) {
    const result = await folderRequest(workspaceId, "POST", { name: folderName, parentId, templateKey });
    if (!result || typeof result !== "object" || !("id" in result) || typeof result.id !== "string") {
      throw new Error("The folder response was invalid.");
    }
    return result.id;
  }

  function select(key: string, checked: boolean) {
    setSelected((previous) => checked ? [...previous.filter((value) => value !== key), key] : previous.filter((value) => value !== key));
  }

  async function applyTemplates() {
    const choices: FolderTemplateSelection[] = selected.map((key) => {
      const [categoryId, childId] = key.split("/");
      return childId ? { categoryId, childId } : { categoryId };
    });
    const selections = resolveFolderTemplateSelection(choices);
    const current = new Map(folders.filter((folder) => folder.template_key && !folder.archived_at).map((folder) => [folder.template_key, folder.id]));
    for (const category of selections) {
      const categoryKey = category.id;
      const categoryId = current.get(categoryKey) ?? await create(category.name, null, categoryKey);
      current.set(categoryKey, categoryId);
      for (const child of category.children) {
        const key = `${category.id}/${child.id}`;
        if (!current.has(key)) current.set(key, await create(child.name, categoryId, key));
      }
    }
    setSelected([]);
  }

  const button = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50";
  const input = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
  return (
    <div className="space-y-5 p-4 sm:p-6">
      <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
        Documents is under development. Some management and recovery features are not yet available in this interface.
      </p>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</p>}
      {data?.workspace !== workspaceId ? (
        error ? (
          <button type="button" className={button} disabled={busy} onClick={() => {
            setError("");
            void load().catch(() => setError("Workspace folders could not be loaded. Please try again."));
          }}>Retry loading folders</button>
        ) : <p role="status">Loading folders...</p>
      ) : (
        <>
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-lg font-bold">My folders</h2>
            <form className="flex flex-wrap gap-2" onSubmit={(event) => {
              event.preventDefault();
              void run(async () => { await create(name, parent || null, null); setName(""); });
            }}>
              <label>Folder name <input required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} className={input} /></label>
              <label>Parent <select value={parent} onChange={(event) => setParent(event.target.value)} className={input}>
                <option value="">Top level</option>{available.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
              </select></label>
              <button disabled={busy} className={button}>Create folder</button>
            </form>
            {folders.length === 0 && <p>No folders yet. Select templates, create a folder, or skip the library.</p>}
            <ul className="divide-y divide-slate-100">
              {folders.map((folder) => (
                <li key={folder.id} className="space-y-2 py-3">
                  <p className="font-semibold">{folder.name}{folder.parent_id ? ` · Parent: ${folders.find((item) => item.id === folder.parent_id)?.name ?? "Unavailable"}` : ""}{folder.archived_at ? " · Archived" : ""}</p>
                  {folder.archived_at ? (
                    <button className={button} disabled={busy} onClick={() => void run(async () => { await folderRequest(workspaceId, "PATCH", { folderId: folder.id, operation: "restore", name: null, parentId: null }); })}>Restore within 30 days</button>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <button className={button} disabled={busy} onClick={() => { setRenameId(folder.id); setRenameName(folder.name); }}>Rename</button>
                      <button className={button} disabled={busy} onClick={() => { setMoveId(folder.id); setMoveParent(folder.parent_id ?? ""); }}>Move</button>
                      <button className={button} disabled={busy} onClick={() => void run(async () => { await folderRequest(workspaceId, "PATCH", { folderId: folder.id, operation: "archive", name: null, parentId: null }); })}>Archive</button>
                    </div>
                  )}
                  {renameId === folder.id && <form className="flex gap-2" onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => { await folderRequest(workspaceId, "PATCH", { folderId: folder.id, operation: "rename", name: renameName, parentId: null }); setRenameId(""); });
                  }}><label>New name <input className={input} required maxLength={200} value={renameName} onChange={(event) => setRenameName(event.target.value)} /></label><button className={button} disabled={busy}>Save</button></form>}
                  {moveId === folder.id && <form className="flex gap-2" onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => { await folderRequest(workspaceId, "PATCH", { folderId: folder.id, operation: "move", name: null, parentId: moveParent || null }); setMoveId(""); });
                  }}><label>New parent <select className={input} value={moveParent} onChange={(event) => setMoveParent(event.target.value)}><option value="">Top level</option>{available.filter((item) => item.id !== folder.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><button className={button} disabled={busy}>Move folder</button></form>}
                </li>
              ))}
            </ul>
          </section>
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-lg font-bold">Folder library</h2>
            <p>Select entire categories or individual subfolders. Nothing is created until you choose Add selected folders.</p>
            <label>Search templates <input type="search" className={input} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
            <div className="grid gap-3 md:grid-cols-2">
              {folderTemplates.filter((category) => `${category.name} ${category.children.map((child) => child.name).join(" ")}`.toLowerCase().includes(search.toLowerCase())).map((category) => (
                <fieldset key={category.id} className="rounded-lg border border-slate-200 p-3">
                  <legend className="font-semibold"><label><input type="checkbox" checked={selected.includes(category.id)} onChange={(event) => select(category.id, event.target.checked)} /> {category.name}</label></legend>
                  {category.children.map((child) => { const key = `${category.id}/${child.id}`; return (
                    <label className="block text-sm" key={key}><input type="checkbox" checked={selected.includes(category.id) || selected.includes(key)}
                      disabled={selected.includes(category.id)} onChange={(event) => select(key, event.target.checked)} /> {child.name}</label>
                  ); })}
                </fieldset>
              ))}
            </div>
            <p>Selected: {selected.length}. You can skip the library and add folders later.</p>
            <button type="button" className={button} disabled={busy || selected.length === 0} onClick={() => void run(applyTemplates)}>Add selected folders</button>
          </section>
          <DocumentMonitoring workspace={workspaceId} folders={folders} createFolder={create} refreshFolders={load} />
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
  return <Suspense fallback={<p>Loading Documents...</p>}><DocumentsScreen /></Suspense>;
}
