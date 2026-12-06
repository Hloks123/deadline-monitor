"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import useWorkspaceHref from "@/components/client/useWorkspaceHref";
import useClientWorkspaceData from "@/components/client/useClientWorkspaceData";
import useSelectedWorkspace from "@/components/client/useSelectedWorkspace";
import { calculateStatus, daysUntil } from "@/lib/recordStore";
import { loadOperationalMonitoredRecords } from "@/lib/monitoredRecords/repository";
import { buildMonitoredRecordCreateUrl } from "@/lib/monitoredRecordsUrlBuilder";
import type { ClientRecord } from "@/lib/clientWorkspace";

function ClientRecordsContent() {
  const workspaceHref = useWorkspaceHref();
  const params = useSearchParams();
  const initialFilter = params.get("filter");
  const { role, ready, authOrganisationId } = useClientWorkspaceData();
  const { workspaceId } = useSelectedWorkspace();
  const canAccessRecords = ready && (role === "client_administrator" || role === "client_user") &&
    !!workspaceId && authOrganisationId === workspaceId;
  const [workspaceRecords, setWorkspaceRecords] = useState<{
    workspaceId: string;
    records: ClientRecord[];
    error?: string;
  } | null>(null);
  useEffect(() => {
    if (!canAccessRecords) return;
    let active = true;
    void loadOperationalMonitoredRecords(authOrganisationId).then(
      (records) => {
        if (active) setWorkspaceRecords({ workspaceId: authOrganisationId, records });
      },
      (error: unknown) => {
        if (active) setWorkspaceRecords({
          workspaceId: authOrganisationId,
          records: [],
          error: error instanceof Error ? error.message : "Records could not be loaded.",
        });
      },
    );
    return () => { active = false; };
  }, [canAccessRecords, authOrganisationId]);
  const records = useMemo(() => canAccessRecords && workspaceRecords?.workspaceId === authOrganisationId
    ? workspaceRecords.records : [], [canAccessRecords, workspaceRecords, authOrganisationId]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"expiry" | "name">("expiry");
  const [showSecondaryCategory, setShowSecondaryCategory] = useState(true);
  const [quickFilter, setQuickFilter] = useState(() => {
    if (initialFilter === "expired") return "expired";
    if (initialFilter === "due-week") return "7";
    if (initialFilter === "due-month") return "30";
    return "all";
  });
  const [deepLinkFilter, setDeepLinkFilter] = useState(initialFilter);

  const quickFilters = [
    ["all", "All"],
    ["current", "Current"],
    ["7", "Expiring in 7 days"],
    ["30", "Expiring in 30 days"],
    ["60", "Expiring in 60 days"],
    ["90", "Expiring in 90 days"],
    ["expired", "Expired"],
  ];

  const visible = useMemo(() => records.filter((record) => {
    const status = calculateStatus(record);
    const daysToExpiry = daysUntil(record.expiryDate);
    const matchesQuickFilter = quickFilter === "expired" ? status === "Expired"
      : quickFilter === "current" ? status === "Current"
      : quickFilter === "all" ? true
      : daysToExpiry >= 0 && daysToExpiry <= Number(quickFilter);
    const matchesDeepLink = !["awaiting", "attention", "due-soon"].includes(deepLinkFilter || "") ||
      (deepLinkFilter === "awaiting" ? status === "Awaiting client" || status === "Awaiting confirmation"
        : deepLinkFilter === "due-soon" ? status === "Due soon"
        : status === "Expired" || status === "Due soon" || status === "Awaiting client" || status === "Awaiting confirmation" || daysUntil(record.followUp) <= 0);
    return matchesQuickFilter && matchesDeepLink && `${record.name} ${record.referenceNumber || ""} ${record.category} ${record.category2} ${record.nextAction || ""}`.toLowerCase().includes(search.trim().toLowerCase());
  }).sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) :
    (a.expiryDate || "9999").localeCompare(b.expiryDate || "9999") || a.name.localeCompare(b.name)),
  [records, deepLinkFilter, quickFilter, search, sort]);

  return (
    <ClientWorkspaceShell title="My Records">
      <div className="space-y-5 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div><h2 className="text-xl font-bold text-slate-950">Monitored records</h2><p className="mt-1 text-sm text-slate-600">Records for your selected Workspace.</p></div>
          <div className="flex flex-wrap gap-3">
            <label className="sm:w-80"><span className="sr-only">Search company records</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search records" className="min-h-[44px] w-full cursor-text rounded-xl border border-slate-300 px-4" /></label>
            {canAccessRecords && <Link href={buildMonitoredRecordCreateUrl(authOrganisationId, true)} className="inline-flex min-h-[44px] items-center rounded-xl bg-teal-600 px-5 font-semibold text-white hover:bg-teal-700">+ Add monitored record</Link>}
          </div>
        </div>
        {canAccessRecords && workspaceRecords?.workspaceId === authOrganisationId && workspaceRecords.error && (
          <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-700">{workspaceRecords.error}</p>
        )}
        <div className="flex flex-wrap items-center gap-2" aria-label="Record controls">
          <label>Filter <select value={quickFilter} onChange={(event) => { setQuickFilter(event.target.value); setDeepLinkFilter(null); }} className="rounded border border-slate-300 bg-white px-2 py-1">
            {quickFilters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {deepLinkFilter && <button type="button" className="rounded border border-slate-300 bg-white" onClick={() => { setDeepLinkFilter(null); setQuickFilter("all"); }}>Clear linked filter</button>}
          <label>Sort <select value={sort} onChange={(event) => setSort(event.target.value === "name" ? "name" : "expiry")} className="rounded border border-slate-300 bg-white px-2 py-1">
            <option value="expiry">Expiry</option><option value="name">Name</option>
          </select></label>
          <details className="relative"><summary className="rounded border border-slate-300 bg-white px-3 py-2">Settings</summary>
            <label className="block rounded border border-slate-200 bg-white p-2"><input type="checkbox" checked={showSecondaryCategory} onChange={(event) => setShowSecondaryCategory(event.target.checked)} /> Show secondary category</label>
          </details>
        </div>
        <section aria-label="My monitored records" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
          <table className="dm-data-table w-full min-w-[850px] text-left">
            <thead><tr>{["Record", "Category", "Expiry", "Days Remaining", "Status", "Risk", "Next Action"].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-200">
            {visible.map((record) => {
              const status = calculateStatus(record);
              const daysRemaining = daysUntil(record.expiryDate);
              const statusClass = status === "Expired" ? "border-red-200 bg-red-50 text-red-800"
                : status === "Current" ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : status === "Awaiting confirmation" || status === "Awaiting client" ? "border-violet-200 bg-violet-50 text-violet-800"
                : status === "Paused" ? "border-slate-200 bg-slate-100 text-slate-700"
                : "border-amber-200 bg-amber-50 text-amber-900";
              const daysLabel = daysRemaining === Number.POSITIVE_INFINITY ? "Not set"
                : daysRemaining < 0 ? `Expired ${Math.abs(daysRemaining)} ${Math.abs(daysRemaining) === 1 ? "day" : "days"} ago`
                : daysRemaining === 0 ? "Due today"
                : `${daysRemaining} days remaining`;
              const nextAction = status === "Awaiting client" ? "Confirm replacement date"
                : status === "Expired" ? "Provide replacement expiry"
                : status === "Due soon" ? "Review upcoming expiry"
                : record.followUp ? `Follow-up ${record.followUp}` : "No action due";
              return (
                <tr key={record.id}>
                  <td><Link href={workspaceHref(`/client/records/${record.id}`)} className="font-semibold text-teal-800 underline hover:text-teal-950">{record.name}</Link></td>
                  <td>{record.category}{showSecondaryCategory && record.category2 ? ` · ${record.category2}` : ""}</td>
                  <td>{record.expiryDate || "Not set"}</td>
                  <td>{daysLabel}</td>
                  <td><span className={`rounded-full border px-2 py-1 text-xs font-bold ${statusClass}`}>{status}</span></td>
                  <td>{record.risk}</td>
                  <td>{nextAction}</td>
                </tr>
              );
            })}
            {canAccessRecords && workspaceRecords?.workspaceId !== authOrganisationId ? (
              <tr><td colSpan={7} role="status" className="p-8 text-center text-slate-500">Loading records...</td></tr>
            ) : visible.length === 0 && !(canAccessRecords && workspaceRecords?.error) && (
              <tr><td colSpan={7} className="p-8 text-center text-slate-500">{records.length === 0 ? "No records are available for this organisation." : "No records match this filter or search."}</td></tr>
            )}
            </tbody>
          </table>
          </div>
        </section>
      </div>
    </ClientWorkspaceShell>
  );
}

export default function ClientRecordsPage() {
  return <Suspense fallback={<p role="status" className="p-8 text-slate-600">Loading records...</p>}><ClientRecordsContent /></Suspense>;
}
