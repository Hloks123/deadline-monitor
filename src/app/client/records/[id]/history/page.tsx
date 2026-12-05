"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import useSelectedWorkspace from "@/components/client/useSelectedWorkspace";
import {
  httpMonitoredRecordRepository,
} from "@/lib/monitoredRecords/repository";
import type { MonitoredRecordAuditHistory } from "@/lib/monitoredRecords/auditHistory";
import { buildMonitoredRecordDetailUrl } from "@/lib/monitoredRecordsUrlBuilder";

function RecordHistory() {
  const { id } = useParams<{ id: string }>();
  const { workspaceId } = useSelectedWorkspace();
  const [state, setState] = useState<{
    workspaceId: string;
    recordId: string;
    history?: MonitoredRecordAuditHistory;
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    void httpMonitoredRecordRepository.auditHistory(workspaceId, id).then(
      (history) => { if (active) setState({ workspaceId, recordId: id, history }); },
      (error: unknown) => {
        if (active) setState({
          workspaceId,
          recordId: id,
          error: error instanceof Error ? error.message : "Record history could not be loaded.",
        });
      },
    );
    return () => { active = false; };
  }, [workspaceId, id]);

  const current = state?.workspaceId === workspaceId && state.recordId === id ? state : null;
  return (
    <ClientWorkspaceShell title="Record history" actions={
      <Link href={buildMonitoredRecordDetailUrl(id, workspaceId, true)} className="font-semibold text-white underline">
        Back to record
      </Link>
    }>
      <div className="space-y-4 p-6">
        {current?.error ? <p role="alert">{current.error}</p> : !current?.history ? (
          <p role="status">Loading record history...</p>
        ) : current.history.events.length === 0 ? (
          <p>No record history found.</p>
        ) : (
          <ul className="space-y-3">
            {current.history.events.map((event) => (
              <li key={event.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="font-semibold">{event.action}</p>
                <p>{event.summary}</p>
                <p className="text-sm text-slate-600">{event.actorLabel} · {event.date}</p>
                {event.changes.map((change) => (
                  <p key={change.field} className="text-sm">{change.label}: {change.summary}</p>
                ))}
              </li>
            ))}
          </ul>
        )}
        {current?.history?.truncated && <p>Only the most recent history is shown.</p>}
      </div>
    </ClientWorkspaceShell>
  );
}

export default function RecordHistoryPage() {
  return <Suspense fallback={<p role="status">Loading record history...</p>}><RecordHistory /></Suspense>;
}
