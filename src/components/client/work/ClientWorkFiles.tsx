"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import useClientWorkspaceData from "@/components/client/useClientWorkspaceData";
import useWorkspaceHref from "@/components/client/useWorkspaceHref";

type TaskFile = {
  id: string;
  task_id: string;
  task_title: string;
  file_name: string;
  content_type: string;
  file_size: number;
  created_at: string;
  linked_document_name: string | null;
};
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function ClientWorkFiles() {
  const { ready, authOrganisationId: workspaceId } = useClientWorkspaceData({ includePrototypeWork: false });
  const workspaceHref = useWorkspaceHref();
  const [files, setFiles] = useState<TaskFile[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const enabled = process.env.NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED === "true";
  const load = useCallback(async () => {
    if (!workspaceId || !enabled) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/client/tasks/workspace/files?workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !Array.isArray(result.files)) throw new Error(isRecord(result) && typeof result.error === "string" ? result.error : "Task files could not be loaded.");
      const next = result.files.filter((file): file is Record<string, unknown> => isRecord(file));
      setFiles(next.filter((file) => typeof file.id === "string" && typeof file.task_id === "string" && typeof file.file_name === "string")
        .map((file) => ({
          id: String(file.id), task_id: String(file.task_id), task_title: String(file.task_title ?? "Task"),
          file_name: String(file.file_name), content_type: String(file.content_type ?? "application/octet-stream"),
          file_size: Number(file.file_size ?? 0), created_at: String(file.created_at ?? ""),
          linked_document_name: typeof file.linked_document_name === "string" ? file.linked_document_name : null,
        })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task files could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [enabled, workspaceId]);
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, ready]);
  if (!enabled) return <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Task files are disabled until the Development task workspace migration is verified.</p>;
  const visible = files.filter((file) => `${file.file_name} ${file.task_title} ${file.linked_document_name ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  return <section className="space-y-4">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <label className="text-sm font-semibold">Search files<input className="mt-1 min-h-11 w-full rounded-lg border px-3 sm:w-80" type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <button type="button" className="min-h-10 rounded-lg border px-3 text-sm font-semibold" onClick={() => void load()} disabled={loading}>Refresh files</button>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {loading && files.length === 0 ? <p>Loading task files…</p> : visible.length === 0 ? <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">No task files found. Upload or link files from an individual task workspace.</p> :
      <ul className="divide-y rounded-lg border bg-white">{visible.map((file) => <li key={file.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div><p className="font-semibold">{file.file_name}</p><p className="text-xs text-slate-500">{file.task_title} · {Math.ceil(file.file_size / 1024)} KB{file.linked_document_name ? ` · Linked from ${file.linked_document_name}` : ""}</p></div>
        <Link className="min-h-10 rounded-lg border px-3 py-2 text-sm font-semibold text-teal-800" href={workspaceHref(`/client/work/tasks/${encodeURIComponent(file.task_id)}`)}>Open task files</Link>
      </li>)}</ul>}
  </section>;
}
