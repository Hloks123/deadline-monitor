"use client";

import { useCallback, useEffect, useState } from "react";
import { clientBusinessToday } from "@/lib/clientWorkspaceSelectors";
import { getDocumentExpiry, type DocumentRenewalStatus } from "@/lib/documents/documentExpiry";
import { isDocumentObject as object, loadDocumentList, updateWorkspaceDocument } from "@/lib/documents/clientData";
import { isDocumentAuditEvent, type DocumentAuditEvent } from "@/lib/documents/workspaceAudit";
import DocumentUpload, { loadDocumentOptions, type Named } from "./DocumentUpload";

export type Document = {
  id: string;
  folder_id: string | null;
  display_name: string;
  category: string;
  issue_date: string | null;
  expiry_date: string | null;
  responsible_user_id: string | null;
  renewal_status: DocumentRenewalStatus;
  archived_at: string | null;
};
type Version = { id: string; document_id: string; version_number: number; original_filename: string; checksum: string; content_type: string; uploaded_by: string };
type Requirement = { id: string; name: string; document_id: string | null };
type Audit = DocumentAuditEvent;
type RecordLink = { document_id: string; record_id: string };
type UploadResult = { id: string; batch_id: string; original_filename: string; status: string; version_id: string | null; updated_at: string; error_code: string | null };
export type Folder = { id: string; parent_id: string | null; name: string; template_key: string | null; archived_at: string | null };
type Lists = { documents: Document[]; versions: Version[]; requirements: Requirement[]; audit: Audit[]; links: RecordLink[]; uploadResults: UploadResult[]; options: { team: Named[]; records: Named[] } };

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}
function isDocument(value: unknown): value is Document {
  return object(value) && typeof value.id === "string" && nullableString(value.folder_id) &&
    typeof value.display_name === "string" && typeof value.category === "string" &&
    nullableString(value.issue_date) && nullableString(value.expiry_date) &&
    nullableString(value.responsible_user_id) && nullableString(value.archived_at) &&
    (value.renewal_status === "none" || value.renewal_status === "pending" || value.renewal_status === "renewed");
}
function isVersion(value: unknown): value is Version {
  return object(value) && typeof value.id === "string" && typeof value.document_id === "string" &&
    typeof value.version_number === "number" && typeof value.original_filename === "string" &&
    typeof value.checksum === "string" && typeof value.content_type === "string" && typeof value.uploaded_by === "string";
}
function isRequirement(value: unknown): value is Requirement {
  return object(value) && typeof value.id === "string" && typeof value.name === "string" && nullableString(value.document_id);
}
function isRecordLink(value: unknown): value is RecordLink {
  return object(value) && typeof value.document_id === "string" && typeof value.record_id === "string";
}
function isUploadResult(value: unknown): value is UploadResult {
  return object(value) && typeof value.id === "string" && typeof value.batch_id === "string" &&
    typeof value.original_filename === "string" && typeof value.status === "string" &&
    nullableString(value.version_id) && typeof value.updated_at === "string" && nullableString(value.error_code);
}
export function DocumentEditor({ document, folders, team, busy, save, cancel }: {
  document: Document; folders: Folder[]; team: Named[]; busy: boolean;
  save: (operation: object) => Promise<boolean>; cancel: () => void;
}) {
  const [name, setName] = useState(document.display_name);
  const [category, setCategory] = useState(document.category);
  const [folder, setFolder] = useState(document.folder_id ?? "");
  const [issue, setIssue] = useState(document.issue_date ?? "");
  const [expiry, setExpiry] = useState(document.expiry_date ?? "");
  const [responsible, setResponsible] = useState(document.responsible_user_id ?? "");
  const [renewal, setRenewal] = useState<DocumentRenewalStatus>(document.renewal_status);
  const input = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
  const button = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50";
  return <form className="flex flex-wrap gap-2" onSubmit={(event) => {
    event.preventDefault();
    void save({ operation: "metadata", renewal, metadata: {
      documentId: document.id, folderId: folder || null, displayName: name, category,
      issueDate: issue || null, expiryDate: expiry || null, responsibleId: responsible || null, recordIds: [],
    } }).then((success) => { if (success) cancel(); });
  }}>
    <label>Name <input required maxLength={200} className={input} value={name} onChange={(event) => setName(event.target.value)} /></label>
    <label>Category <input maxLength={200} className={input} value={category} onChange={(event) => setCategory(event.target.value)} /></label>
    <label>Folder <select className={input} value={folder} onChange={(event) => setFolder(event.target.value)}>
      <option value="">Unfiled</option>{folders.filter((item) => !item.archived_at).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label>Issue date <input className={input} type="date" value={issue} onChange={(event) => setIssue(event.target.value)} /></label>
    <label>Expiry date <input className={input} type="date" value={expiry} onChange={(event) => setExpiry(event.target.value)} /></label>
    <label>Responsible person <select className={input} value={responsible} onChange={(event) => setResponsible(event.target.value)}>
      <option value="">Unassigned</option>{responsible && !team.some((member) => member.id === responsible) && <option value={responsible}>Inactive member</option>}
      {team.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
    </select></label>
    <label>Renewal <select className={input} value={renewal} onChange={(event) => {
      const value = event.target.value;
      if (value === "none" || value === "pending" || value === "renewed") setRenewal(value);
    }}><option value="none">None</option><option value="pending">Pending</option><option value="renewed">Renewed</option></select></label>
    <button className={button} disabled={busy}>Save details</button><button type="button" className={button} disabled={busy} onClick={cancel}>Cancel</button>
  </form>;
}

export default function DocumentMonitoring({ workspace, folders, createFolder, refreshFolders, includeUpload = true }: {
  workspace: string; folders: Folder[];
  createFolder: (name: string, parent: string | null, template: string | null) => Promise<string>;
  refreshFolders: () => Promise<void>;
  includeUpload?: boolean;
}) {
  const [lists, setLists] = useState<Lists | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [folder, setFolder] = useState("");
  const [status, setStatus] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [requirement, setRequirement] = useState("");
  const [editing, setEditing] = useState("");
  const [category, setCategory] = useState("");
  const [fileType, setFileType] = useState("");
  const [uploader, setUploader] = useState("");
  const [responsible, setResponsible] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [record, setRecord] = useState("");
  const today = clientBusinessToday();

  const load = useCallback(async () => {
    const [documents, versions, requirements, audit, links, uploadResults, options] = await Promise.all([
      loadDocumentList(workspace, "documents", isDocument), loadDocumentList(workspace, "versions", isVersion),
      loadDocumentList(workspace, "requirements", isRequirement), loadDocumentList(workspace, "audit", isDocumentAuditEvent),
      loadDocumentList(workspace, "links", isRecordLink), loadDocumentList(workspace, "results", isUploadResult),
      loadDocumentOptions(workspace),
    ]);
    setLists({ documents, versions, requirements, audit, links, uploadResults, options });
  }, [workspace]);
  useEffect(() => {
    let active = true;
    const frame = window.requestAnimationFrame(() => {
      void load().catch(() => { if (active) setError("Document monitoring could not be loaded."); });
    });
    return () => { active = false; window.cancelAnimationFrame(frame); };
  }, [load]);
  async function run(operation: object) {
    setBusy(true);
    setError("");
    try { await updateWorkspaceDocument(workspace, operation); await load(); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Document operation failed."); return false; }
    finally { setBusy(false); }
  }
  function state(document: Document) {
    return getDocumentExpiry(document.expiry_date, today, [90, 60, 30, 7], document.renewal_status);
  }
  const button = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50";
  const input = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
  const filtered = (lists?.documents ?? []).filter((document) => {
    if (Boolean(document.archived_at) !== showArchived) return false;
    if (folder && document.folder_id !== folder) return false;
    if (status && state(document).status !== status && document.renewal_status !== status) return false;
    if (category && !document.category.toLowerCase().includes(category.toLowerCase())) return false;
    if (responsible && document.responsible_user_id !== responsible) return false;
    if (expiryDate && document.expiry_date !== expiryDate) return false;
    if (record && !lists?.links.some((link) => link.document_id === document.id && link.record_id === record)) return false;
    const documentVersions = (lists?.versions ?? []).filter((version) => version.document_id === document.id);
    if (fileType && !documentVersions.some((version) => version.content_type.toLowerCase().includes(fileType.toLowerCase()))) return false;
    if (uploader && !documentVersions.some((version) => version.uploaded_by === uploader)) return false;
    const filenames = documentVersions.map((version) => version.original_filename);
    return [document.display_name, document.category, ...filenames].join(" ").toLowerCase().includes(search.toLowerCase());
  });
  return <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
    <h2 className="text-lg font-bold">Document monitoring</h2>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {!lists ? <p>Loading document monitoring...</p> : <>
      {includeUpload && <DocumentUpload workspace={workspace} folders={folders} versions={lists.versions} activeDocumentIds={lists.documents.filter((document) => !document.archived_at).map((document) => document.id)} options={lists.options}
        createFolder={createFolder} refresh={async () => { await Promise.all([load(), refreshFolders()]); }} />}
      <div className="flex flex-wrap gap-2">
        <label>Search <input className={input} type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label>Folder <select className={input} value={folder} onChange={(event) => setFolder(event.target.value)}>
          <option value="">All folders</option>{folders.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Status <select className={input} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option><option value="current">Current</option><option value="expiring_soon">Expiring soon</option>
          <option value="expired">Expired</option><option value="no_expiry">No expiry</option><option value="pending">Renewal pending</option>
        </select></label>
        <label>Category <input className={input} value={category} onChange={(event) => setCategory(event.target.value)} /></label>
        <label>Document type <input className={input} value={fileType} onChange={(event) => setFileType(event.target.value)} placeholder="MIME type" /></label>
        <label>Uploader <select className={input} value={uploader} onChange={(event) => setUploader(event.target.value)}>
          <option value="">All uploaders</option>{lists.options.team.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
        </select></label>
        <label>Responsible <select className={input} value={responsible} onChange={(event) => setResponsible(event.target.value)}>
          <option value="">All people</option>{lists.options.team.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
        </select></label>
        <label>Expiry date <input className={input} type="date" value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} /></label>
        <label>Linked record <select className={input} value={record} onChange={(event) => setRecord(event.target.value)}>
          <option value="">All records</option>{lists.options.records.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} /> Recycle bin</label>
      </div>
      {filtered.length === 0 && <p>No documents match these filters.</p>}
      <ul className="divide-y divide-slate-100">{filtered.map((document) => {
        const expiry = state(document);
        const versions = lists.versions.filter((version) => version.document_id === document.id).sort((a, b) => b.version_number - a.version_number);
        return <li key={document.id} className="space-y-2 py-3">
          <p className="font-semibold">{document.display_name} · {document.category || "Uncategorised"}{document.archived_at ? " · Deleted" : ""}</p>
          <p className="text-sm">Expiry: {document.expiry_date ?? "Not set (review needed)"} · {expiry.status.replaceAll("_", " ")}
            {document.renewal_status === "pending" ? " · Renewal pending" : ""}</p>
          <ul>{versions.map((version) => <li key={version.id}>
            <a className="text-blue-700 underline" href={`/api/client/documents/download?workspace=${encodeURIComponent(workspace)}&version=${encodeURIComponent(version.id)}`}>
              Download version {version.version_number}: {version.original_filename}
            </a>
          </li>)}</ul>
          <p>Linked monitored records:</p>
          <ul>{lists.links.filter((link) => link.document_id === document.id).map((link) => <li key={link.record_id}>
            <a className="text-blue-700 underline" href={`/client/records/${encodeURIComponent(link.record_id)}?workspace=${encodeURIComponent(workspace)}`}>
              {lists.options.records.find((record) => record.id === link.record_id)?.name ?? "Unavailable record"}
            </a>{" "}
            {!document.archived_at && <button className={button} disabled={busy} onClick={() => void run({
              operation: "unlink", documentId: document.id, recordId: link.record_id,
            })}>Remove link</button>}
          </li>)}</ul>
          {!document.archived_at && <label>Link monitored record <select className={input} value="" disabled={busy}
            onChange={(event) => {
              if (event.target.value) void run({ operation: "link", documentId: document.id, recordId: event.target.value });
            }}><option value="">Choose record</option>{lists.options.records.filter((record) =>
              !lists.links.some((link) => link.document_id === document.id && link.record_id === record.id)).map((record) =>
              <option key={record.id} value={record.id}>{record.name}</option>)}</select></label>}
          <button className={button} disabled={busy} onClick={() => void run({
            operation: document.archived_at ? "restore" : "archive", documentId: document.id,
          })}>{document.archived_at ? "Restore within 30 days" : "Delete"}</button>
          {!document.archived_at && <button className={button} disabled={busy} onClick={() => setEditing(document.id)}>Edit details</button>}
          {editing === document.id && !document.archived_at && <DocumentEditor document={document} folders={folders} team={lists.options.team}
            busy={busy} save={run} cancel={() => setEditing("")} />}
        </li>;
      })}</ul>
      <h3 className="font-bold">Required documents</h3>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => {
        event.preventDefault();
        void run({ operation: "requirement", requirementId: null, documentId: null, name: requirement, remove: false })
          .then((success) => { if (success) setRequirement(""); });
      }}>
        <label>Requirement <input required maxLength={200} className={input} value={requirement} onChange={(event) => setRequirement(event.target.value)} /></label>
        <button className={button} disabled={busy}>Add requirement</button>
      </form>
      <ul className="divide-y divide-slate-100">{lists.requirements.map((item) => {
        const document = lists.documents.find((entry) => entry.id === item.document_id && !entry.archived_at);
        const documentState = document ? state(document).status : null;
        const description = !document ? "Missing" : document.renewal_status === "pending" ? "Renewal pending" :
          documentState === "current" ? "Uploaded" : documentState === "no_expiry" ? "Uploaded · expiry review needed" : documentState?.replaceAll("_", " ");
        return <li className="space-y-2 py-3" key={item.id}>
          <p>{item.name} · {description}</p>
          <label>Linked document <select className={input} value={document?.id ?? ""} disabled={busy} onChange={(event) => void run({
            operation: "requirement", requirementId: item.id, documentId: event.target.value || null, name: item.name, remove: false,
          })}><option value="">Missing</option>{lists.documents.filter((entry) => !entry.archived_at).map((entry) => <option key={entry.id} value={entry.id}>{entry.display_name}</option>)}</select></label>
          <button className={button} disabled={busy} onClick={() => void run({
            operation: "requirement", requirementId: item.id, documentId: null, name: item.name, remove: true,
          })}>Remove requirement</button>
        </li>;
      })}</ul>
      <details><summary className="cursor-pointer font-bold">Document and folder audit history</summary>
        <ul className="divide-y divide-slate-100">{[...lists.audit].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((event) =>
          <li className="py-2 text-sm" key={event.id}>{event.created_at} · {event.entity_type} {event.entity_id} · {event.action === "archive" || event.action === "archived" ? "Deleted" : event.action === "restore" || event.action === "restored" ? "Restored" : event.action} · Actor {event.actor_id}</li>)}</ul>
      </details>
      <details><summary className="cursor-pointer font-bold">Bulk upload history</summary>
        <ul className="divide-y divide-slate-100">{[...lists.uploadResults].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((item) =>
          <li className="flex flex-wrap gap-2 py-2 text-sm" key={item.id}>
            <span>{item.updated_at} · {item.original_filename} · {item.status}{item.error_code ? ` (${item.error_code})` : ""}</span>
            {item.version_id && <a className="text-blue-700 underline"
              href={`/api/client/documents/download?workspace=${encodeURIComponent(workspace)}&version=${encodeURIComponent(item.version_id)}`}>Download result</a>}
          </li>)}
        </ul>
      </details>
    </>}
  </section>;
}
