"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { folderTemplates, suggestFolderTemplate } from "@/lib/documents/folderTemplates";
import { MAX_DOCUMENT_BYTES } from "@/lib/documents/uploadValidation";
import { listPersistedUploads, removePersistedUploads, replacePersistedUpload, savePersistedUpload, savePersistedUploads, type PersistedUpload } from "@/lib/documents/uploadQueue";
import { captureDropSources, collectDroppedFiles } from "@/lib/documents/dropFiles";

type Folder = { id: string; parent_id: string | null; name: string; template_key: string | null; archived_at: string | null };
type Version = { document_id: string; original_filename: string; checksum: string };
type Entry = PersistedUpload;
type BulkDecision = "unchanged" | "skip" | "new" | "version" | "choose";
export type Named = { id: string; name: string };
const maxFiles = 50;

export function bulkUploadPatch(
  entry: Entry, entries: Entry[], versions: Version[], activeDocumentIds: readonly string[],
  values: { folder: string; responsible: string; expiry: string; decision: BulkDecision },
): { patch: Partial<Entry>; needsReview: boolean } {
  const matches = versions.filter((version) => version.checksum === entry.checksum || version.original_filename.toLowerCase() === entry.file.name.toLowerCase());
  const targets = [...new Set(matches.map((version) => version.document_id))].filter((id) =>
    activeDocumentIds.includes(id) && !versions.some((version) => version.document_id === id && version.checksum === entry.checksum));
  const duplicate = matches.length > 0 || entries.some((other) => other.id !== entry.id &&
    (other.checksum === entry.checksum || other.file.name.toLowerCase() === entry.file.name.toLowerCase()));
  const patch: Partial<Entry> = { folderId: values.folder, responsibleId: values.responsible };
  if (values.expiry && !(entry.expiryOverride ?? Boolean(entry.expiryDate))) patch.expiryDate = values.expiry;
  if (!duplicate || values.decision === "unchanged") return { patch, needsReview: false };
  if (values.decision === "version" && targets.length !== 1) {
    return { patch: { ...patch, decision: "choose", documentId: "" }, needsReview: true };
  }
  return {
    patch: { ...patch, decision: values.decision, documentId: values.decision === "version" ? targets[0] : "", allowDuplicate: values.decision === "new" },
    needsReview: false,
  };
}

export type UploadPresetFile = {
  file: File;
  folderId?: string | null;
  relativePath?: string;
  displayName?: string;
  category?: string;
  issueDate?: string | null;
  expiryDate?: string | null;
  responsibleId?: string | null;
  recordIds?: string[];
};

export type UploadPreset = {
  id: string;
  files: UploadPresetFile[];
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export async function loadDocumentOptions(workspace: string): Promise<{ team: Named[]; records: Named[] }> {
  const teamResponse = await fetch(`/api/client/workspace?workspace=${encodeURIComponent(workspace)}`, { cache: "no-store" });
  const teamData: unknown = await teamResponse.json();
  if (!teamResponse.ok || !isObject(teamData) || !Array.isArray(teamData.team) ||
      !teamData.team.every((item: unknown) => isObject(item) && typeof item.id === "string" && typeof item.name === "string")) {
    throw new Error("Workspace members could not be loaded.");
  }
  const records: Named[] = [];
  let offset = 0;
  for (;;) {
    const response = await fetch(`/api/organisations/${encodeURIComponent(workspace)}/monitored-records?limit=500&offset=${offset}`, { cache: "no-store" });
    const data: unknown = await response.json();
    if (!response.ok || !isObject(data) || !Array.isArray(data.records) ||
        !data.records.every((item: unknown) => isObject(item) && typeof item.id === "string" && typeof item.name === "string") ||
        !(data.nextOffset === null || (typeof data.nextOffset === "number" && data.nextOffset > offset))) {
      throw new Error("Monitored records could not be loaded.");
    }
    records.push(...data.records);
    if (data.nextOffset === null) break;
    offset = data.nextOffset;
  }
  return { team: teamData.team, records };
}
async function checksum(file: File) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function UploadDetailsDialog({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="dm-explorer-dialog" aria-label="Edit upload details" onCancel={(event) => {
    event.preventDefault(); onClose();
  }}>
    <header className="dm-dialog-header"><h2>Edit details</h2><button type="button" aria-label="Close edit details" title="Close" onClick={onClose}>×</button></header>
    <div className="dm-dialog-body">{children}<div className="dm-dialog-actions"><button type="button" onClick={onClose}>Done</button></div></div>
  </dialog>;
}
function upload(workspace: string, entry: Entry, folderId: string | null, onProgress: (progress: number) => void) {
  return new Promise<string>((resolve, reject) => {
    const form = new FormData();
    form.set("file", entry.file);
    form.set("idempotencyKey", entry.id);
    form.set("metadata", JSON.stringify({
      folderId, documentId: entry.decision === "version" ? entry.documentId : null,
      displayName: entry.displayName, category: entry.category, issueDate: entry.issueDate || null,
      expiryDate: entry.expiryDate || null, responsibleId: entry.responsibleId || null, recordIds: entry.recordIds,
      allowDuplicate: entry.allowDuplicate,
    }));
    const request = new XMLHttpRequest();
    request.open("POST", `/api/client/documents/upload?workspace=${encodeURIComponent(workspace)}`);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100));
    };
    request.onerror = () => reject(new Error("Upload interrupted. Retry this file with the same details."));
    request.onload = () => {
      let data: unknown;
      try { data = JSON.parse(request.responseText); } catch { reject(new Error("Upload response was invalid. Retry this file.")); return; }
      if (request.status < 200 || request.status >= 300 || !isObject(data) || typeof data.versionId !== "string") {
        reject(new Error(isObject(data) && typeof data.error === "string" ? data.error : "Upload failed. Retry this file."));
        return;
      }
      resolve(data.versionId);
    };
    request.send(form);
  });
}

export default function DocumentUpload({
  workspace, folders, versions, activeDocumentIds, options, createFolder, refresh, defaultFolderId = null,
  initialBatch = null, onInitialBatchConsumed, useOriginalNames = true, queueNamespace = "", lockedFolderId = null, onUploaded,
}: {
  workspace: string; folders: Folder[]; versions: Version[];
  activeDocumentIds: string[];
  options: { team: Named[]; records: Named[] };
  createFolder: (name: string, parent: string | null, template: string | null) => Promise<string>;
  refresh: () => Promise<void>;
  defaultFolderId?: string | null;
  initialBatch?: UploadPreset | null;
  onInitialBatchConsumed?: (batchId: string) => void;
  useOriginalNames?: boolean;
  queueNamespace?: string;
  lockedFolderId?: string | null;
  onUploaded?: (versionId: string, fileName: string) => Promise<void>;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkFolder, setBulkFolder] = useState(defaultFolderId ?? "");
  const [bulkResponsible, setBulkResponsible] = useState("");
  const [bulkExpiry, setBulkExpiry] = useState("");
  const [editingId, setEditingId] = useState("");
  const [dragging, setDragging] = useState(false);
  const [pasteHint, setPasteHint] = useState(false);
  const [restored, setRestored] = useState(false);
  const [bulkDecision, setBulkDecision] = useState<BulkDecision>("unchanged");
  const cancelled = useRef(false);
  const entriesRef = useRef<Entry[]>([]);
  const processedInitialBatches = useRef(new Set<string>());
  const addFilesRef = useRef<(files: FileList | File[], presetFiles?: UploadPresetFile[]) => Promise<boolean>>(async () => false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const dropZone = useRef<HTMLDivElement>(null);
  function updateEntries(update: (previous: Entry[]) => Entry[]) {
    const next = update(entriesRef.current);
    entriesRef.current = next;
    setEntries(next);
  }
  const ensureBatch = useCallback(async (batchId: string) => {
    const response = await fetch("/api/client/documents", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operation: "createBatch", workspace, batchId }),
    });
    const data: unknown = await response.json();
    if (!response.ok) throw new Error(isObject(data) && typeof data.error === "string" ? data.error : "Upload batch could not be restored.");
  }, [workspace]);
  const recordResult = useCallback(async (entry: Entry, state: Entry["state"], versionId: string | null, errorCode: string | null) => {
    if (!["pending", "uploaded", "failed", "skipped", "cancelled"].includes(state)) return;
    const response = await fetch("/api/client/documents", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        operation: "uploadResult", workspace, batchId: entry.batchId, idempotencyKey: entry.id,
        filename: entry.file.name, status: state, versionId, errorCode,
      }),
    });
    const result: unknown = await response.json();
    if (!response.ok) throw new Error(isObject(result) && typeof result.error === "string" ? result.error : "Upload history could not be saved.");
  }, [workspace]);
  useEffect(() => {
    const active = { current: true };
    cancelled.current = false;
    void listPersistedUploads(workspace, queueNamespace).then((saved) => {
      if (!active.current) return;
      const restored = saved.map((entry) => {
        const normalized: Entry = {
          ...entry, queueNamespace, folderId: lockedFolderId ?? entry.folderId,
          requestStarted: entry.requestStarted ?? (entry.state === "uploading" || entry.state === "failed"),
          retryKeyRotated: entry.retryKeyRotated ?? false,
        };
        if (normalized.state !== "uploading") return normalized;
        return { ...normalized, state: "failed" as const, progress: 0, error: "Upload was interrupted. Retry safely." };
      });
      updateEntries(() => restored);
      setRestored(true);
      void (async () => {
        try {
          for (const batchId of new Set(restored.map((entry) => entry.batchId))) await ensureBatch(batchId);
          for (const entry of restored) {
            if (entry.state === "failed" && entry.error === "Upload was interrupted. Retry safely.") {
              await savePersistedUpload(entry);
            }
            await recordResult(entry, entry.state, entry.versionId || null,
              entry.error === "Upload was interrupted. Retry safely." ? "interrupted" : null);
          }
        } catch (cause) {
          if (active.current) setError(cause instanceof Error ? cause.message : "Upload history could not be restored.");
        }
      })();
    }).catch((cause) => { if (active.current) setError(cause instanceof Error ? cause.message : "Saved uploads could not be restored."); });
    return () => { active.current = false; cancelled.current = true; };
  }, [ensureBatch, lockedFolderId, queueNamespace, recordResult, workspace]);
  function change(id: string, patch: Partial<Entry>) {
    const existing = entriesRef.current.find((entry) => entry.id === id);
    if (!existing) return;
    const requestFields = ["displayName", "category", "folderId", "issueDate", "expiryDate", "responsibleId", "recordIds", "decision", "documentId", "allowDuplicate"];
    const editsFailedRequest = existing.state === "failed" && existing.requestStarted && !existing.retryKeyRotated &&
      requestFields.some((field) => Object.prototype.hasOwnProperty.call(patch, field));
    const next = {
      ...existing, ...patch,
      ...(patch.state === "uploading" ? { requestStarted: true, retryKeyRotated: false } : {}),
      ...(editsFailedRequest && !patch.id ? { id: crypto.randomUUID(), retryKeyRotated: true } : {}),
    };
    updateEntries((previous) => previous.map((entry) => entry.id === id ? next : entry));
    if (Object.keys(patch).some((key) => key !== "progress")) {
      const save = next.id !== id
        ? replacePersistedUpload(id, next)
        : savePersistedUpload(next);
      void save.catch((cause) => setError(cause instanceof Error ? cause.message : "Upload could not be saved for recovery."));
    }
    if (next.id !== id) {
      if (editingId === id) setEditingId(next.id);
      void recordResult(existing, "failed", null, "retry_changed").catch((cause) => setError(cause instanceof Error ? cause.message : "Upload history could not be updated."));
      void recordResult(next, "failed", null, "retry_changed").catch((cause) => setError(cause instanceof Error ? cause.message : "Upload history could not be updated."));
    }
    if (patch.state && patch.state !== "uploading") {
      void recordResult(next, patch.state, next.versionId || null, patch.state === "failed" ? "upload_failed" : null)
        .then(() => refresh())
        .catch((cause) => setError(cause instanceof Error ? cause.message : "Upload history could not be saved."));
    }
  }
  async function addFiles(files: FileList | File[], presetFiles?: UploadPresetFile[]) {
    const selected = presetFiles ? presetFiles.map((item) => item.file) : Array.from(files);
    if (!selected.length) return false;
    if (entriesRef.current.length + selected.length > maxFiles || selected.some((file) => !file.size || file.size > MAX_DOCUMENT_BYTES)) {
      setError("Choose at most 50 non-empty files of up to 50 MiB each."); return false;
    }
    setBusy(true); setError("");
    try {
      const prepared: { file: File; hash: string; preset?: UploadPresetFile }[] = [];
      for (const file of selected) prepared.push({
        file,
        hash: await checksum(file),
        preset: presetFiles?.find((item) => item.file === file),
      });
      const batchId = crypto.randomUUID();
      const incoming = prepared.map(({ file, hash, preset }) => {
        const duplicate = versions.some((version) => version.checksum === hash || version.original_filename.toLowerCase() === file.name.toLowerCase()) ||
          entriesRef.current.some((entry) => entry.checksum === hash || entry.file.name.toLowerCase() === file.name.toLowerCase()) ||
          prepared.filter((item) => item.hash === hash || item.file.name.toLowerCase() === file.name.toLowerCase()).length > 1;
        return {
          id: crypto.randomUUID(), batchId, workspaceId: workspace, queueNamespace, file,
          relativePath: lockedFolderId ? "" : preset?.relativePath ?? file.webkitRelativePath ?? "", checksum: hash,
          displayName: preset?.displayName ?? (useOriginalNames ? file.name : file.name.replace(/\.[^.]+$/, "")),
          category: preset?.category ?? "", folderId: lockedFolderId ?? preset?.folderId ?? defaultFolderId ?? "",
          issueDate: preset?.issueDate ?? "", expiryDate: preset?.expiryDate ?? "",
          expiryOverride: Boolean(preset?.expiryDate),
          responsibleId: preset?.responsibleId ?? "", recordIds: preset?.recordIds ?? [],
          decision: duplicate ? "choose" as const : "new" as const,
          allowDuplicate: false, documentId: "", state: "pending" as const, progress: 0, error: "", versionId: "",
          requestStarted: false, retryKeyRotated: false,
        };
      });
      await savePersistedUploads(incoming);
      updateEntries((previous) => [...previous, ...incoming]);
      try {
        await ensureBatch(batchId);
        for (const entry of incoming) await recordResult(entry, "pending", null, null);
      } catch (cause) {
        setError(`${cause instanceof Error ? cause.message : "Upload history could not be saved."} Files remain in the review queue; retry the upload when ready.`);
      }
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Files could not be read for duplicate checking."); return false; }
    finally { setBusy(false); }
  }
  useEffect(() => {
    addFilesRef.current = addFiles;
  });
  useEffect(() => {
    if (!restored || !initialBatch || processedInitialBatches.current.has(initialBatch.id)) return;
    processedInitialBatches.current.add(initialBatch.id);
    void addFilesRef.current(initialBatch.files.map((item) => item.file), initialBatch.files)
      .then((added) => { if (added) onInitialBatchConsumed?.(initialBatch.id); });
  }, [initialBatch, onInitialBatchConsumed, restored]);
  async function addTransferredFiles(sources: ReturnType<typeof captureDropSources>) {
    try {
      const files = await collectDroppedFiles(sources);
      await addFiles(files.map((item) => item.file), files);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The files could not be read.");
    }
  }
  async function submit() {
    const queue = entries.filter((entry) => entry.state === "pending" || entry.state === "failed" || entry.state === "cancelled");
    if (queue.some((entry) => entry.decision === "choose" || (entry.decision === "version" && !entry.documentId))) {
      setError("Choose how to handle each possible duplicate before upload."); return;
    }
    if (queue.some((entry) => entry.decision === "version" &&
      (!activeDocumentIds.includes(entry.documentId) || versions.some((version) => version.document_id === entry.documentId && version.checksum === entry.checksum)))) {
      setError("A version target is deleted or already contains the same file. Review the duplicate choice."); return;
    }
    setBusy(true); setError(""); cancelled.current = false;
    const currentFolders = [...folders];
    for (const entry of queue) {
      if (cancelled.current) { change(entry.id, { state: "cancelled" }); continue; }
      if (entry.decision === "skip") { change(entry.id, { state: "skipped" }); continue; }
      change(entry.id, { state: "uploading", progress: 0, error: "" });
      try {
        await ensureBatch(entry.batchId);
        await recordResult(entry, "pending", null, null);
        await savePersistedUpload({ ...entry, state: "uploading", requestStarted: true, retryKeyRotated: false, progress: 0, error: "" });
        let parent = entry.folderId || null;
        const segments = entry.relativePath ? entry.relativePath.split("/").slice(0, -1) : [];
        for (const segment of segments) {
          if (!segment.trim() || segment.trim() !== segment || segment.length > 200 ||
              segment === "." || segment === ".." || /[\\/\x00-\x1f\x7f]/.test(segment)) {
            throw new Error("Folder upload contains an invalid folder name.");
          }
          const existing = currentFolders.find((folder) => folder.parent_id === parent && folder.name.toLowerCase() === segment.toLowerCase());
          if (existing?.archived_at) throw new Error("A destination folder is archived. Restore it before retrying.");
          if (existing) parent = existing.id;
          else {
            const id = await createFolder(segment, parent, null);
            currentFolders.push({ id, parent_id: parent, name: segment, template_key: null, archived_at: null });
            parent = id;
          }
        }
        const versionId = await upload(workspace, entry, parent, (progress) => change(entry.id, { progress }));
        change(entry.id, { state: "uploaded", progress: 100, versionId });
        if (onUploaded) {
          try {
            await onUploaded(versionId, entry.file.name);
          } catch (cause) {
            setError(cause instanceof Error
              ? `The file uploaded, but task activity could not be recorded: ${cause.message}`
              : "The file uploaded, but task activity could not be recorded.");
          }
        }
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "Upload failed.";
        if (message.includes("uploaded concurrently")) {
          change(entry.id, { state: "failed", decision: "choose", allowDuplicate: false, error: message });
        } else change(entry.id, { state: "failed", error: message });
      }
    }
    try { await refresh(); } catch { setError("Uploads finished, but document information could not be refreshed."); }
    setBusy(false);
  }
  const button = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50";
  const input = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
    <h2 className="text-lg font-bold">1. Select Files</h2>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {!restored && !error && <p role="status">Restoring saved uploads…</p>}
    {initialBatch && error && restored && <button type="button" className={button} disabled={busy}
      onClick={() => void addFiles(initialBatch.files.map((item) => item.file), initialBatch.files)
        .then((added) => { if (added) onInitialBatchConsumed?.(initialBatch.id); })}>Retry adding selected files</button>}
    <div ref={dropZone} tabIndex={0} className={`dm-upload-drop-zone ${dragging ? "dm-drop-active" : ""}`}
      onDragOver={(event) => { if (Array.from(event.dataTransfer.types).includes("Files")) {
        event.preventDefault(); event.dataTransfer.dropEffect = busy || !restored ? "none" : "copy";
        if (!busy && restored) setDragging(true);
      } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault(); setDragging(false);
        if (!busy && restored) void addTransferredFiles(captureDropSources(event.dataTransfer.items));
        else setError("Wait for saved uploads and the current operation before adding files.");
      }}
      onPaste={(event) => {
        const target = event.target as HTMLElement;
        if (busy || !restored || target.closest("input, textarea, select, [contenteditable='true']")) return;
        const sources = captureDropSources(event.clipboardData.items);
        if (!sources.length) return;
        event.preventDefault(); void addTransferredFiles(sources);
      }}>
      <p>Drop files or folders here. Files are reviewed before upload.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy || !restored} onClick={() => fileInput.current?.click()}>Browse Files</button>
        <button type="button" className={button} disabled={busy || !restored} onClick={() => folderInput.current?.click()}>Browse Folder</button>
        <button type="button" className={button} disabled={busy || !restored} onClick={() => { setPasteHint(true); dropZone.current?.focus(); }}>Paste Files</button>
      </div>
      {pasteHint && <p role="status">Press Ctrl+V to paste files, if supported by your browser.</p>}
    </div>
    <input ref={fileInput} aria-label="Browse files" className="sr-only" type="file" multiple disabled={busy || !options || !restored} onChange={(event) => {
      if (event.target.files) void addFiles(event.target.files); event.target.value = "";
    }} />
    <input ref={folderInput} aria-label="Browse folder" className="sr-only" type="file" multiple {...{ webkitdirectory: "" }} disabled={busy || !options || !restored} onChange={(event) => {
      if (event.target.files) void addFiles(event.target.files); event.target.value = "";
    }} />
    <h2 className="text-lg font-bold">2. Review Files</h2>
    {entries.some((entry) => entry.state === "pending") && <div className="space-y-2 rounded-lg border border-slate-200 p-3">
      <p className="font-semibold">Bulk edit selected pending files</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={busy} onClick={() => setSelectedIds(entries.filter((entry) => entry.state === "pending").map((entry) => entry.id))}>Select All</button>
        <button type="button" className={button} disabled={busy} onClick={() => setSelectedIds([])}>Deselect All</button>
        <span>{entries.filter((entry) => entry.state === "pending" && selectedIds.includes(entry.id)).length} selected</span>
      </div>
      <p className="text-sm">Individual expiry dates are preserved. Blank bulk expiry leaves dates unchanged.</p>
      <label>Destination <select aria-label="Upload destination" className={input} value={lockedFolderId ?? bulkFolder} disabled={busy || lockedFolderId !== null} onChange={(event) => setBulkFolder(event.target.value)}>
        <option value="">Unfiled</option>{folders.filter((folder) => !folder.archived_at).map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select></label>{" "}
      <label>Responsible person <select className={input} value={bulkResponsible} disabled={busy} onChange={(event) => setBulkResponsible(event.target.value)}>
        <option value="">Unassigned</option>{options?.team.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
      </select></label>{" "}
      <label>Expiry date <input className={input} type="date" value={bulkExpiry} disabled={busy} onChange={(event) => setBulkExpiry(event.target.value)} /></label>{" "}
      <label>Duplicate decision <select className={input} value={bulkDecision} disabled={busy} onChange={(event) => {
        const value = event.target.value;
        if (value === "unchanged" || value === "skip" || value === "new" || value === "version" || value === "choose") setBulkDecision(value);
      }}><option value="unchanged">Leave unchanged</option><option value="skip">Skip duplicates</option><option value="new">Upload as new documents</option><option value="version">Create new versions</option><option value="choose">Review individually</option></select></label>{" "}
      <button className={button} disabled={busy || selectedIds.length === 0} onClick={() => {
        let needsReview = false;
        for (const entry of entries.filter((item) => selectedIds.includes(item.id) && item.state === "pending")) {
          const result = bulkUploadPatch(entry, entries, versions, activeDocumentIds, {
            folder: lockedFolderId ?? bulkFolder, responsible: bulkResponsible, expiry: bulkExpiry, decision: bulkDecision,
          });
          needsReview ||= result.needsReview;
          change(entry.id, result.patch);
        }
        if (needsReview) setError("Some files do not have one matching version target. Review them individually.");
      }}>Apply to selected</button>
    </div>}
    {entries.length > 0 && <p role="status">{entries.filter((entry) => entry.state === "uploaded").length} uploaded · {entries.filter((entry) => entry.state === "failed").length} failed · {entries.filter((entry) => entry.state === "skipped").length} skipped · {entries.filter((entry) => entry.state === "cancelled").length} cancelled</p>}
    {entries.map((entry) => {
      const suggestion = suggestFolderTemplate(entry.file.name);
      const category = suggestion && folderTemplates.find((item) => item.id === suggestion.categoryId);
      const child = suggestion?.childId && category?.children.find((item) => item.id === suggestion.childId);
      const matched = versions.filter((version) => version.checksum === entry.checksum || version.original_filename.toLowerCase() === entry.file.name.toLowerCase());
      const versionTargets = [...new Map(matched.map((version) => [version.document_id, version])).values()].filter((version) =>
        activeDocumentIds.includes(version.document_id) && !versions.some((existing) => existing.document_id === version.document_id && existing.checksum === entry.checksum));
          const locked = busy || !["pending", "failed", "cancelled"].includes(entry.state);
      return <div key={entry.id} className="space-y-2 rounded-lg border border-slate-200 p-3">
        <p className="font-semibold"><label><input type="checkbox" disabled={locked} checked={selectedIds.includes(entry.id)}
          onChange={(event) => {
            const checked = event.target.checked;
            setSelectedIds((previous) => checked ? [...previous, entry.id] : previous.filter((id) => id !== entry.id));
          }} /> {entry.file.webkitRelativePath || entry.file.name}</label> · {entry.state} {entry.progress > 0 ? `${entry.progress}%` : ""}</p>
        {suggestion && <p>Suggested folder: {category?.name}{child ? ` / ${child.name}` : ""}. Choose a destination to confirm; suggestions do not create folders.</p>}
        {editingId === entry.id && <UploadDetailsDialog onClose={() => setEditingId("")}><div className="flex flex-wrap gap-2">
          <label>Display name <input className={input} value={entry.displayName} maxLength={200} disabled={locked} onChange={(event) => change(entry.id, { displayName: event.target.value })} /></label>
          <label>Category <input className={input} value={entry.category} maxLength={200} disabled={locked} onChange={(event) => change(entry.id, { category: event.target.value })} /></label>
          <label>Destination <select aria-label={`Upload destination for ${entry.file.name}`} className={input} value={lockedFolderId ?? entry.folderId} disabled={locked || lockedFolderId !== null} onChange={(event) => change(entry.id, { folderId: event.target.value })}>
            <option value="">Unfiled</option>{folders.filter((folder) => !folder.archived_at).map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </select></label>
          <label>Issue date <input className={input} type="date" value={entry.issueDate} disabled={locked} onChange={(event) => change(entry.id, { issueDate: event.target.value })} /></label>
          <label>Expiry date <input className={input} type="date" value={entry.expiryDate} disabled={locked} onChange={(event) => change(entry.id, { expiryDate: event.target.value, expiryOverride: true })} /></label>
          <label>Responsible person <select className={input} value={entry.responsibleId} disabled={locked} onChange={(event) => change(entry.id, { responsibleId: event.target.value })}>
            <option value="">Unassigned</option>{options?.team.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select></label>
          <label>Linked monitored records <select multiple className={input} value={entry.recordIds} disabled={locked} onChange={(event) =>
            change(entry.id, { recordIds: Array.from(event.target.selectedOptions, (option) => option.value) })}>
            {options?.records.map((record) => <option key={record.id} value={record.id}>{record.name}</option>)}
          </select></label>
        </div></UploadDetailsDialog>}
        {!locked && <button type="button" className={button} onClick={() => setEditingId(entry.id)}>Edit Details</button>}
        {entry.state === "uploading" && <progress aria-label={`Upload progress for ${entry.file.name}`} max={100} value={entry.progress} />}
        {(entry.state === "pending" || entry.state === "failed") && (entry.decision === "choose" || matched.length > 0) &&
          <p>Possible duplicate: checksum or filename matches an existing or selected file.</p>}
        <label>Duplicate decision <select className={input} value={entry.decision} disabled={locked} onChange={(event) => {
          const decision = event.target.value;
          if (decision === "choose" || decision === "new" || decision === "skip" || decision === "version") {
            const retryKey = entry.state === "failed" || entry.state === "cancelled" ? crypto.randomUUID() : entry.id;
            change(entry.id, {
              id: retryKey, decision, allowDuplicate: decision === "new" && (matched.length > 0 || entries.some((other) => other.id !== entry.id && (other.checksum === entry.checksum || other.file.name.toLowerCase() === entry.file.name.toLowerCase()))),
              documentId: "", retryKeyRotated: true,
            });
          }
        }}><option value="choose">Choose</option><option value="skip">Skip</option><option value="new">New document (confirm duplicate)</option>
          {versionTargets.length > 0 && <option value="version">New version</option>}</select></label>
        {entry.decision === "version" && <label>Existing document <select className={input} value={entry.documentId} disabled={locked} onChange={(event) => change(entry.id, { documentId: event.target.value })}>
          <option value="">Choose document</option>{versionTargets.map((version) =>
            <option key={version.document_id} value={version.document_id}>{version.original_filename}</option>)}
        </select></label>}
        {entry.error && <p role="alert" className="text-red-800">{entry.error}</p>}
        {entry.versionId && <a className="text-blue-700 underline" href={`/api/client/documents/download?workspace=${encodeURIComponent(workspace)}&version=${encodeURIComponent(entry.versionId)}`}>Download uploaded version</a>}
        {(entry.state === "pending" || entry.state === "failed" || entry.state === "cancelled") && <button className={button} disabled={busy} onClick={() => {
          void removePersistedUploads([entry.id]).catch((cause) => setError(cause instanceof Error ? cause.message : "Upload could not be removed."));
          void recordResult(entry, "cancelled", null, null).catch((cause) => setError(cause instanceof Error ? cause.message : "Upload history could not be updated."));
          updateEntries((previous) => previous.filter((item) => item.id !== entry.id));
          setSelectedIds((previous) => previous.filter((id) => id !== entry.id));
        }}>Remove from review</button>}
      </div>;
    })}
    <h2 className="text-lg font-bold">3. Upload</h2>
    <div className="flex gap-2">
      <button className={button} disabled={busy || !restored || !options || !entries.some((entry) => ["pending", "failed", "cancelled"].includes(entry.state))} onClick={() => void submit()}>Confirm upload / retry failed</button>
      <button className={button} disabled={!busy} onClick={() => { cancelled.current = true; }}>Cancel pending files</button>
      <button className={button} disabled={busy || !entries.some((entry) => entry.state === "uploaded" || entry.state === "skipped")}
        onClick={() => {
          const completed = entries.filter((entry) => entry.state === "uploaded" || entry.state === "skipped");
          void removePersistedUploads(completed.map((entry) => entry.id))
            .then(() => updateEntries((previous) => previous.filter((entry) => entry.state !== "uploaded" && entry.state !== "skipped")))
            .catch((cause) => setError(cause instanceof Error ? cause.message : "Completed upload files could not be cleared."));
        }}>Clear completed</button>
    </div>
  </section>;
}
