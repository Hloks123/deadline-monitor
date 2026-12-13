"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createServerBackedMyWorkApi,
  emptyServerBackedMyWorkData,
  ServerBackedMyWorkData,
  ServerChecklistRunItem,
  ServerChecklistTemplate,
  ServerRecurringTask,
  ServerTaskOccurrence,
  ServerWorkRole,
} from "@/lib/serverBackedMyWorkApi";

type ServerWorkTab = "tasks" | "checklists" | "recurring" | "completed";
type OccurrenceAction = "start" | "complete" | "skip" | "fail" | "retry";
type ChecklistDraft = {
  status: ServerChecklistRunItem["status"];
  note: string;
};

const api = createServerBackedMyWorkApi();
const checklistStatuses: ServerChecklistRunItem["status"][] = [
  "Not Started",
  "In Progress",
  "Scheduled",
  "Awaiting Confirmation",
  "Completed",
  "Skipped",
  "Blocked",
  "Overdue",
  "Carry Forward",
];
const weekdays = [
  ["Sunday", 0],
  ["Monday", 1],
  ["Tuesday", 2],
  ["Wednesday", 3],
  ["Thursday", 4],
  ["Friday", 5],
  ["Saturday", 6],
] as const;

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Server-backed work could not be completed.";
}

function statusLabel(status: string) {
  return status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function frequencyLabel(task: ServerRecurringTask) {
  if (task.frequency === "weekly" && task.weekdays.length) {
    return `Weekly · ${task.weekdays.map((day) => weekdays.find(([, value]) => value === day)?.[0] ?? day).join(", ")}`;
  }
  if (task.frequency === "monthly" && task.day_of_month) {
    return `Monthly · Day ${task.day_of_month}`;
  }
  if (task.frequency === "custom") {
    return `Every ${task.recurrence_interval} ${task.recurrence_interval_unit}${task.recurrence_interval === 1 ? "" : "s"}`;
  }
  return statusLabel(task.frequency);
}

function formatDate(value: string | null | undefined) {
  if (!value) return "Not recorded";
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium" }).format(parsed);
}

type Props = {
  enabled: boolean;
  tab: ServerWorkTab;
  workspaceId: string;
  workspaceReady: boolean;
  workspaceError?: string;
  role?: ServerWorkRole;
};

export default function ServerBackedMyWorkView({
  enabled,
  tab,
  workspaceId,
  workspaceReady,
  workspaceError,
  role,
}: Props) {
  const [data, setData] = useState<ServerBackedMyWorkData>(
    emptyServerBackedMyWorkData,
  );
  const [dataWorkspaceId, setDataWorkspaceId] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadNumber, setReloadNumber] = useState(0);
  const requestId = useRef(0);

  const loadWorkspace = useCallback(async () => {
    const currentRequest = ++requestId.current;
    if (!enabled) {
      setLoading(false);
      setDataWorkspaceId("");
      return;
    }
    if (!workspaceReady) {
      setLoading(false);
      setData(emptyServerBackedMyWorkData());
      setDataWorkspaceId("");
      if (workspaceError) setError(workspaceError);
      return;
    }
    if (!workspaceId) {
      setLoading(false);
      setData(emptyServerBackedMyWorkData());
      setDataWorkspaceId("");
      setError("Select an authorised Workspace before loading server-backed work.");
      return;
    }

    setLoading(true);
    setError("");
    setNotice("");
    setData(emptyServerBackedMyWorkData());
    setDataWorkspaceId("");
    try {
      const nextData = await api.load(workspaceId);
      if (requestId.current !== currentRequest) return;
      setData(nextData);
      setDataWorkspaceId(workspaceId);
    } catch (loadError) {
      if (requestId.current !== currentRequest) return;
      setError(errorMessage(loadError));
    } finally {
      if (requestId.current === currentRequest) setLoading(false);
    }
  }, [enabled, workspaceError, workspaceId, workspaceReady]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadWorkspace();
    });
    return () => {
      active = false;
      requestId.current += 1;
    };
  }, [loadWorkspace, reloadNumber]);

  async function mutate(
    action: () => Promise<unknown>,
    successMessage: string,
  ): Promise<boolean> {
    if (!workspaceId || dataWorkspaceId !== workspaceId) {
      setError("The selected Workspace data is not ready. Refresh before making changes.");
      return false;
    }
    setBusy(true);
    setError("");
    setNotice("");
    let saved = false;
    try {
      await action();
      saved = true;
      const refreshed = await api.load(workspaceId);
      setData(refreshed);
      setDataWorkspaceId(workspaceId);
      setNotice(successMessage);
      return true;
    } catch (mutationError) {
      const detail = errorMessage(mutationError);
      setError(saved
        ? `The change may have been saved, but the latest Workspace data could not be refreshed. Refresh before retrying. ${detail}`
        : detail);
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!enabled) {
    return (
      <p role="status" className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
        Server-backed My Work is disabled. Existing browser data has not been changed.
      </p>
    );
  }

  if (workspaceError) {
    return (
      <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        {workspaceError}
      </p>
    );
  }

  if (!workspaceReady && !workspaceError) {
    return <p role="status" className="p-4 text-slate-600">Loading Workspace access…</p>;
  }

  if (!workspaceId) {
    return (
      <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        Select an authorised Workspace before loading server-backed work.
      </p>
    );
  }

  if (loading && dataWorkspaceId !== workspaceId) {
    return <p role="status" className="p-4 text-slate-600">Loading server-backed Workspace work…</p>;
  }

  if (dataWorkspaceId !== workspaceId && error) {
    return (
      <div className="space-y-3">
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>
        <button type="button" onClick={() => setReloadNumber((value) => value + 1)} className="min-h-10 rounded-lg border border-slate-300 px-4 font-semibold text-slate-800">
          Retry server request
        </button>
      </div>
    );
  }

  if (dataWorkspaceId !== workspaceId) {
    return <p role="status" className="p-4 text-slate-600">Waiting for an authorised Workspace selection…</p>;
  }

  return (
    <div className="space-y-5">
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
      <div className="flex justify-end">
        <button
          type="button"
          disabled={busy || loading}
          onClick={() => setReloadNumber((value) => value + 1)}
          className="min-h-9 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
        >
          Refresh server data
        </button>
      </div>
      {tab === "tasks" && (
        <OccurrenceList
          data={data}
          role={role}
          busy={busy}
          onAction={(occurrence, action, note, evidence) =>
            mutate(
              () => api.updateOccurrence(workspaceId, {
                occurrenceId: occurrence.id,
                expectedVersion: occurrence.version,
                action,
                note,
                evidence,
              }),
              `Occurrence ${action === "complete" ? "completed" : action === "skip" ? "skipped" : action === "start" ? "started" : action === "retry" ? "retried" : "updated"} on the server.`,
            )
          }
        />
      )}
      {tab === "recurring" && (
        <RecurringSchedules
          data={data}
          role={role}
          busy={busy}
          onCreate={(input) => mutate(
            () => api.createRecurringTask(workspaceId, input),
            "Recurring schedule saved on the server.",
          )}
          onStatusChange={(task, status) => mutate(
            () => api.updateRecurringTaskStatus(workspaceId, task, status),
            `Schedule ${status === "active" ? "activated" : "paused"} on the server.`,
          )}
        />
      )}
      {tab === "checklists" && (
        <Checklists
          data={data}
          role={role}
          busy={busy}
          onCreateTemplate={(input) => mutate(
            () => api.createChecklistTemplate(workspaceId, input),
            "Checklist template saved on the server.",
          )}
          onTemplateStatus={(template, active) => mutate(
            () => api.updateChecklistTemplate(workspaceId, template, active),
            `Checklist template ${active ? "activated" : "deactivated"}.`,
          )}
          onCreateRun={(input) => mutate(
            () => api.createChecklistRun(workspaceId, input),
            "Checklist run created from the selected server template.",
          )}
          onUpdateItem={(input) => mutate(
            () => api.updateChecklistItem(workspaceId, input),
            "Checklist completion update saved on the server.",
          )}
        />
      )}
      {tab === "completed" && <CompletionHistory data={data} />}
      {loading && <p role="status" className="text-sm text-slate-600">Refreshing Workspace data…</p>}
    </div>
  );
}

function OccurrenceList({
  data,
  role,
  busy,
  onAction,
}: {
  data: ServerBackedMyWorkData;
  role?: ServerWorkRole;
  busy: boolean;
  onAction: (
    occurrence: ServerTaskOccurrence,
    action: OccurrenceAction,
    note?: string,
    evidence?: string,
  ) => Promise<boolean>;
}) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [evidence, setEvidence] = useState<Record<string, string>>({});
  const taskMap = useMemo(() => new Map(data.tasks.map((task) => [task.id, task])), [data.tasks]);
  const peopleMap = useMemo(() => new Map(data.people.map((person) => [person.id, person.name])), [data.people]);
  const manager = role === "client_administrator";

  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-xl font-bold text-slate-950">Task occurrences</h2>
        <p className="mt-1 text-sm text-slate-600">Occurrence actions are version-checked and saved to the selected Workspace.</p>
      </header>
      {data.occurrences.length === 0 && (
        <p className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
          No generated task occurrences are available. Recurrence generation is not enabled yet; no local occurrence data was substituted.
        </p>
      )}
      <div className="space-y-3">
        {data.occurrences.map((occurrence) => {
          const task = taskMap.get(occurrence.recurring_task_id);
          const terminal = ["completed", "skipped", "cancelled"].includes(occurrence.status);
          const note = notes[occurrence.id] ?? "";
          const proof = evidence[occurrence.id] ?? "";
          return (
            <article key={occurrence.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-slate-950">{task?.name ?? "Recurring task"}</h3>
                  <p className="mt-1 text-sm text-slate-600">
                    Due {formatDate(occurrence.scheduled_for)} · {occurrence.due_at.slice(11, 16)} · {peopleMap.get(occurrence.owner_responsible_person_id ?? "") ?? "Unassigned"}
                  </p>
                </div>
                <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-700">{statusLabel(occurrence.status)}</span>
              </div>
              {occurrence.completion_evidence && <p className="mt-3 text-sm text-slate-700"><strong>Evidence:</strong> {occurrence.completion_evidence}</p>}
              {occurrence.skipped_reason && <p className="mt-3 text-sm text-slate-700"><strong>Skip reason:</strong> {occurrence.skipped_reason}</p>}
              {!terminal && (
                <div className="mt-4 space-y-3">
                  {task?.requires_completion_evidence && (
                    <label className="block text-sm font-semibold text-slate-700">
                      Completion evidence
                      <textarea value={proof} maxLength={4000} rows={2} onChange={(event) => setEvidence((current) => ({ ...current, [occurrence.id]: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                    </label>
                  )}
                  {((manager && ["failed", "in_progress", "overdue", "upcoming", "due_today"].includes(occurrence.status)) ||
                    (!manager && task?.client_can_skip)) && (
                    <label className="block text-sm font-semibold text-slate-700">
                      {occurrence.status === "failed" ? "Retry note (optional)" : "Reason or note"}
                      <input value={note} maxLength={1000} onChange={(event) => setNotes((current) => ({ ...current, [occurrence.id]: event.target.value }))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" />
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {occurrence.status === "failed" && manager ? (
                      <button disabled={busy} type="button" onClick={() => void onAction(occurrence, "retry", note)} className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Retry</button>
                    ) : occurrence.status !== "in_progress" && occurrence.status !== "failed" ? (
                      <button disabled={busy} type="button" onClick={() => void onAction(occurrence, "start")} className="min-h-10 rounded-lg border border-slate-300 px-4 font-semibold disabled:opacity-50">Start</button>
                    ) : null}
                    <button
                      disabled={busy || Boolean(task?.requires_completion_evidence && !proof.trim())}
                      type="button"
                      onClick={() => void onAction(occurrence, "complete", undefined, proof.trim())}
                      className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50"
                    >Complete</button>
                    {(manager || task?.client_can_skip) && (
                      <button
                        disabled={busy || !note.trim()}
                        type="button"
                        onClick={() => void onAction(occurrence, "skip", note.trim())}
                        className="min-h-10 rounded-lg border border-amber-300 px-4 font-semibold text-amber-900 disabled:opacity-50"
                      >Skip</button>
                    )}
                    {manager && (
                      <button disabled={busy || !note.trim()} type="button" onClick={() => void onAction(occurrence, "fail", note.trim())} className="min-h-10 rounded-lg border border-red-300 px-4 font-semibold text-red-800 disabled:opacity-50">Mark failed</button>
                    )}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function RecurringSchedules({
  data,
  role,
  busy,
  onCreate,
  onStatusChange,
}: {
  data: ServerBackedMyWorkData;
  role?: ServerWorkRole;
  busy: boolean;
  onCreate: (input: Parameters<ReturnType<typeof createServerBackedMyWorkApi>["createRecurringTask"]>[1]) => Promise<boolean>;
  onStatusChange: (task: ServerRecurringTask, status: ServerRecurringTask["status"]) => Promise<boolean>;
}) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [frequency, setFrequency] = useState<ServerRecurringTask["frequency"]>("monthly");
  const [startDate, setStartDate] = useState(localDate());
  const [dueTime, setDueTime] = useState("17:00");
  const [timezone, setTimezone] = useState("Africa/Johannesburg");
  const [priority, setPriority] = useState<ServerRecurringTask["priority"]>("medium");
  const [ownerId, setOwnerId] = useState("");
  const [monthDay, setMonthDay] = useState("1");
  const [interval, setInterval] = useState("1");
  const [intervalUnit, setIntervalUnit] = useState<"day" | "week" | "month" | "year">("week");
  const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>([1]);
  const [requiresEvidence, setRequiresEvidence] = useState(false);
  const [clientVisible, setClientVisible] = useState(true);
  const [clientCanSkip, setClientCanSkip] = useState(false);
  const isManager = role === "client_administrator";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const success = await onCreate({
      name,
      description,
      ownerId: ownerId || null,
      priority,
      recurrence: {
        frequency,
        weekdays: frequency === "weekly" ? selectedWeekdays : [],
        dayOfMonth: frequency === "monthly" ? Number(monthDay) : null,
        interval: frequency === "custom" ? Number(interval) : null,
        intervalUnit: frequency === "custom" ? intervalUnit : null,
      },
      startDate,
      dueTime,
      timezone,
      requiresCompletionEvidence: requiresEvidence,
      requiresConsultantReview: false,
      clientVisible,
      clientCanSkip,
    });
    if (success) {
      setName("");
      setDescription("");
      setShowForm(false);
    }
  }

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-950">Recurring schedules</h2>
          <p className="mt-1 text-sm text-slate-600">Schedules and occurrences are loaded from this Workspace’s server APIs.</p>
        </div>
        {isManager && <button type="button" onClick={() => setShowForm((value) => !value)} className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white">{showForm ? "Cancel" : "New schedule"}</button>}
      </header>
      {isManager && showForm && (
        <form onSubmit={(event) => void submit(event)} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
          <label className="text-sm font-semibold text-slate-700">Schedule name<input required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
          <label className="text-sm font-semibold text-slate-700">Frequency<select value={frequency} onChange={(event) => setFrequency(event.target.value as ServerRecurringTask["frequency"])} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3">{["once", "daily", "weekdays", "weekly", "monthly", "month_end", "quarterly", "annually", "custom"].map((item) => <option key={item} value={item}>{statusLabel(item)}</option>)}</select></label>
          <label className="text-sm font-semibold text-slate-700">Start date<input required type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
          <label className="text-sm font-semibold text-slate-700">Due time<input required type="time" value={dueTime} onChange={(event) => setDueTime(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
          <label className="text-sm font-semibold text-slate-700">Workspace timezone<input required maxLength={100} value={timezone} onChange={(event) => setTimezone(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" placeholder="Africa/Johannesburg" /></label>
          <label className="text-sm font-semibold text-slate-700">Priority<select value={priority} onChange={(event) => setPriority(event.target.value as ServerRecurringTask["priority"])} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3">{["low", "medium", "high", "critical"].map((item) => <option key={item} value={item}>{statusLabel(item)}</option>)}</select></label>
          {frequency === "monthly" && <label className="text-sm font-semibold text-slate-700">Day of month<input type="number" min={1} max={31} value={monthDay} onChange={(event) => setMonthDay(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>}
          {frequency === "weekly" && <fieldset className="sm:col-span-2"><legend className="text-sm font-semibold text-slate-700">Repeat on</legend><div className="mt-2 flex flex-wrap gap-3">{weekdays.map(([day, value]) => <label key={day} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={selectedWeekdays.includes(value)} onChange={(event) => setSelectedWeekdays((current) => event.target.checked ? [...new Set([...current, value])] : current.filter((entry) => entry !== value))} />{day}</label>)}</div></fieldset>}
          {frequency === "custom" && <div className="grid grid-cols-2 gap-3"><label className="text-sm font-semibold text-slate-700">Every<input type="number" min={1} max={365} value={interval} onChange={(event) => setInterval(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label><label className="text-sm font-semibold text-slate-700">Unit<select value={intervalUnit} onChange={(event) => setIntervalUnit(event.target.value as typeof intervalUnit)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3">{["day", "week", "month", "year"].map((item) => <option key={item} value={item}>{item}</option>)}</select></label></div>}
          <label className="text-sm font-semibold text-slate-700">Owner<select value={ownerId} onChange={(event) => setOwnerId(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3"><option value="">Unassigned</option>{data.people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
          <label className="text-sm font-semibold text-slate-700">Description<textarea maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <div className="flex flex-wrap gap-4 sm:col-span-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={clientVisible} onChange={(event) => setClientVisible(event.target.checked)} />Visible to Workspace Members</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={requiresEvidence} onChange={(event) => setRequiresEvidence(event.target.checked)} />Require completion evidence</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={clientCanSkip} onChange={(event) => setClientCanSkip(event.target.checked)} />Allow Members to skip</label>
          </div>
          <div className="sm:col-span-2"><button disabled={busy || (frequency === "weekly" && selectedWeekdays.length === 0)} type="submit" className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Save server schedule</button></div>
        </form>
      )}
      {data.tasks.length === 0 ? (
        <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">No recurring schedules are available for this Workspace.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>{["Schedule", "Owner", "Repeats", "Start date", "Priority", "Status", "Actions"].map((heading) => <th key={heading} className="px-3 py-3">{heading}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">{data.tasks.map((task) => (
              <tr key={task.id}>
                <td className="px-3 py-3 font-semibold">{task.name}{task.requires_completion_evidence && <span className="block text-xs font-normal text-slate-500">Completion evidence required</span>}</td>
                <td className="px-3 py-3">{data.people.find((person) => person.id === task.owner_responsible_person_id)?.name ?? "Unassigned"}</td>
                <td className="px-3 py-3">{frequencyLabel(task)}</td>
                <td className="px-3 py-3">{formatDate(task.start_date)} · {task.due_time}</td>
                <td className="px-3 py-3 capitalize">{task.priority}</td>
                <td className="px-3 py-3">{statusLabel(task.status)}</td>
                <td className="px-3 py-3">{isManager && ["active", "paused"].includes(task.status) && <button disabled={busy} type="button" onClick={() => void onStatusChange(task, task.status === "active" ? "paused" : "active")} className="rounded border border-slate-300 px-3 py-1.5 font-semibold disabled:opacity-50">{task.status === "active" ? "Pause" : "Activate"}</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">Occurrence generation remains a separate, deferred step. Saving a schedule does not create local or server occurrences automatically.</p>
    </section>
  );
}

function Checklists({
  data,
  role,
  busy,
  onCreateTemplate,
  onTemplateStatus,
  onCreateRun,
  onUpdateItem,
}: {
  data: ServerBackedMyWorkData;
  role?: ServerWorkRole;
  busy: boolean;
  onCreateTemplate: (input: Parameters<ReturnType<typeof createServerBackedMyWorkApi>["createChecklistTemplate"]>[1]) => Promise<boolean>;
  onTemplateStatus: (template: ServerChecklistTemplate, active: boolean) => Promise<boolean>;
  onCreateRun: (input: Parameters<ReturnType<typeof createServerBackedMyWorkApi>["createChecklistRun"]>[1]) => Promise<boolean>;
  onUpdateItem: (input: Parameters<ReturnType<typeof createServerBackedMyWorkApi>["updateChecklistItem"]>[1]) => Promise<boolean>;
}) {
  const [showTemplateForm, setShowTemplateForm] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateDescription, setTemplateDescription] = useState("");
  const [templateItems, setTemplateItems] = useState<Array<{
    title: string;
    responsiblePersonId: string;
    targetDate: string;
    targetTime: string;
    clientCanSkip: boolean;
    priority: "High" | "Medium" | "Low";
  }>>([{ title: "", responsiblePersonId: "", targetDate: "", targetTime: "", clientCanSkip: false, priority: "Medium" }]);
  const [scheduledFor, setScheduledFor] = useState(localDate());
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [drafts, setDrafts] = useState<Record<string, ChecklistDraft>>({});
  const manager = role === "client_administrator";

  async function createTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const success = await onCreateTemplate({
      name: templateName,
      description: templateDescription,
      items: templateItems.map((item) => ({
        title: item.title,
        responsiblePersonId: item.responsiblePersonId || null,
        targetDate: item.targetDate || null,
        targetTime: item.targetTime || null,
        clientCanSkip: item.clientCanSkip,
        priority: item.priority,
      })),
    });
    if (success) {
      setTemplateName("");
      setTemplateDescription("");
      setTemplateItems([{ title: "", responsiblePersonId: "", targetDate: "", targetTime: "", clientCanSkip: false, priority: "Medium" }]);
      setShowTemplateForm(false);
    }
  }

  async function createRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTemplateId) return;
    const success = await onCreateRun({
      templateId: selectedTemplateId,
      scheduledFor,
      assignedToResponsiblePersonId: assignedTo || null,
    });
    if (success) setAssignedTo("");
  }

  function updateDraft(item: ServerChecklistRunItem, change: Partial<ChecklistDraft>) {
    setDrafts((current) => ({
      ...current,
      [item.id]: {
        status: current[item.id]?.status ?? item.status,
        note: current[item.id]?.note ?? item.progress_notes,
        ...change,
      },
    }));
  }

  async function saveItem(item: ServerChecklistRunItem) {
    const draft = drafts[item.id] ?? { status: item.status, note: item.progress_notes };
    if (["Completed", "Blocked", "Skipped", "Carry Forward"].includes(draft.status) && !draft.note.trim()) {
      return;
    }
    const success = await onUpdateItem({
      runItemId: item.id,
      expectedVersion: item.version,
      status: draft.status,
      progressNotes: draft.note,
      completionEvidence: draft.status === "Completed" ? draft.note : item.completion_evidence,
      blockedReason: draft.status === "Blocked" ? draft.note : item.blocked_reason,
      carryForwardReason: draft.status === "Carry Forward" ? draft.note : item.carry_forward_reason,
    });
    if (success) {
      setDrafts((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
    }
  }

  const managerStatuses = checklistStatuses;
  const memberStatuses: ServerChecklistRunItem["status"][] = [
    "In Progress",
    "Completed",
    "Skipped",
    "Blocked",
  ];

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-950">Workspace checklists</h2>
          <p className="mt-1 text-sm text-slate-600">Templates, generated runs, item updates and completion history use server storage.</p>
        </div>
        {manager && <button type="button" onClick={() => setShowTemplateForm((value) => !value)} className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white">{showTemplateForm ? "Cancel" : "New template"}</button>}
      </header>
      {manager && showTemplateForm && (
        <form onSubmit={(event) => void createTemplate(event)} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold text-slate-700">Template name<input required maxLength={160} value={templateName} onChange={(event) => setTemplateName(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
            <label className="text-sm font-semibold text-slate-700">Description<textarea maxLength={2000} value={templateDescription} onChange={(event) => setTemplateDescription(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          </div>
          {templateItems.map((item, index) => (
            <fieldset key={index} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
              <legend className="px-1 text-sm font-bold text-slate-700">Checklist item {index + 1}</legend>
              <label className="text-sm font-semibold text-slate-700">Item title<input required maxLength={500} value={item.title} onChange={(event) => setTemplateItems((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, title: event.target.value } : entry))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
              <label className="text-sm font-semibold text-slate-700">Responsible person<select value={item.responsiblePersonId} onChange={(event) => setTemplateItems((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, responsiblePersonId: event.target.value } : entry))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3"><option value="">Unassigned</option>{data.people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
              <label className="text-sm font-semibold text-slate-700">Target date<input type="date" value={item.targetDate} onChange={(event) => setTemplateItems((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, targetDate: event.target.value } : entry))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
              <label className="text-sm font-semibold text-slate-700">Target time<input type="time" value={item.targetTime} onChange={(event) => setTemplateItems((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, targetTime: event.target.value } : entry))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
              <label className="text-sm font-semibold text-slate-700">Priority<select value={item.priority} onChange={(event) => setTemplateItems((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, priority: event.target.value as typeof entry.priority } : entry))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3">{["High", "Medium", "Low"].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={item.clientCanSkip} onChange={(event) => setTemplateItems((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, clientCanSkip: event.target.checked } : entry))} />Member can skip</label>
                {templateItems.length > 1 && <button type="button" onClick={() => setTemplateItems((current) => current.filter((_, itemIndex) => itemIndex !== index))} className="text-sm font-semibold text-red-700">Remove item</button>}
              </div>
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setTemplateItems((current) => [...current, { title: "", responsiblePersonId: "", targetDate: "", targetTime: "", clientCanSkip: false, priority: "Medium" }])} className="min-h-10 rounded-lg border border-slate-300 px-4 font-semibold">Add item</button>
            <button disabled={busy} type="submit" className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Save server template</button>
          </div>
        </form>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="font-bold text-slate-950">Templates</h3>
          {data.templates.length === 0 && <p className="text-sm text-slate-600">No server checklist templates are available.</p>}
          {data.templates.map((template) => (
            <article key={template.id} className="rounded-lg border border-slate-200 p-3">
              <div className="flex items-start justify-between gap-3">
                <div><h4 className="font-semibold">{template.name}</h4><p className="text-sm text-slate-600">{template.description || `${template.items.length} checklist item${template.items.length === 1 ? "" : "s"}`}</p></div>
                <span className="text-xs font-bold text-slate-600">{template.active ? "Active" : "Inactive"}</span>
              </div>
              {manager && <button disabled={busy} type="button" onClick={() => void onTemplateStatus(template, !template.active)} className="mt-3 rounded border border-slate-300 px-3 py-1.5 text-sm font-semibold disabled:opacity-50">{template.active ? "Deactivate" : "Activate"}</button>}
            </article>
          ))}
        </section>
        {manager && (
          <form onSubmit={(event) => void createRun(event)} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="font-bold text-slate-950">Create checklist run</h3>
            <label className="block text-sm font-semibold text-slate-700">Template<select required value={selectedTemplateId} onChange={(event) => setSelectedTemplateId(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3"><option value="">Choose an active template</option>{data.templates.filter((template) => template.active).map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}</select></label>
            <label className="block text-sm font-semibold text-slate-700">Scheduled date<input required type="date" value={scheduledFor} onChange={(event) => setScheduledFor(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
            <label className="block text-sm font-semibold text-slate-700">Assign run to<select value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3"><option value="">Unassigned</option>{data.people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
            <button disabled={busy || data.templates.every((template) => !template.active)} type="submit" className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Create run</button>
          </form>
        )}
      </div>
      <section className="space-y-3">
        <h3 className="font-bold text-slate-950">Checklist runs</h3>
        {data.runs.length === 0 && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">No server checklist runs are assigned or available.</p>}
        {data.runs.map((run) => (
          <article key={run.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <header className="mb-3 flex flex-wrap justify-between gap-2"><h4 className="font-bold">{run.template_name} · {formatDate(run.scheduled_for)}</h4><span className="text-sm text-slate-600">{run.status}</span></header>
            <div className="space-y-3">
              {run.items.map((item) => {
                const draft = drafts[item.id] ?? { status: item.status, note: item.progress_notes };
                const statusOptions = manager ? managerStatuses : [...new Set([item.status, ...memberStatuses])];
                const requiredNote = ["Completed", "Blocked", "Skipped", "Carry Forward"].includes(draft.status);
                return (
                  <div key={item.id} className="grid gap-2 rounded-lg border border-slate-100 p-3 sm:grid-cols-[1fr_180px]">
                    <div><p className="font-semibold">{item.title}</p><p className="text-xs text-slate-600">{item.target_date ? formatDate(item.target_date) : "No target date"} · {item.priority}{item.completion_evidence && <span className="block">Evidence: {item.completion_evidence}</span>}</p></div>
                    <label className="text-sm font-semibold text-slate-700">Status<select value={draft.status} onChange={(event) => updateDraft(item, { status: event.target.value as ServerChecklistRunItem["status"] })} className="mt-1 min-h-9 w-full rounded border border-slate-300 px-2">{statusOptions.map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
                    {draft.status !== item.status && (
                      <div className="space-y-2 sm:col-span-2">
                        <label className="block text-sm font-semibold text-slate-700">{requiredNote ? "Evidence or reason (required)" : "Progress note"}<textarea maxLength={draft.status === "Completed" ? 4000 : 2000} value={draft.note} rows={2} onChange={(event) => updateDraft(item, { note: event.target.value })} className="mt-1 w-full rounded border border-slate-300 px-3 py-2" /></label>
                        <button disabled={busy || (requiredNote && !draft.note.trim())} type="button" onClick={() => void saveItem(item)} className="min-h-9 rounded-lg bg-teal-700 px-3 text-sm font-semibold text-white disabled:opacity-50">Save status</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </article>
        ))}
      </section>
    </section>
  );
}

function CompletionHistory({ data }: { data: ServerBackedMyWorkData }) {
  const completedOccurrences = data.occurrences.filter((item) => item.status === "completed");
  const items = data.runs.flatMap((run) => run.items.map((item) => ({ ...item, runName: run.template_name })));
  const itemMap = new Map(items.map((item) => [item.id, item]));
  return (
    <section className="space-y-4">
      <header><h2 className="text-xl font-bold text-slate-950">Server completion history</h2><p className="mt-1 text-sm text-slate-600">Completion events are retrieved from the selected Workspace and are not read from browser storage.</p></header>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>{["Work", "Type", "Date", "Transition", "Evidence / note"].map((heading) => <th key={heading} className="px-3 py-3">{heading}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {data.completions.map((completion) => {
              const item = itemMap.get(completion.run_item_id);
              return <tr key={completion.id}><td className="px-3 py-3 font-semibold">{item?.title ?? "Checklist item"}</td><td className="px-3 py-3">{item?.runName ?? "Checklist"}</td><td className="px-3 py-3">{formatDate(completion.created_at)}</td><td className="px-3 py-3">{completion.previous_status} → {completion.new_status}</td><td className="px-3 py-3">{completion.note || item?.completion_evidence || "—"}</td></tr>;
            })}
            {completedOccurrences.map((occurrence) => {
              const task = data.tasks.find((candidate) => candidate.id === occurrence.recurring_task_id);
              return <tr key={`occurrence-${occurrence.id}`}><td className="px-3 py-3 font-semibold">{task?.name ?? "Recurring task"}</td><td className="px-3 py-3">Recurring occurrence</td><td className="px-3 py-3">{formatDate(occurrence.completed_at ?? occurrence.scheduled_for)}</td><td className="px-3 py-3">Completed</td><td className="px-3 py-3">{occurrence.completion_evidence || "—"}</td></tr>;
            })}
            {data.completions.length + completedOccurrences.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No server completion records yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
