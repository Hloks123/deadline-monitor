"use client";

import { useCallback, useEffect, useState } from "react";
import { isDocumentObject, loadDocumentList, updateWorkspaceDocument } from "@/lib/documents/clientData";

type Document = { id: string; display_name: string; archived_at: string | null };
type Link = { document_id: string; record_id: string };
type Version = { id: string; document_id: string; version_number: number; original_filename: string };
function isDocument(value: unknown): value is Document {
  return isDocumentObject(value) && typeof value.id === "string" && typeof value.display_name === "string" &&
    (value.archived_at === null || typeof value.archived_at === "string");
}
function isLink(value: unknown): value is Link {
  return isDocumentObject(value) && typeof value.document_id === "string" && typeof value.record_id === "string";
}
function isVersion(value: unknown): value is Version {
  return isDocumentObject(value) && typeof value.id === "string" && typeof value.document_id === "string" &&
    typeof value.version_number === "number" && typeof value.original_filename === "string";
}

export default function MonitoredRecordDocuments({ workspace, record }: { workspace: string; record: string }) {
  const [data, setData] = useState<{ documents: Document[]; links: Link[]; versions: Version[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const [documents, links, versions] = await Promise.all([
      loadDocumentList(workspace, "documents", isDocument), loadDocumentList(workspace, "links", isLink),
      loadDocumentList(workspace, "versions", isVersion),
    ]);
    setData({ documents, links, versions });
  }, [workspace]);
  useEffect(() => {
    let active = true;
    const frame = window.requestAnimationFrame(() => {
      void load().catch(() => { if (active) setError("Linked documents could not be loaded."); });
    });
    return () => { active = false; window.cancelAnimationFrame(frame); };
  }, [load]);
  async function setLink(documentId: string, linked: boolean) {
    setBusy(true); setError("");
    try { await updateWorkspaceDocument(workspace, { operation: linked ? "link" : "unlink", documentId, recordId: record }); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The document link could not be changed."); }
    finally { setBusy(false); }
  }
  const linkedIds = new Set((data?.links ?? []).filter((link) => link.record_id === record).map((link) => link.document_id));
  const linked = (data?.documents ?? []).filter((document) => linkedIds.has(document.id));
  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
    <h2 className="text-xl font-bold text-slate-950">Linked documents</h2>
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {!data ? <p>Loading linked documents...</p> : <>
      {linked.length === 0 && <p>No documents are linked to this record.</p>}
      <ul className="divide-y divide-slate-100">{linked.map((document) => <li className="space-y-2 py-3" key={document.id}>
        <p className="font-semibold">{document.display_name}{document.archived_at ? " · Archived" : ""}</p>
        <ul>{data.versions.filter((version) => version.document_id === document.id)
          .sort((a, b) => b.version_number - a.version_number).map((version) => <li key={version.id}>
            <a className="text-blue-700 underline" href={`/api/client/documents/download?workspace=${encodeURIComponent(workspace)}&version=${encodeURIComponent(version.id)}`}>
              Download version {version.version_number}: {version.original_filename}
            </a>
          </li>)}</ul>
        {!document.archived_at && <button className="rounded-lg border border-slate-300 px-3 py-2" disabled={busy}
          onClick={() => void setLink(document.id, false)}>Remove link</button>}
      </li>)}</ul>
      <label>Link an existing document <select className="rounded-lg border border-slate-300 px-3 py-2" value="" disabled={busy}
        onChange={(event) => { if (event.target.value) void setLink(event.target.value, true); }}>
        <option value="">Choose document</option>{data.documents.filter((document) => !document.archived_at && !linkedIds.has(document.id))
          .map((document) => <option key={document.id} value={document.id}>{document.display_name}</option>)}
      </select></label>
    </>}
  </section>;
}
