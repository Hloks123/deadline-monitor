"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import useClientWorkspaceData, {
  CLIENT_ASSIGNED_TASKS_UPDATED_EVENT,
  isClientAssignedTask,
  type ClientAssignedTask,
} from "@/components/client/useClientWorkspaceData";
import ClientTaskProof from "@/components/client/work/ClientTaskProof";
import ClientTaskAssignmentOptions from "@/components/client/work/ClientTaskAssignmentOptions";
import Link from "next/link";
import useWorkspaceHref from "@/components/client/useWorkspaceHref";

const fieldClass = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900";

export default function ClientAssignedTasks({
  mode = "manager",
  includePrototypeWork = true,
  initialStatusFilter = "all",
}: {
  mode?: "manager" | "inbox";
  includePrototypeWork?: boolean;
  initialStatusFilter?: string;
}) {
  const {
  team,
  userId,
  authOrganisationId,
  assignedTasks: tasks,
  assignedTasksError,
  role,
  ready,
} = useClientWorkspaceData({ includePrototypeWork });
  const workspaceHref = useWorkspaceHref();
  const [assignedTo, setAssignedTo] = useState<string[] | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState<ClientAssignedTask["priority"]>("medium");
  const [requiresCompletionEvidence, setRequiresCompletionEvidence] = useState(false);
  const [voiceNote, setVoiceNote] = useState<Blob | null>(null);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const recordingStream = useRef<MediaStream | null>(null);
  const recordingChunks = useRef<Blob[]>([]);
  const discardRecording = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [formOpen, setFormOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState(initialStatusFilter);
  const [sort, setSort] = useState<"due" | "task">("due");
  const [showCreator, setShowCreator] = useState(true);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<string, boolean>>({});
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const [contextMenu, setContextMenu] = useState<{ taskId: string; x: number; y: number } | null>(null);
  const taskContextMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const taskId = new URLSearchParams(window.location.search).get("task");
      if (taskId) {
        setSelectedTaskId(taskId);
        setExpandedTaskIds((current) => ({ ...current, [taskId]: true }));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!contextMenu) return;
    taskContextMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    function dismiss(event: PointerEvent) {
      if (!taskContextMenuRef.current?.contains(event.target as Node)) setContextMenu(null);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [contextMenu]);
  const [taskDraft, setTaskDraft] = useState<{
    taskId: string;
    title: string;
    description: string;
    dueDate: string;
    priority: ClientAssignedTask["priority"];
  } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const voicePreview = useRef<HTMLAudioElement>(null);
  const taskCapabilitiesEnabled =
    process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";
  const taskLifecycleEnabled =
    process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true";
  useEffect(() => {
    if (!voiceNote || !voicePreview.current) return;
    const url = URL.createObjectURL(voiceNote);
    voicePreview.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [voiceNote]);

  useEffect(() => () => {
    recordingStream.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!element || !formOpen) return;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, [formOpen]);
  const eligibleAssignees = team.filter((member) => member.role === "client_user");
  const selectedAssignees = assignedTo ?? [];
  const visibleTasks = tasks.filter((task) =>
    (mode === "manager" ? task.created_by === userId : task.assigned_to === userId) &&
    (statusFilter === "all" || task.status === statusFilter) &&
    `${task.title} ${team.find((member) => member.id === task.assigned_to)?.name ?? ""}`.toLowerCase().includes(search.trim().toLowerCase())
  ).sort((a, b) => sort === "task" ? a.title.localeCompare(b.title) :
    (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || a.title.localeCompare(b.title));
  const selectedTask = visibleTasks.find((task) => task.id === selectedTaskId) ?? null;

  function openTask(taskId: string) {
    window.location.assign(workspaceHref(`/client/work/tasks/${encodeURIComponent(taskId)}`));
  }

  function selectTask(taskId: string) {
    setSelectedTaskId(taskId);
    setContextMenu(null);
  }

  function openTaskMenu(event: React.MouseEvent, taskId: string) {
    event.preventDefault();
    selectTask(taskId);
    setContextMenu({
      taskId,
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 210)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 160)),
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (voiceRecording) {
      setError("Stop the voice recording before assigning the task.");
      return;
    }
    if (selectedAssignees.length === 0) {
      setError("Choose at least one active employee to assign this task to.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let requestBody: BodyInit;
      const headers: Record<string, string> = {};
      if (voiceNote) {
        const contentType = voiceNote.type.split(";")[0] || "audio/webm";
        const extension = contentType === "audio/ogg"
          ? "ogg"
          : contentType === "audio/mp4"
            ? "m4a"
            : contentType === "audio/wav"
              ? "wav"
              : "webm";
        const formData = new FormData();
        formData.append("assignedTo", JSON.stringify(selectedAssignees));
        formData.append("title", title);
        formData.append("description", description);
        formData.append("dueDate", dueDate);
        formData.append("priority", priority);
        formData.append(
          "requiresCompletionEvidence",
          String(requiresCompletionEvidence),
        );
        formData.append(
          "voiceNote",
          new File([voiceNote], `task-voice-note.${extension}`, {
            type: voiceNote.type,
          }),
        );
        requestBody = formData;
      } else {
        headers["Content-Type"] = "application/json";
        requestBody = JSON.stringify({
          assignedTo: selectedAssignees,
          title,
          description,
          dueDate,
          priority,
          requiresCompletionEvidence,
        });
      }
      const response = await fetch(
  `/api/client/tasks?workspace=${encodeURIComponent(authOrganisationId)}`,
  {
        method: "POST",
        headers,
        body: requestBody,
      },
);
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "The task could not be assigned."));
      dispatchTaskRefresh(result);
      setTitle("");
      setDescription("");
      setDueDate("");
      setRequiresCompletionEvidence(false);
      setVoiceNote(null);
      setVoiceError("");
      setFormOpen(false);
      setNotice(`Task assigned to ${selectedAssignees.length} user${selectedAssignees.length === 1 ? "" : "s"}. Each can accept or reject independently.`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The task could not be assigned.");
    } finally {
      setBusy(false);
    }
  }

  async function startVoiceRecording() {
    setVoiceError("");
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setVoiceError("Voice recording is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStream.current = stream;
      recordingChunks.current = [];
      discardRecording.current = false;
      const preferredType = [
        "audio/webm;codecs=opus",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(
        stream,
        preferredType ? { mimeType: preferredType } : undefined,
      );
      mediaRecorder.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size === 0) return;
        recordingChunks.current.push(event.data);
        const size = recordingChunks.current.reduce(
          (total, chunk) => total + chunk.size,
          0,
        );
        if (size > 15 * 1024 * 1024) {
          discardRecording.current = true;
          setVoiceError("Voice recordings must be 15 MB or smaller.");
          recorder.stop();
        }
      };
      recorder.onstop = () => {
        if (!discardRecording.current) {
          const blob = new Blob(recordingChunks.current, {
            type: recorder.mimeType || "audio/webm",
          });
          if (blob.size > 0) setVoiceNote(blob);
        }
        recordingChunks.current = [];
        stream.getTracks().forEach((track) => track.stop());
        recordingStream.current = null;
        setVoiceRecording(false);
      };
      recorder.onerror = () => {
        setVoiceError("The voice recording could not be completed.");
        if (recorder.state !== "inactive") recorder.stop();
      };
      recorder.start(1000);
      setVoiceRecording(true);
    } catch (recordingError) {
      setVoiceError(
        recordingError instanceof DOMException &&
          recordingError.name === "NotAllowedError"
          ? "Microphone permission is required to record a voice note."
          : "The microphone could not be started.",
      );
      recordingStream.current?.getTracks().forEach((track) => track.stop());
      recordingStream.current = null;
    }
  }

  function stopVoiceRecording() {
    const recorder = mediaRecorder.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function deleteVoiceNote() {
    discardRecording.current = true;
    if (mediaRecorder.current?.state !== "inactive") {
      mediaRecorder.current?.stop();
    }
    setVoiceNote(null);
    setVoiceError("");
  }

  async function updateTask(
    task: ClientAssignedTask,
    action: "accept" | "reject" | "reassign" | "edit" | "update_status",
    assignedTo?: string,
    note?: string,
    details?: { title: string; description: string; dueDate: string; priority: ClientAssignedTask["priority"] },
    status?: string,
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
  `/api/client/tasks?workspace=${encodeURIComponent(authOrganisationId)}`,
  {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: task.id,
          expectedUpdatedAt: task.updated_at,
          action,
          status,
          assignedTo,
          note,
          ...details,
        }),
        },
);
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "The task could not be updated."));
      dispatchTaskRefresh(result);
      setNotice(action === "reassign" ? "Task reassigned." :
        action === "edit" ? "Task details updated." :
          action === "update_status" ? `Task status updated to ${status?.replaceAll("_", " ")}.` :
            `Task ${action}ed.`);
      if (action === "edit") setTaskDraft(null);
      if (action === "reject") {
        setRejectionReasons((current) => {
          const next = { ...current };
          delete next[task.id];
          return next;
        });
      }
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "The task could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "manager" && (!ready || role !== "client_administrator")) {
    return <p role="status">{ready ? "Company task assignments are available to Workspace Managers only." : "Loading Workspace access…"}</p>;
  }

  return (
    <section className="dm-explorer-subview" aria-label={mode === "manager" ? "Created tasks" : "Assigned tasks"}>
      <div>
        <h2 className="dm-section-heading">{mode === "manager" ? "Company task assignments" : "Tasks assigned to you"}</h2>
        {mode === "manager" && <p className="dm-supporting-text">Assignments you created. Each assigned user receives an independent task.</p>}
      </div>
      {(error || assignedTasksError) && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error || assignedTasksError}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      <div className="dm-explorer-toolbar" role="toolbar" aria-label="Task toolbar">
        <button type="button" className="dm-toolbar-button" disabled={!selectedTask} onClick={() => selectedTask && openTask(selectedTask.id)}>Open Task</button>
        {mode === "manager" && <>
          <button type="button" className="dm-toolbar-button" disabled={!selectedTask || selectedTask.created_by !== userId} onClick={() => selectedTask && selectedTask.created_by === userId && setTaskDraft({
            taskId: selectedTask.id, title: selectedTask.title, description: selectedTask.description ?? "",
            dueDate: selectedTask.due_date ?? "", priority: selectedTask.priority,
          })}>Edit Task</button>
          <button type="button" className="dm-toolbar-button" onClick={() => setFormOpen(true)}>Create Task</button>
        </>}
        {taskLifecycleEnabled && selectedTask &&
          (mode === "inbox" ? selectedTask.assigned_to === userId : selectedTask.created_by === userId) &&
          !["completed", "cancelled", "pending_acceptance", "rejected"].includes(selectedTask.status) &&
          <label className="dm-toolbar-button">Change Status
            <select aria-label="Change selected task status" value={selectedTask.status} onChange={(event) => void updateTask(selectedTask, "update_status", undefined, undefined, undefined, event.target.value)}>
              {[...new Set(["accepted", "not_started", "in_progress", "waiting", "under_review", ...(selectedTask.assigned_to === userId ? ["completed"] : []), ...(mode === "manager" ? ["cancelled"] : [])])].map((status) =>
                <option key={status} value={status} disabled={status === "accepted"}>{status.replaceAll("_", " ")}</option>)}
            </select>
          </label>}
        <button type="button" className="dm-toolbar-button" onClick={() => document.getElementById("assigned-task-search")?.focus()}>Search</button>
        <button type="button" className="dm-toolbar-button" onClick={() => document.getElementById("assigned-task-status-filter")?.focus()}>Filter</button>
        <label className="dm-toolbar-button">Sort
          <select aria-label="Sort tasks" value={sort} onChange={(event) => setSort(event.target.value === "task" ? "task" : "due")}><option value="due">Due date</option><option value="task">Task</option></select>
        </label>
        <button type="button" className="dm-toolbar-button dm-toolbar-refresh" onClick={() => window.dispatchEvent(new Event(CLIENT_ASSIGNED_TASKS_UPDATED_EVENT))}>Refresh</button>
      </div>
      <div className="dm-explorer-search" role="search">
        <label>Search tasks <input id="assigned-task-search" aria-label="Search tasks" type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label>Filter by status <select id="assigned-task-status-filter" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="pending_acceptance">Available</option><option value="accepted">Accepted</option><option value="not_started">Not started</option><option value="in_progress">In progress</option><option value="waiting">Waiting</option><option value="under_review">Under review</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="rejected">Rejected</option></select></label>
        <label><input type="checkbox" checked={showCreator} onChange={(event) => setShowCreator(event.target.checked)} /> Show task creator</label>
      </div>
      {mode === "manager" && formOpen && <dialog ref={dialog} className="dm-explorer-dialog" aria-label="Create task" onCancel={(event) => { event.preventDefault(); stopVoiceRecording(); setFormOpen(false); }}>
      <header className="dm-dialog-header"><h2>Create Task</h2><button type="button" aria-label="Close Create Task" title="Close" onClick={() => { stopVoiceRecording(); setFormOpen(false); }}>×</button></header>
      <div className="dm-dialog-body">
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      <form onSubmit={submit} className="mt-3 grid gap-3 md:grid-cols-2">
        <label className="text-sm font-semibold text-slate-700">Task title
          <input required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} className={`${fieldClass} mt-1`} />
        </label>
        <fieldset className="space-y-2 md:col-span-2">
          <legend className="text-sm font-semibold text-slate-700">Assign to (choose one or more active employees)</legend>
          <label className="flex min-h-10 items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={eligibleAssignees.length > 0 && eligibleAssignees.every((member) => selectedAssignees.includes(member.id))}
              onChange={(event) => setAssignedTo(event.target.checked ? eligibleAssignees.map((member) => member.id) : [])}
              className="size-4 accent-teal-700"
            />
            All active employees
          </label>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {eligibleAssignees.map((member) => (
              <label key={member.id} className="flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={selectedAssignees.includes(member.id)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setAssignedTo((current) => {
                      const selected = current ?? [];
                      return checked
                        ? [...new Set([...selected, member.id])]
                        : selected.filter((id) => id !== member.id);
                    });
                  }}
                  className="size-4 accent-teal-700"
                />
                {member.name}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="text-sm font-semibold text-slate-700">Due date
          <input required type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} className={`${fieldClass} mt-1`} />
        </label>
        <label className="text-sm font-semibold text-slate-700">Priority
          <select value={priority} onChange={(event) => setPriority(event.target.value as ClientAssignedTask["priority"])} className={`${fieldClass} mt-1`}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>{taskLifecycleEnabled && <option value="none">None</option>}
          </select>
        </label>
        <label className="text-sm font-semibold text-slate-700 md:col-span-2">Details
          <textarea maxLength={2000} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} className={`${fieldClass} mt-1 py-2`} />
        </label>
        {taskCapabilitiesEnabled && <ClientTaskAssignmentOptions
          requiresCompletionEvidence={requiresCompletionEvidence}
          onEvidenceChange={setRequiresCompletionEvidence}
          voiceRecording={voiceRecording}
          voiceNote={voiceNote}
          voiceError={voiceError}
          voicePreview={voicePreview}
          busy={busy}
          onStartRecording={() => void startVoiceRecording()}
          onStopRecording={stopVoiceRecording}
          onDeleteRecording={deleteVoiceNote}
        />}
        <div><button disabled={busy || eligibleAssignees.length === 0} type="submit" className="min-h-11 rounded-lg bg-teal-700 px-5 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">Assign task</button></div>
      </form>
      </div></dialog>}

      <div className="dm-file-list-wrap">
        <table className="dm-file-list">
        <thead><tr>{["Task", mode === "manager" ? "Assigned To" : "Assigned By", "Due Date", "Priority", "Status", "Actions"].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
        <tbody>
        {visibleTasks.map((task) => {
          const creator = team.find((member) => member.id === task.created_by);
          const assignee = team.find((member) => member.id === task.assigned_to);
          const assignedToCurrentUser = task.assigned_to === userId;
          const createdByCurrentUser = task.created_by === userId;
          return (
            <tr key={task.id} tabIndex={0} aria-selected={selectedTaskId === task.id} data-explorer-item
              onClick={(event) => {
                if ((event.target as HTMLElement).closest("button, a, input, select, textarea, summary, details")) return;
                selectTask(task.id);
              }}
              onDoubleClick={(event) => {
                if (!(event.target as HTMLElement).closest("button, a, input, select, textarea, summary, details")) openTask(task.id);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.target === event.currentTarget || (event.target as HTMLElement).closest("[data-task-select]"))) {
                  event.preventDefault();
                  openTask(task.id);
                }
              }}
              onContextMenu={(event) => openTaskMenu(event, task.id)}>
              <td><button type="button" data-task-select aria-pressed={selectedTaskId === task.id} onClick={() => selectTask(task.id)} onDoubleClick={() => openTask(task.id)} className="dm-file-name">{task.title}</button><button type="button" onClick={() => setExpandedTaskIds((current) => ({ ...current, [task.id]: !current[task.id] }))} aria-expanded={expandedTaskIds[task.id] === true} className="ml-2 text-xs font-medium text-slate-600 underline">Quick view</button>{showCreator && <span className="block text-xs text-slate-500">From {creator?.name || "Coworker"}</span>}</td>
              <td>{(mode === "manager" ? assignee?.name : creator?.name) || "Coworker"}</td><td>{task.due_date || "No due date"}</td><td>{task.priority}</td>
              <td>{task.status.replaceAll("_", " ")}</td>
              <td><details open={expandedTaskIds[task.id] === true} onToggle={(event) => {
                const isOpen = event.currentTarget.open;
                setExpandedTaskIds((current) => ({ ...current, [task.id]: isOpen }));
              }}><summary aria-label={`Actions for ${task.title}`} title={`Actions for ${task.title}`} className="rounded border border-slate-300 px-2">⋯</summary>
              {task.description && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{task.description}</p>}
              {task.response_note && <p className="mt-2 text-sm text-slate-600">Response: {task.response_note}</p>}
              {mode === "manager" && createdByCurrentUser && taskDraft?.taskId !== task.id && (
                <button
                  type="button"
                  onClick={() => setTaskDraft({
                    taskId: task.id,
                    title: task.title,
                    description: task.description ?? "",
                    dueDate: task.due_date ?? "",
                    priority: task.priority,
                  })}
                  className="mt-3 min-h-9 rounded border border-teal-700 px-3 text-sm font-semibold text-teal-800"
                >Edit task details</button>
              )}
              {mode === "manager" && taskDraft?.taskId === task.id && (
                <form
                  className="mt-3 grid gap-2 rounded border border-slate-200 p-3 sm:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void updateTask(task, "edit", undefined, undefined, {
                      title: taskDraft.title,
                      description: taskDraft.description,
                      dueDate: taskDraft.dueDate,
                      priority: taskDraft.priority,
                    });
                  }}
                >
                  <label className="text-sm font-semibold text-slate-700">Task title
                    <input required maxLength={200} value={taskDraft.title} onChange={(event) => setTaskDraft((current) => current ? { ...current, title: event.target.value } : current)} className={`${fieldClass} mt-1`} />
                  </label>
                  <label className="text-sm font-semibold text-slate-700">Due date
                    <input required type="date" value={taskDraft.dueDate} onChange={(event) => setTaskDraft((current) => current ? { ...current, dueDate: event.target.value } : current)} className={`${fieldClass} mt-1`} />
                  </label>
                  <label className="text-sm font-semibold text-slate-700">Priority
                    <select value={taskDraft.priority} onChange={(event) => setTaskDraft((current) => current ? { ...current, priority: event.target.value as ClientAssignedTask["priority"] } : current)} className={`${fieldClass} mt-1`}>
                      <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>{taskLifecycleEnabled && <option value="none">None</option>}
                    </select>
                  </label>
                  <label className="text-sm font-semibold text-slate-700 sm:col-span-2">Details
                    <textarea maxLength={2000} rows={3} value={taskDraft.description} onChange={(event) => setTaskDraft((current) => current ? { ...current, description: event.target.value } : current)} className={`${fieldClass} mt-1 py-2`} />
                  </label>
                  <div className="flex gap-2 sm:col-span-2">
                    <button disabled={busy || !taskDraft.title.trim() || !taskDraft.dueDate} type="submit" className="min-h-9 rounded bg-teal-700 px-3 text-sm font-semibold text-white disabled:opacity-50">Save details</button>
                    <button disabled={busy} type="button" onClick={() => setTaskDraft(null)} className="min-h-9 rounded border border-slate-300 px-3 text-sm">Cancel</button>
                  </div>
                </form>
              )}
              {expandedTaskIds[task.id] && taskCapabilitiesEnabled && task.requires_completion_evidence && <ClientTaskProof
                taskId={task.id}
                taskStatus={task.status}
                workspaceId={authOrganisationId}
                manager={mode === "manager" && createdByCurrentUser}
              />}
              {taskCapabilitiesEnabled && task.has_voice_note && <audio
                controls
                preload="none"
                src={`/api/client/tasks/${encodeURIComponent(task.id)}/voice?workspace=${encodeURIComponent(authOrganisationId)}`}
                className="mt-2 max-w-full"
                aria-label={`Voice note for ${task.title}`}
              />}
              {assignedToCurrentUser && task.status === "pending_acceptance" && (
                <div className="mt-3 space-y-2">
                  <label className="block max-w-xl text-sm font-semibold text-slate-700">
                    Reason for rejection (required to reject)
                    <textarea
                      required
                      maxLength={1000}
                      rows={2}
                      value={rejectionReasons[task.id] || ""}
                      onChange={(event) => setRejectionReasons((current) => ({ ...current, [task.id]: event.target.value }))}
                      className={`${fieldClass} mt-1 py-2`}
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button disabled={busy} type="button" onClick={() => void updateTask(task, "accept")} className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white disabled:opacity-50">Accept</button>
                    <button
                      disabled={busy}
                      type="button"
                      onClick={() => {
                        const reason = (rejectionReasons[task.id] || "").trim();
                        if (!reason) {
                          setError("Enter a reason before rejecting this task.");
                          return;
                        }
                        void updateTask(task, "reject", undefined, reason);
                      }}
                      className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 disabled:opacity-50"
                    >Reject</button>
                  </div>
                </div>
              )}
              {taskLifecycleEnabled && assignedToCurrentUser && ["accepted", "not_started", "in_progress", "waiting", "under_review"].includes(task.status) && (
                <div className="mt-3 flex flex-wrap gap-2" aria-label={`Update status for ${task.title}`}>
                  {task.status !== "in_progress" && <button disabled={busy} type="button" onClick={() => void updateTask(task, "update_status", undefined, undefined, undefined, "in_progress")} className="min-h-9 rounded border border-teal-700 px-3 text-sm font-semibold text-teal-800">Start / Continue</button>}
                  {task.status !== "waiting" && <button disabled={busy} type="button" onClick={() => void updateTask(task, "update_status", undefined, undefined, undefined, "waiting")} className="min-h-9 rounded border border-slate-300 px-3 text-sm font-semibold text-slate-700">Set waiting</button>}
                  {task.status !== "under_review" && <button disabled={busy} type="button" onClick={() => void updateTask(task, "update_status", undefined, undefined, undefined, "under_review")} className="min-h-9 rounded border border-slate-300 px-3 text-sm font-semibold text-slate-700">Submit for review</button>}
                  {task.status !== "completed" && !task.requires_completion_evidence && <button disabled={busy} type="button" onClick={() => void updateTask(task, "update_status", undefined, undefined, undefined, "completed")} className="min-h-9 rounded bg-teal-700 px-3 text-sm font-semibold text-white">Mark completed</button>}
                </div>
              )}
              {createdByCurrentUser && !assignedToCurrentUser && (
                <label className="mt-3 block max-w-sm text-sm font-semibold text-slate-700">Reassign to
                  <select disabled={busy} value={task.assigned_to} onChange={(event) => void updateTask(task, "reassign", event.target.value)} className={`${fieldClass} mt-1`}>
                    {eligibleAssignees.filter((member) => member.id !== userId).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
                  </select>
                </label>
              )}
              </details>
              <Link href={workspaceHref(`/client/work/tasks/${encodeURIComponent(task.id)}`)} className="dm-mobile-open">Open Task</Link></td>
            </tr>
          );
        })}
        {visibleTasks.length === 0 && !error && !assignedTasksError && <tr><td colSpan={6} className="text-sm text-slate-500">No matching assignments.</td></tr>}
        </tbody></table>
      </div>
      {contextMenu && <div ref={taskContextMenuRef} role="menu" aria-label="Task actions" className="dm-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }}
        onKeyDown={(event) => { if (event.key === "Escape") setContextMenu(null); }}>
        <button role="menuitem" type="button" onClick={() => openTask(contextMenu.taskId)}>Open Task</button>
        {mode === "manager" && selectedTask?.created_by === userId && <button role="menuitem" type="button" onClick={() => {
          if (selectedTask) setTaskDraft({ taskId: selectedTask.id, title: selectedTask.title, description: selectedTask.description ?? "", dueDate: selectedTask.due_date ?? "", priority: selectedTask.priority });
          setContextMenu(null);
        }}>Edit Task</button>}
        {mode === "manager" && <button role="menuitem" type="button" onClick={() => { setFormOpen(true); setContextMenu(null); }}>Assign/Reassign</button>}
      </div>}
    </section>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

function dispatchTaskRefresh(value: unknown) {
  const tasks = isRecord(value) && Array.isArray(value.tasks)
    ? value.tasks.filter(isClientAssignedTask)
    : isRecord(value) && isClientAssignedTask(value.task)
      ? [value.task]
      : [];
  window.dispatchEvent(new CustomEvent(CLIENT_ASSIGNED_TASKS_UPDATED_EVENT, { detail: tasks }));
}
