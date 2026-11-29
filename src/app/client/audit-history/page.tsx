"use client";

import {
  Suspense,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useSearchParams } from "next/navigation";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import {
  getAuditEvents,
  type AuditEvent,
} from "@/lib/recordStore";
import {
  selectWorkspaceAuditEvents,
} from "@/lib/monitoredRecords/auditHistory";

function formatAuditDate(value: string) {
  if (!value) return "Date unavailable";

  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  }).format(parsed);
}

function ClientAuditHistoryContent() {
  const searchParams = useSearchParams();

  const selectedWorkspaceId =
    searchParams.get("workspace")?.trim() ?? "";

  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [search, setSearch] = useState("");

  useEffect(() => {
    function loadEvents() {
      setEvents(
        selectWorkspaceAuditEvents(
          getAuditEvents(),
          selectedWorkspaceId,
        ),
      );
    }

    loadEvents();

    window.addEventListener(
      "deadline-monitor-updated",
      loadEvents,
    );

    return () => {
      window.removeEventListener(
        "deadline-monitor-updated",
        loadEvents,
      );
    };
  }, [selectedWorkspaceId]);

  const filteredEvents = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return events;

    return events.filter((event) =>
      [
        event.recordName,
        event.organisation,
        event.user,
        event.action,
        event.field,
        event.entityType,
        event.entityName,
        event.context,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [events, search]);

  return (
    <ClientWorkspaceShell title="Audit History">
      <div className="space-y-5 p-4 sm:p-6 lg:p-8">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <p className="text-sm font-semibold uppercase tracking-wide text-teal-700">
            Deadline-Monitor
          </p>

          <h2 className="mt-2 text-2xl font-bold text-slate-950">
            Workspace audit history
          </h2>

          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            Review material activity belonging only to the selected Workspace.
          </p>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 p-4 sm:p-5">
            <label className="block max-w-xl">
              <span className="text-sm font-semibold text-slate-700">
                Search audit history
              </span>

              <input
                type="search"
                value={search}
                onChange={(event) =>
                  setSearch(event.target.value)
                }
                placeholder="Search action, record or user"
                className="mt-2 min-h-[44px] w-full rounded-xl border border-slate-300 px-4 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
              />
            </label>
          </div>

          {!selectedWorkspaceId ? (
            <p
              role="alert"
              className="m-5 rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950"
            >
              Select a Workspace before opening Audit History.
            </p>
          ) : filteredEvents.length === 0 ? (
            <div className="p-10 text-center">
              <p className="font-semibold text-slate-900">
                No Workspace audit events found
              </p>

              <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-500">
                Events from other Workspaces and legacy events without a
                verified Workspace identifier are not displayed.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredEvents.map((event) => (
                <article
                  key={event.id}
                  className="grid gap-3 p-4 sm:p-5 lg:grid-cols-[180px_1fr]"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-700">
                      {formatAuditDate(
                        event.timestamp || event.date,
                      )}
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      {event.user || "System"}
                    </p>
                  </div>

                  <div>
                    <p className="font-semibold text-slate-950">
                      {event.action}
                    </p>

                    <p className="mt-1 text-sm text-slate-600">
                      {event.entityName ||
                        event.recordName ||
                        "Workspace activity"}
                    </p>

                    {event.context && (
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-500">
                        {event.context}
                      </p>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <aside className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h3 className="font-semibold text-amber-950">
            Audit trail control
          </h3>

          <p className="mt-2 text-sm leading-6 text-amber-900">
            Audit entries should remain append-only. Corrections should create
            a new event rather than altering historical activity.
          </p>
        </aside>
      </div>
    </ClientWorkspaceShell>
  );
}

export default function ClientAuditHistoryPage() {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-8 text-slate-600">
          Loading Workspace audit history...
        </p>
      }
    >
      <ClientAuditHistoryContent />
    </Suspense>
  );
}
