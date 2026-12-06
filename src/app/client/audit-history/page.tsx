"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import useSelectedWorkspace from "@/components/client/useSelectedWorkspace";
import { loadDocumentList, isDocumentObject } from "@/lib/documents/clientData";
import { isDocumentAuditEvent, mapDocumentAuditEvent } from "@/lib/documents/workspaceAudit";
import { parseMonitoredRecordAuditHistory, selectWorkspaceAuditEvents } from "@/lib/monitoredRecords/auditHistory";
import { getAuditEvents } from "@/lib/recordStore";

type Event = {
  id: string;
  date: string;
  user: string;
  action: string;
  item: string;
  details: string;
  legacyDate?: boolean;
};
type Named = { id: string; name: string };
const button = "cursor-pointer rounded border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700";
const field = "rounded border border-slate-300 bg-white px-2 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700";

function isNamed(value: unknown): value is Named {
  return isDocumentObject(value) && typeof value.id === "string" && typeof value.name === "string";
}
function isDocumentName(value: unknown): value is { id: string; display_name: string } {
  return isDocumentObject(value) && typeof value.id === "string" && typeof value.display_name === "string";
}
function dateLabel(value: string, legacyDate = false) {
  if (legacyDate) return value || "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value || "Date unavailable" : new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg",
  }).format(date);
}
function localDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Africa/Johannesburg",
  }).formatToParts(date);
  const part = (name: string) => parts.find((item) => item.type === name)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

async function loadRecordEvents(workspace: string): Promise<Event[]> {
  const events: Event[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
    const response = await fetch(`/api/client/audit-history?workspace=${encodeURIComponent(workspace)}${page}`, { cache: "no-store" });
    const result: unknown = await response.json();
    if (!response.ok || !isDocumentObject(result) || !Array.isArray(result.events) ||
        !(result.nextCursor === null || (typeof result.nextCursor === "string" && (!cursor || result.nextCursor > cursor)))) {
      throw new Error("Monitored-record audit information could not be loaded.");
    }
    for (const raw of result.events) {
      if (!isDocumentObject(raw) || typeof raw.recordId !== "string") throw new Error("Invalid audit event.");
      const parsed = parseMonitoredRecordAuditHistory({ organisationName: "", events: [raw], truncated: false }, raw.recordId).events[0];
      events.push({
        id: `record:${parsed.id}`, date: parsed.date, legacyDate: parsed.dateKind === "legacy_text", user: parsed.actorLabel || "System",
        action: parsed.action, item: parsed.recordName || `Record ${parsed.recordId}`,
        details: parsed.changes.length ? parsed.changes.map((change) =>
          change.previousValue === null || change.newValue === null ? change.summary :
            `${change.label}: ${change.previousValue} → ${change.newValue}`).join("\n") : parsed.summary,
      });
    }
    if (result.nextCursor === null) return events;
    if (typeof result.nextCursor !== "string") throw new Error("Invalid audit page.");
    cursor = result.nextCursor;
  }
}

function EventDialog({ event, workspace, close }: { event: Event; workspace: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="dm-explorer-dialog" aria-label="Audit event details" onCancel={(event) => {
    event.preventDefault(); close();
  }}>
    <header className="dm-dialog-header"><h2>Event details</h2><button type="button" onClick={close}>Close</button></header>
    <div className="dm-dialog-body space-y-2 text-sm">
      <p><strong>Date and time:</strong> {dateLabel(event.date, event.legacyDate)}</p>
      <p><strong>User:</strong> {event.user}</p>
      <p><strong>Action:</strong> {event.action}</p>
      <p><strong>Item:</strong> {event.item}</p>
      <p><strong>Workspace ID:</strong> {workspace}</p>
      {event.details && <p className="whitespace-pre-wrap"><strong>Details:</strong> {event.details}</p>}
    </div>
  </dialog>;
}

function AuditRegister({ workspace }: { workspace: string }) {
  const [result, setResult] = useState<{ events: Event[]; localEvents: Event[]; error: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [user, setUser] = useState("all");
  const [action, setAction] = useState("all");
  const [range, setRange] = useState("all");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [selected, setSelected] = useState<Event | null>(null);

  const reload = useCallback(() => { setResult(null); setRevision((value) => value + 1); }, []);
  useEffect(() => {
    if (!workspace) return;
    let active = true;
    async function load() {
      try {
        const [audit, recordEvents, documents, folderResponse, workspaceResponse] = await Promise.all([
          loadDocumentList(workspace, "audit", isDocumentAuditEvent),
          loadRecordEvents(workspace),
          loadDocumentList(workspace, "documents", isDocumentName),
          fetch(`/api/client/documents/folders?workspace=${encodeURIComponent(workspace)}`, { cache: "no-store" }),
          fetch(`/api/client/workspace?workspace=${encodeURIComponent(workspace)}`, { cache: "no-store" }),
        ]);
        const folders: unknown = await folderResponse.json();
        const members: unknown = await workspaceResponse.json();
        if (!folderResponse.ok || !isDocumentObject(folders) || !Array.isArray(folders.folders) ||
            !folders.folders.every(isNamed) || !workspaceResponse.ok || !isDocumentObject(members) ||
            members.status !== "authorized" || !Array.isArray(members.team) || !members.team.every(isNamed)) {
          throw new Error("Invalid Workspace audit response.");
        }
        const documentNames = new Map(documents.map((item) => [item.id, item.display_name]));
        const folderNames = new Map((folders.folders as Named[]).map((item) => [item.id, item.name]));
        const userNames = new Map((members.team as Named[]).map((item) => [item.id, item.name]));
        const documentEvents: Event[] = audit.map((event) =>
          mapDocumentAuditEvent(event, documentNames, folderNames, userNames));
        const localEvents: Event[] = selectWorkspaceAuditEvents(getAuditEvents(), workspace).map((event) => ({
          id: `local:${event.id}`, date: event.timestamp || event.date,
          user: event.user || "System", action: event.action,
          item: event.entityName || event.recordName || "Workspace activity", details: event.context || "",
        }));
        if (active) setResult({ events: [...documentEvents, ...recordEvents], localEvents, error: "" });
      } catch (error) {
        console.error("Could not load Workspace audit history.", error);
        if (active) setResult({ events: [], localEvents: [], error: "Workspace audit history could not be loaded. Please try again." });
      }
    }
    void load();
    return () => { active = false; };
  }, [workspace, revision]);

  const events = useMemo(() => [...(result?.events ?? [])].sort((a, b) => {
    const left = a.legacyDate ? NaN : Date.parse(a.date); const right = b.legacyDate ? NaN : Date.parse(b.date);
    return (Number.isNaN(right) ? 0 : right) - (Number.isNaN(left) ? 0 : left);
  }), [result]);
  const users = [...new Set(events.map((event) => event.user))].sort();
  const actions = [...new Set(events.map((event) => event.action))].sort();
  const today = localDate(new Date().toISOString());
  const date = new Date(`${today}T12:00:00Z`);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - (day === 0 ? 6 : day - 1));
  const rangeStart = range === "today" ? today : range === "week" ? date.toISOString().slice(0, 10) :
    range === "month" ? `${today.slice(0, 7)}-01` : range === "custom" ? start : "";
  const rangeEnd = range === "custom" ? end : range === "all" ? "" : today;
  const filtered = events.filter((event) => {
    const itemDate = event.legacyDate ? "" : localDate(event.date);
    return (!search.trim() || `${event.item} ${event.action} ${event.user} ${event.details}`.toLowerCase().includes(search.trim().toLowerCase())) &&
      (user === "all" || event.user === user) && (action === "all" || event.action === action) &&
      (!rangeStart || (itemDate && itemDate >= rangeStart)) && (!rangeEnd || (itemDate && itemDate <= rangeEnd));
  });
  const filtering = Boolean(search.trim() || user !== "all" || action !== "all" || range !== "all");
  const invalidRange = range === "custom" && Boolean(start && end && start > end);

  return <main className="mx-auto w-full max-w-[1500px] space-y-3 p-4">
    <header className="flex flex-wrap items-center gap-2">
      <h2 className="mr-auto text-xl font-bold">Audit History{result && !result.error ? ` (${events.length} Events)` : ""}</h2>
      <span title="Audit entries are append-only. Corrections create new events." aria-label="Audit entries are append-only">ⓘ</span>
      <button type="button" className={button} onClick={reload}>Refresh</button>
    </header>
    <div className="flex flex-wrap gap-2">
      <label className="sr-only" htmlFor="audit-search">Search audit history</label>
      <input id="audit-search" type="search" className={field} placeholder="Search item, action or user" value={search} onChange={(event) => setSearch(event.target.value)} />
      <label className="text-sm">User <select className={field} value={user} onChange={(event) => setUser(event.target.value)}><option value="all">All users</option>{users.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="text-sm">Action <select className={field} value={action} onChange={(event) => setAction(event.target.value)}><option value="all">All actions</option>{actions.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="text-sm">Date range <select className={field} value={range} onChange={(event) => setRange(event.target.value)}><option value="all">All dates</option><option value="today">Today</option><option value="week">This week</option><option value="month">This month</option><option value="custom">Custom range</option></select></label>
      {range === "custom" && <><label className="text-sm">From <input className={field} type="date" value={start} onChange={(event) => setStart(event.target.value)} /></label><label className="text-sm">To <input className={field} type="date" value={end} onChange={(event) => setEnd(event.target.value)} /></label></>}
    </div>
    {!workspace ? <p role="alert">Select a Workspace before opening Audit History.</p> :
      !result ? <p role="status">Loading Workspace audit history…</p> :
        result.error ? <p role="alert">{result.error}</p> : <>
          {filtering && <p className="text-sm text-slate-600">Showing {filtered.length} of {events.length} events</p>}
          {invalidRange && <p role="alert">The start date must be on or before the end date.</p>}
          {!invalidRange && <div className="dm-file-list-wrap rounded border border-slate-200 bg-white">
            <table className="dm-file-list"><thead><tr>{["Date & Time", "User", "Action", "Item", "Details"].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
              <tbody>{filtered.map((event) => <tr key={event.id}><td>{dateLabel(event.date, event.legacyDate)}</td><td>{event.user}</td><td>{event.action}</td><td>{event.item}</td><td><button className={button} type="button" onClick={() => setSelected(event)}>View</button></td></tr>)}
                {!filtered.length && <tr><td colSpan={5} className="text-center">{filtering ? "No activity matches your filters." : "No activity has been recorded for this Workspace."}</td></tr>}
              </tbody>
            </table>
          </div>}
          <p className="text-xs text-slate-600">Document, folder and active monitored-record events are shown. Refresh to include events added while loading. Historical document and folder names may reflect current names.</p>
          {result.localEvents.length > 0 && <details className="text-sm"><summary className="cursor-pointer">Legacy browser history ({result.localEvents.length})</summary>
            <p className="text-xs text-slate-600">Browser-local entries are not included in the server event count.</p>
            <ul>{result.localEvents.map((event) => <li key={event.id} className="border-b border-slate-200 py-1">{dateLabel(event.date)} · {event.user} · {event.action} · {event.item} {event.details}</li>)}</ul>
          </details>}
        </>}
    {selected && <EventDialog event={selected} workspace={workspace} close={() => setSelected(null)} />}
  </main>;
}

function ClientAuditHistoryContent() {
  const { workspaceId } = useSelectedWorkspace();
  return <ClientWorkspaceShell title="Audit History"><AuditRegister key={workspaceId} workspace={workspaceId} /></ClientWorkspaceShell>;
}

export default function ClientAuditHistoryPage() {
  return <Suspense fallback={<p role="status">Loading Workspace audit history…</p>}><ClientAuditHistoryContent /></Suspense>;
}
