"use client";
import ClientPersonalTaskReminders from "@/components/client/work/ClientPersonalTaskReminders";

import Link from "next/link";
import Image from "next/image";
import { FormEvent, useCallback, useEffect, useState } from "react";
import useClientWorkspaceData from "@/components/client/useClientWorkspaceData";
import useWorkspaceHref from "@/components/client/useWorkspaceHref";
import ClientTaskNotificationInbox from "@/components/client/ClientTaskNotificationInbox";
import ClientTaskProof from "@/components/client/work/ClientTaskProof";
import ClientTaskVoiceNotes from "@/components/client/work/ClientTaskVoiceNotes";
import DocumentUpload, { loadDocumentOptions, type Named } from "@/components/client/DocumentUpload";
import type { Folder } from "@/components/client/DocumentMonitoring";
import { loadDocumentList, isDocumentObject } from "@/lib/documents/clientData";
import { exportClientReport, type ClientReportRow } from "@/lib/clientReports";

type WorkspaceTask = {
  id: string;
  organisation_id: string;
  created_by: string;
  assigned_to: string;
  title: string;
  description: string;
  due_date: string;
  priority: string;
  status: string;
  updated_at: string;
  progress_percent: number;
  requires_completion_evidence: boolean;
  voice_note_available: boolean;
  document_folder_id: string | null;
};
type TaskWorkspaceData = {
  task: WorkspaceTask;
  checklists: Array<Record<string, unknown>>;
  comments: Array<Record<string, unknown>>;
  activity: Array<Record<string, unknown>>;
  attachments: Array<Record<string, unknown>>;
  subtasks: Array<Record<string, unknown>>;
  documentFolder: Record<string, unknown> | null;
  folderDocuments: Array<Record<string, unknown>>;
  canEdit: boolean;
};
type ChecklistPackage = Record<string, unknown> & {
  id: string;
  title: string;
  target_date: string;
  steps: Array<Record<string, unknown>>;
  comments: Array<Record<string, unknown>>;
  attachments: Array<Record<string, unknown>>;
  history: Array<Record<string, unknown>>;
};
type LegacyTask = Pick<WorkspaceTask, "id" | "title" | "description" | "due_date" | "priority" | "status" | "assigned_to" | "created_by">;
type LibraryDocument = { id: string; archived_at: string | null };
type LibraryVersion = { document_id: string; original_filename: string; checksum: string };
type DocumentChoice = { id: string; display_name: string; version_id: string | null };
type Section = "overview" | "edit" | "documents" | "checklists" | "comments" | "activity" | "voice" | "reminders" | "completion";
const sections: Array<{ id: Section; label: string }> = [
  { id: "overview", label: "Task Details" }, { id: "edit", label: "Work on Task" },
  { id: "documents", label: "Documents" }, { id: "checklists", label: "Checklists" },
  { id: "comments", label: "Comments" }, { id: "voice", label: "Voice Notes" },
  { id: "reminders", label: "Reminders" }, { id: "activity", label: "History" },
  { id: "completion", label: "Completion" },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function rows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}
function isLibraryDocument(value: unknown): value is LibraryDocument {
  return isDocumentObject(value) && typeof value.id === "string" &&
    (value.archived_at === null || typeof value.archived_at === "string");
}
function isLibraryVersion(value: unknown): value is LibraryVersion {
  return isDocumentObject(value) && typeof value.document_id === "string" &&
    typeof value.original_filename === "string" && typeof value.checksum === "string";
}
function isFolder(value: unknown): value is Folder {
  return isDocumentObject(value) && typeof value.id === "string" && typeof value.name === "string" &&
    (value.parent_id === null || typeof value.parent_id === "string") &&
    (value.template_key === null || typeof value.template_key === "string") &&
    (value.archived_at === null || typeof value.archived_at === "string");
}
function message(value: unknown) {
  return isRecord(value) && typeof value.error === "string" ? value.error : "Task workspace request failed.";
}
function readableDate(value: unknown) {
  if (typeof value !== "string") return "No due date";
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString();
}
function TaskDocumentFolderPicker({ workspaceId, folderId, disabled, onChange }: {
  workspaceId: string;
  folderId: string | null;
  disabled: boolean;
  onChange: (folderId: string | null) => void;
}) {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void fetch(`/api/client/documents/folders?workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store" })
      .then(async (response) => {
        const result: unknown = await response.json();
        if (!response.ok || !isRecord(result) || !Array.isArray(result.folders) || !result.folders.every(isFolder)) {
          throw new Error(message(result));
        }
        if (active) setFolders(result.folders);
      }).catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Workspace folders could not be loaded.");
      });
    return () => { active = false; };
  }, [workspaceId]);

  function folderLabel(folder: Folder) {
    const names = [folder.name];
    let parentId = folder.parent_id;
    const seen = new Set([folder.id]);
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = folders.find((item) => item.id === parentId);
      if (!parent) break;
      names.unshift(parent.name);
      parentId = parent.parent_id;
    }
    return names.join(" / ");
  }

  return <div className="space-y-2">
    <label className="block text-sm font-semibold">Task document folder
      <select className="mt-1 min-h-11 w-full rounded border border-slate-300 bg-white px-3" value={folderId ?? ""}
        disabled={disabled || Boolean(error)} onChange={(event) => onChange(event.target.value || null)}>
        <option value="">No folder â€” use private task storage</option>
        {folders.filter((folder) => !folder.archived_at).map((folder) => <option key={folder.id} value={folder.id}>{folderLabel(folder)}</option>)}
      </select>
    </label>
    {disabled && <p className="dm-supporting-text">Only the task creator or authorised Manager can change the designated folder. Assigned Members can still use permitted task attachments.</p>}
    {!disabled && !error && folders.filter((folder) => !folder.archived_at).length === 0 && <p className="dm-supporting-text">No available Workspace document folders. Create a folder in My Documents first.</p>}
    {error && <p role="alert" className="dm-explorer-alert">{error}</p>}
  </div>;
}

function TaskFolderUploader({ workspaceId, taskId, folderId, onRefresh }: {
  workspaceId: string;
  taskId: string;
  folderId: string;
  onRefresh: () => Promise<void>;
}) {
  const [library, setLibrary] = useState<{
    folders: Folder[];
    documents: LibraryDocument[];
    versions: LibraryVersion[];
    options: { team: Named[]; records: Named[] };
  } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetch(`/api/client/documents/folders?workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store" }).then(async (response) => {
        const result: unknown = await response.json();
        if (!response.ok || !isRecord(result) || !Array.isArray(result.folders) || !result.folders.every(isFolder)) {
          throw new Error(message(result));
        }
        return result.folders;
      }),
      loadDocumentList(workspaceId, "documents", isLibraryDocument),
      loadDocumentList(workspaceId, "versions", isLibraryVersion),
      loadDocumentOptions(workspaceId),
    ]).then(([folders, documents, versions, options]) => {
      if (active) setLibrary({ folders, documents, versions, options });
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "The selected folder upload could not be initialized.");
    });
    return () => { active = false; };
  }, [workspaceId]);

  const createFolder = useCallback(async (name: string, parentId: string | null, templateKey: string | null) => {
    const response = await fetch("/api/client/documents/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspace: workspaceId, name, parentId, templateKey }),
    });
    const result: unknown = await response.json();
    if (!response.ok || !isRecord(result) || typeof result.id !== "string") {
      throw new Error(message(result));
    }
    return result.id;
  }, [workspaceId]);

  if (error) return <p role="alert" className="dm-explorer-alert">{error}</p>;
  if (!library) return <p role="status" className="dm-supporting-text">Loading secure folder upload optionsâ€¦</p>;
  return <DocumentUpload
    workspace={workspaceId}
    folders={library.folders}
    versions={library.versions}
    activeDocumentIds={library.documents.filter((document) => !document.archived_at).map((document) => document.id)}
    options={library.options}
    createFolder={createFolder}
    refresh={onRefresh}
    defaultFolderId={folderId}
    lockedFolderId={folderId}
    queueNamespace={`task:${taskId}:folder:${folderId}`}
    onUploaded={async (versionId) => {
      const response = await fetch(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation: "folder_document_uploaded", versionId }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(message(result));
    }}
  />;
}

export default function ClientTaskWorkspace({ taskId }: { taskId: string }) {
  const { ready, authOrganisationId: workspaceId, userId, role, team } = useClientWorkspaceData({ includePrototypeWork: false });
  const workspaceHref = useWorkspaceHref();
  const [data, setData] = useState<TaskWorkspaceData | null>(null);
  const [legacyTask, setLegacyTask] = useState<LegacyTask | null>(null);
  const [workspaceUnavailable, setWorkspaceUnavailable] = useState("");
  const [section, setSection] = useState<Section>("overview");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState("medium");
  const [assignee, setAssignee] = useState("");
  const [comment, setComment] = useState("");
  const [checklistTitle, setChecklistTitle] = useState("");
  const [checklistName, setChecklistName] = useState("");
  const [checklistInstructions, setChecklistInstructions] = useState("");
  const [checklistTargetDate, setChecklistTargetDate] = useState("");
  const [checklistAssignees, setChecklistAssignees] = useState("");
  const [checklistPackages, setChecklistPackages] = useState<ChecklistPackage[]>([]);
  const [checklistPackagesError, setChecklistPackagesError] = useState("");
  const [packageTitle, setPackageTitle] = useState("");
  const [packageTargetDate, setPackageTargetDate] = useState("");
  const [packageDescription, setPackageDescription] = useState("");
  const [packageAssignees, setPackageAssignees] = useState<string[]>([]);
  const [packageStepTitle, setPackageStepTitle] = useState("");
  const [packageStepDeadline, setPackageStepDeadline] = useState("");
  const [packageStepInstructions, setPackageStepInstructions] = useState("");
  const [packageComment, setPackageComment] = useState("");
  const [packageStepComments, setPackageStepComments] = useState<Record<string, string>>({});
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [subtaskDescription, setSubtaskDescription] = useState("");
  const [subtaskAssignee, setSubtaskAssignee] = useState("");
  const [documentChoices, setDocumentChoices] = useState<DocumentChoice[]>([]);
  const [documentId, setDocumentId] = useState("");
  const [preview, setPreview] = useState<{ url: string; type: string; name: string } | null>(null);
  const workspaceEnabled = process.env.NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED === "true";
  const documentFoldersEnabled = process.env.NEXT_PUBLIC_PHASE5_TASK_DOCUMENT_FOLDERS_ENABLED === "true";
  const checklistPackagesEnabled = process.env.NEXT_PUBLIC_PHASE5_TASK_CHECKLIST_PACKAGES_ENABLED === "true";

  const loadLegacyTask = useCallback(async () => {
    if (!workspaceId) return;
    const response = await fetch(`/api/client/tasks?workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store" });
    const result: unknown = await response.json();
    if (!response.ok || !isRecord(result) || !Array.isArray(result.tasks)) throw new Error(message(result));
    const task = result.tasks.find((item: unknown) => isRecord(item) && item.id === taskId);
    if (!isRecord(task) || typeof task.title !== "string" || typeof task.status !== "string" ||
        typeof task.priority !== "string" || typeof task.assigned_to !== "string" || typeof task.created_by !== "string") {
      throw new Error("This task is not available in the selected Workspace.");
    }
    const fallback: LegacyTask = {
      id: taskId,
      title: task.title,
      description: typeof task.description === "string" ? task.description : "",
      due_date: typeof task.due_date === "string" ? task.due_date : "",
      priority: task.priority,
      status: task.status,
      assigned_to: task.assigned_to,
      created_by: task.created_by,
    };
    setLegacyTask(fallback);
    return fallback;
  }, [taskId, workspaceId]);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setError("");
    if (!workspaceEnabled) {
      setData(null);
      setWorkspaceUnavailable("Task workspace actions are disabled until the additive Development migrations are verified and the feature is explicitly enabled.");
      await loadLegacyTask();
      return;
    }
    try {
      const response = await fetch(
        `/api/client/tasks/${encodeURIComponent(taskId)}/workspace?workspace=${encodeURIComponent(workspaceId)}`,
        { cache: "no-store" },
      );
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !isRecord(result.task)) throw new Error(message(result));
      const next: TaskWorkspaceData = {
        task: {
          ...result.task,
          document_folder_id: typeof result.task.document_folder_id === "string" ? result.task.document_folder_id : null,
        } as unknown as WorkspaceTask,
        checklists: rows(result.checklists),
        comments: rows(result.comments),
        activity: rows(result.activity),
        attachments: rows(result.attachments),
        subtasks: rows(result.subtasks),
        documentFolder: isRecord(result.documentFolder) ? result.documentFolder : null,
        folderDocuments: rows(result.folderDocuments),
        canEdit: result.canEdit === true,
      };
      if (checklistPackagesEnabled) {
        try {
          const packageResponse = await fetch(
            `/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages?workspace=${encodeURIComponent(workspaceId)}`,
            { cache: "no-store" },
          );
          const packageResult: unknown = await packageResponse.json();
          if (!packageResponse.ok || !isRecord(packageResult) ||
              !Array.isArray(packageResult.checklists) || !packageResult.checklists.every(isRecord)) {
            throw new Error(message(packageResult));
          }
          setChecklistPackages(packageResult.checklists.filter((item): item is ChecklistPackage =>
            typeof item.id === "string" && typeof item.title === "string" &&
            typeof item.target_date === "string" && Array.isArray(item.steps) &&
            Array.isArray(item.comments) && Array.isArray(item.attachments) && Array.isArray(item.history),
          ));
          setChecklistPackagesError("");
        } catch (cause) {
          setChecklistPackages([]);
          setChecklistPackagesError(cause instanceof Error ? cause.message : "Checklist packages could not be loaded.");
        }
      } else {
        setChecklistPackages([]);
        setChecklistPackagesError("");
      }
      setData(next);
      setLegacyTask(null);
      setWorkspaceUnavailable("");
      setTitle(next.task.title);
      setDescription(next.task.description ?? "");
      setDueDate(next.task.due_date ?? "");
      setPriority(next.task.priority);
      setAssignee(next.task.assigned_to);
    } catch (cause) {
      const unavailable = cause instanceof Error ? cause.message : "The task workspace could not be loaded.";
      setData(null);
      setWorkspaceUnavailable(`${unavailable} Existing task details remain available; workspace-only actions are disabled.`);
      await loadLegacyTask();
      throw new Error(unavailable);
    }
  }, [checklistPackagesEnabled, loadLegacyTask, taskId, workspaceEnabled, workspaceId]);

  useEffect(() => {
    if (!ready || !workspaceId) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void load().catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Task workspace could not be loaded."); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [load, ready, workspaceId]);

  useEffect(() => () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
  }, [preview?.url]);

  useEffect(() => {
    if (!workspaceId || section !== "documents") return;
    let active = true;
    void Promise.all(["documents", "versions"].map(async (kind) => {
      const response = await fetch(`/api/client/documents?kind=${kind}&workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result)) throw new Error(message(result));
      return rows(result.items);
    })).then(([documents, versions]) => {
      if (!active) return;
      const latestByDocument = new Map<string, Record<string, unknown>>();
      for (const version of versions) {
        const documentKey = typeof version.document_id === "string" ? version.document_id : "";
        const current = latestByDocument.get(documentKey);
        if (documentKey && (!current || Number(version.version_number) > Number(current.version_number))) latestByDocument.set(documentKey, version);
      }
      setDocumentChoices(documents.filter((item) => item.archived_at === null).map((item) => ({
        id: String(item.id),
        display_name: String(item.display_name ?? "Document"),
        version_id: typeof latestByDocument.get(String(item.id))?.id === "string" ? String(latestByDocument.get(String(item.id))?.id) : null,
      })));
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Workspace documents could not be loaded."); });
    return () => { active = false; };
  }, [section, workspaceId]);

  async function request(url: string, method: string, body?: BodyInit, contentType = true) {
    if (!workspaceId) throw new Error("Select a Workspace first.");
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(url.includes("?") ? `${url}&workspace=${encodeURIComponent(workspaceId)}` : `${url}?workspace=${encodeURIComponent(workspaceId)}`, {
        method,
        headers: body && contentType ? { "Content-Type": "application/json" } : undefined,
        body,
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(message(result));
      await load();
      setNotice("Saved");
      return result;
    } finally {
      setBusy(false);
    }
  }

  async function saveTask(event: FormEvent) {
    event.preventDefault();
    if (!data || !workspaceId) return;
    try {
      const result = await request("/api/client/tasks", "PATCH", JSON.stringify({
        workspace: workspaceId, taskId, expectedUpdatedAt: data.task.updated_at,
        action: "edit", title, description, dueDate, priority,
      }));
      if (isRecord(result) && isRecord(result.task)) {
        setData((current) => current ? { ...current, task: { ...current.task, ...(result.task as Partial<WorkspaceTask>) } } : current);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task could not be saved.");
    }
  }

  async function updateStatus(status: string) {
    if (!data || !workspaceId) return;
    try {
      const result = await request("/api/client/tasks", "PATCH", JSON.stringify({
        workspace: workspaceId, taskId, expectedUpdatedAt: data.task.updated_at, action: "update_status", status,
      }));
      if (isRecord(result) && isRecord(result.task)) {
        setData((current) => current ? { ...current, task: { ...current.task, ...(result.task as Partial<WorkspaceTask>) } } : current);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task status could not be saved.");
    }
  }

  async function reassignTask(event: FormEvent) {
    event.preventDefault();
    if (!data || !workspaceId || !assignee || assignee === data.task.assigned_to) return;
    try {
      await request("/api/client/tasks", "PATCH", JSON.stringify({
        workspace: workspaceId,
        taskId,
        expectedUpdatedAt: data.task.updated_at,
        action: "reassign",
        assignedTo: assignee,
      }));
      setNotice("Task reassigned");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task could not be reassigned.");
    }
  }

  async function submitWorkspaceAction(operation: string, extra: Record<string, unknown>) {
    if (!workspaceId) return;
    try {
      await request(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace`, "POST", JSON.stringify({ operation, ...extra }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task workspace action failed.");
    }
  }

  async function uploadFile(file: File | undefined) {
    if (!file || !workspaceId) return;
    const form = new FormData();
    form.append("file", file);
    try {
      await request(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace/attachments`, "POST", form, false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Document upload failed.");
    }
  }

  async function previewDocument(versionId: string, type: string, name: string) {
    if (!workspaceId) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/client/documents/download?workspace=${encodeURIComponent(workspaceId)}&version=${encodeURIComponent(versionId)}`);
      if (!response.ok) throw new Error("The document preview could not be loaded.");
      const url = URL.createObjectURL(await response.blob());
      setPreview((current) => {
        if (current?.url) URL.revokeObjectURL(current.url);
        return { url, type, name };
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The document preview could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function patchChecklist(item: Record<string, unknown>, patch: Record<string, unknown>) {
    if (!workspaceId) return;
    try {
      await request(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/${encodeURIComponent(String(item.id))}`, "PATCH", JSON.stringify(patch));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checklist update failed.");
    }
  }

  async function submitChecklistPackage(event: FormEvent) {
    event.preventDefault();
    if (!packageTargetDate) return;
    try {
      await request(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages`, "POST", JSON.stringify({
        title: packageTitle,
        targetDate: packageTargetDate,
        description: packageDescription,
        responsiblePersonIds: packageAssignees,
      }));
      setPackageTitle("");
      setPackageTargetDate("");
      setPackageDescription("");
      setPackageAssignees([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checklist package could not be created.");
    }
  }

  async function addChecklistPackageStep(event: FormEvent, checklistId: string) {
    event.preventDefault();
    try {
      await request(
        `/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages/${encodeURIComponent(checklistId)}/steps`,
        "POST",
        JSON.stringify({
          title: packageStepTitle,
          deadline: packageStepDeadline,
          instructions: packageStepInstructions,
        }),
      );
      setPackageStepTitle("");
      setPackageStepDeadline("");
      setPackageStepInstructions("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checklist step could not be added.");
    }
  }

  async function updateChecklistPackageStep(checklistId: string, stepId: string, status: string) {
    try {
      await request(
        `/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages/${encodeURIComponent(checklistId)}/steps/${encodeURIComponent(stepId)}`,
        "PATCH",
        JSON.stringify({ status }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checklist step could not be updated.");
    }
  }

  async function addChecklistPackageComment(event: FormEvent, checklistId: string, stepId?: string) {
    event.preventDefault();
    const comment = stepId ? packageStepComments[stepId] ?? "" : packageComment;
    try {
      await request(
        `/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages/${encodeURIComponent(checklistId)}/comments`,
        "POST",
        JSON.stringify({ comment, ...(stepId ? { stepId } : {}) }),
      );
      if (stepId) {
        setPackageStepComments((current) => ({ ...current, [stepId]: "" }));
      } else {
        setPackageComment("");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checklist comment could not be saved.");
    }
  }

  async function uploadChecklistPackageAttachment(file: File | undefined, checklistId: string, stepId?: string) {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    if (stepId) form.append("stepId", stepId);
    try {
      await request(
        `/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages/${encodeURIComponent(checklistId)}/attachments`,
        "POST",
        form,
        false,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checklist attachment could not be uploaded.");
    }
  }

  async function exportChecklist(format: "xlsx" | "docx" | "pdf") {
    if (!data || !workspaceId) return;
    const resolvePerson = (value: unknown): string => {
      if (typeof value !== "string" || !value.trim()) return "Unassigned";
      return team.find((member) => member.id === value)?.name ?? (value === userId ? "Current user" : "Unresolved Workspace member");
    };
    const responsibleName = (item: Record<string, unknown>): string => {
      if (typeof item.responsible_person_names === "string" && item.responsible_person_names.trim()) return item.responsible_person_names;
      return resolvePerson(item.responsible_person_id ?? item.assigned_to ?? assignee);
    };
    const legacyRows: ClientReportRow[] = data.checklists.map((item) => ({
      id: String(item.id),
      organisationId: workspaceId,
      type: "Task checklist",
      status: item.is_completed === true ? "Completed" : "Open",
      normalizedStatus: item.is_completed === true ? "completed" : "in_progress",
      dueDate: typeof item.target_completion_date === "string" ? item.target_completion_date : undefined,
      category: "Task checklist",
      person: responsibleName(item),
      priority: String(priority),
      cells: {
        Checklist: String(item.title),
        "Target completion date": typeof item.target_completion_date === "string" ? item.target_completion_date : "Not set",
        "Responsible person": responsibleName(item),
        Status: item.is_completed === true ? "Completed" : "Open",
        Progress: item.is_completed === true ? "100%" : "0%",
        Comments: typeof item.comments === "string" ? item.comments : "â€”",
      },
    }));
    const packageRows: ClientReportRow[] = checklistPackages.flatMap((item) => {
      const completed = item.steps.filter((step) => step.status === "Completed").length;
      const stepRows = item.steps.map((step) => ({
        id: `${String(item.id)}-${String(step.id)}`,
        organisationId: workspaceId,
        type: "Task checklist step",
        status: String(step.status ?? "Not Started"),
        normalizedStatus: step.status === "Completed" ? "completed" : "in_progress",
        dueDate: typeof step.deadline === "string" ? step.deadline : item.target_date,
        category: "Task checklist",
        person: resolvePerson(step.responsible_person_id ?? assignee),
        priority: String(priority),
        cells: {
          Checklist: `${item.title}: ${String(step.title)}`,
          "Target completion date": String(step.deadline ?? item.target_date),
          "Responsible person": resolvePerson(step.responsible_person_id ?? assignee),
          Status: String(step.status ?? "Not Started"),
          Progress: step.status === "Completed" ? "100%" : "0%",
          Comments: "",
        },
      } satisfies ClientReportRow));
      const summaryRow: ClientReportRow = {
        id: String(item.id),
        organisationId: workspaceId,
        type: "Task checklist package",
        status: item.steps.length > 0 && completed === item.steps.length ? "Completed" : "In Progress",
        normalizedStatus: item.steps.length > 0 && completed === item.steps.length ? "completed" : "in_progress",
        dueDate: item.target_date,
        category: "Task checklist",
        person: resolvePerson(assignee),
        priority: String(priority),
        cells: {
          Checklist: String(item.title),
          "Target completion date": item.target_date,
          "Responsible person": resolvePerson(assignee),
          Status: item.steps.length > 0 && completed === item.steps.length ? "Completed" : "In Progress",
          Progress: `${item.steps.length ? Math.round(completed / item.steps.length * 100) : 0}%`,
          Comments: item.comments.map((entry) => String(entry.comment ?? "")).filter(Boolean).join(" | "),
        },
      };
      return [summaryRow, ...stepRows];
    });
    const rows = [...legacyRows, ...packageRows];
    try {
      await exportClientReport({
        format,
        organisation: String(data.task.title),
        reportTitle: `Task Checklist - ${String(data.task.title)}`,
        periodLabel: "Task checklist",
        columns: ["Checklist", "Target completion date", "Responsible person", "Status", "Progress", "Comments"],
        rows,
        workspaceId,
      });
      setNotice(`Task checklist exported as ${format.toUpperCase()}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task checklist export failed.");
    }
  }

  async function linkDocument() {
    if (!documentId || !workspaceId) return;
    try {
      await request(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace/attachments`, "POST", JSON.stringify({ operation: "link_document", documentId }));
      setDocumentId("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Document could not be linked.");
    }
  }

  const input = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
  const button = "min-h-10 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50";
  if (!ready) return <div className="p-6">Loading Workspaceâ€¦</div>;
  if (!workspaceId) return <div className="p-6" role="alert">Select a Workspace to open this task.</div>;
  const task = data?.task ?? legacyTask;
  return (
    <main className="dm-documents-page">
      <section className="dm-explorer dm-task-workspace" aria-label="Task workspace">
        <div className="dm-explorer-toolbar" role="toolbar" aria-label="Task workspace toolbar">
          <Link href={workspaceHref("/client/work")} className="dm-toolbar-button">â† Back to My Work</Link>
          {data?.canEdit && <button type="button" className="dm-toolbar-button" onClick={() => setSection("edit")}>Edit Task</button>}
          {data && <button type="button" className="dm-toolbar-button" onClick={() => setSection("documents")}>Add Document</button>}
          <button type="button" className="dm-toolbar-button dm-toolbar-refresh" disabled={busy} onClick={() => void load().catch((cause) => setError(cause instanceof Error ? cause.message : "Task workspace could not be refreshed."))}>Refresh</button>
        </div>
        {workspaceUnavailable && <p role="status" className="dm-explorer-alert">{workspaceUnavailable}</p>}
        {error && <p role="alert" className="dm-explorer-alert">{error}</p>}
        {notice && <p role="status" className="dm-documents-status">{notice}</p>}
        {task ? <>
          <div className="dm-explorer-location">
            <nav className="dm-breadcrumbs" aria-label="Task location">
              <Link href={workspaceHref("/client/work")}>My Work</Link><span aria-hidden="true">â€º</span><span>{task.title}</span>
            </nav>
            <div className="dm-task-badges">
              <span>{task.status.replaceAll("_", " ")}</span><span>{task.priority} priority</span><span>Due {readableDate(task.due_date)}</span>
            </div>
          </div>
          <div className="dm-explorer-body">
            <nav className="dm-explorer-sidebar dm-task-navigation" aria-label="Task workspace sections">
              {sections.map((item) => <button key={item.id} type="button" className={`dm-tree-item ${section === item.id ? "is-active" : ""}`}
                aria-current={section === item.id ? "page" : undefined}
                disabled={!data && item.id !== "overview"}
                onClick={() => setSection(item.id)}>{item.label}</button>)}
            </nav>
            <div className="dm-explorer-content" aria-label={`${sections.find((item) => item.id === section)?.label ?? "Task"} section`}>
              <h1 className="dm-section-heading">{task.title}</h1>
              {data ? <>

        {section === "overview" && <section className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
          <article className="dm-task-panel">
            <h2 className="dm-section-heading">Task overview</h2>
            <p className="whitespace-pre-wrap text-slate-700">{data.task.description || "No description provided."}</p>
            <dl className="grid gap-3 sm:grid-cols-2">
              <div><dt className="text-xs font-semibold uppercase text-slate-500">Assigned user</dt><dd className="mt-1">{team.find((member) => member.id === data.task.assigned_to)?.name ?? "Assigned Workspace Member"}</dd></div>
              <div><dt className="text-xs font-semibold uppercase text-slate-500">Created by</dt><dd className="mt-1">{team.find((member) => member.id === data.task.created_by)?.name ?? "Workspace Manager"}</dd></div>
              <div><dt className="text-xs font-semibold uppercase text-slate-500">Deadline</dt><dd className="mt-1">{readableDate(data.task.due_date)}</dd></div>
              <div><dt className="text-xs font-semibold uppercase text-slate-500">Related Workspace</dt><dd className="mt-1">Current Workspace</dd></div>
            </dl>
            <div aria-label="Task progress">
              <p className="text-sm font-semibold">Progress: {data.task.progress_percent}%</p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-teal-700 transition-all" style={{ width: `${data.task.progress_percent}%` }} /></div>
            </div>
          </article>
          <aside className="dm-task-panel">
            <h2 className="dm-section-heading">Quick actions</h2>
            <button className={`${button} w-full`} onClick={() => setSection("checklists")}>Continue checklist</button>
            <button className={`${button} w-full`} onClick={() => setSection("comments")}>Join discussion</button>
            <button className={`${button} w-full`} onClick={() => setSection("documents")}>Upload or link a document</button>
            <button className={`${button} w-full`} onClick={() => setSection("completion")}>View completion status</button>
          </aside>
        </section>}

        {section === "edit" && <section className="dm-task-panel">
          <h2 className="dm-section-heading">Work on Task</h2>
          <label className="block max-w-2xl text-sm font-semibold">Progress: {data.task.progress_percent}%
            <input aria-label="Task progress" className="mt-2 w-full accent-teal-700" type="range" min="0" max="100" step="5" value={data.task.progress_percent}
              onChange={(event) => setData((current) => current ? { ...current, task: { ...current.task, progress_percent: Number(event.target.value) } } : current)}
              onMouseUp={(event) => void request(`/api/client/tasks/${taskId}/workspace`, "PATCH", JSON.stringify({ action: "progress", progress: Number((event.target as HTMLInputElement).value) })).catch((cause) => setError(cause instanceof Error ? cause.message : "Progress could not be saved."))}
              onTouchEnd={(event) => void request(`/api/client/tasks/${taskId}/workspace`, "PATCH", JSON.stringify({ action: "progress", progress: Number((event.target as HTMLInputElement).value) })).catch((cause) => setError(cause instanceof Error ? cause.message : "Progress could not be saved."))}
              onKeyUp={(event) => void request(`/api/client/tasks/${taskId}/workspace`, "PATCH", JSON.stringify({ action: "progress", progress: Number((event.target as HTMLInputElement).value) })).catch((cause) => setError(cause instanceof Error ? cause.message : "Progress could not be saved."))}
            />
          </label>
          {data.task.status !== "completed" && data.task.status !== "cancelled" && <label className="block max-w-sm text-sm font-semibold">Update status
            <select className={`${input} mt-1`} value={data.task.status} disabled={process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED !== "true" || busy}
              onChange={(event) => void updateStatus(event.target.value)}>
              {["not_started", "in_progress", "waiting", "under_review", "completed", ...(data.canEdit ? ["cancelled"] : [])].map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
            </select>
          </label>}
          {data.canEdit ? <>
            <form className="mt-4 grid max-w-3xl gap-4" onSubmit={(event) => void saveTask(event)}>
              <label className="text-sm font-semibold">Title<input className={input} maxLength={200} required value={title} onChange={(event) => setTitle(event.target.value)} /></label>
              <label className="text-sm font-semibold">Description<textarea className={`${input} min-h-32`} maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
              <label className="text-sm font-semibold">Deadline<input className={input} type="date" required value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
              <label className="text-sm font-semibold">Priority<select className={input} value={priority} onChange={(event) => setPriority(event.target.value)}>{["low", "medium", "high", ...(process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true" ? ["none"] : [])].map((item) => <option key={item}>{item}</option>)}</select></label>
              <button className="min-h-11 rounded-lg bg-teal-800 px-4 font-semibold text-white disabled:opacity-50" disabled={busy}>Save task</button>
            </form>
          <form className="mt-6 flex max-w-3xl flex-col gap-2 border-t pt-4 sm:flex-row" onSubmit={(event) => void reassignTask(event)}>
            <label className="flex-1 text-sm font-semibold">Reassign to
              <select className={`${input} mt-1`} value={assignee} onChange={(event) => setAssignee(event.target.value)}>
                {team.filter((member) => member.role === "client_user").map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
              </select>
            </label>
            <button className={`${button} self-end`} disabled={busy || assignee === data.task.assigned_to}>Reassign task</button>
          </form>
          </> : <p className="dm-supporting-text">Task details and assignments are read-only for Members. Your work progress and status can be updated here.</p>}
        </section>}

        {section === "documents" && <section className="dm-task-panel">
          <div><h2 className="dm-section-heading">Task documents</h2><p className="dm-supporting-text">Task files are independent of proof-of-completion requirements.</p></div>
          {documentFoldersEnabled ? <TaskDocumentFolderPicker workspaceId={workspaceId} folderId={data.task.document_folder_id} disabled={!data.canEdit || busy}
            onChange={(folderId) => void request(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace`, "PATCH", JSON.stringify({ action: "document_folder", folderId }))
              .catch((cause) => setError(cause instanceof Error ? cause.message : "The task document folder could not be saved."))} />
            : <p role="status" className="dm-explorer-alert">Task document-folder integration is disabled until its additive Development migration is verified. Existing private task attachments remain available.</p>}
          {data.task.document_folder_id && !documentFoldersEnabled
            ? <p role="status" className="dm-explorer-alert">This task has a designated folder, but folder actions are disabled. No new files will be uploaded to a different location.</p>
            : data.task.document_folder_id ? data.documentFolder ? <>
            <p className="text-sm text-slate-600">Documents uploaded here are stored once in My Documents and remain available from both views.</p>
            {data.documentFolder.archived_at === null && <Link className="dm-toolbar-button" href={workspaceHref(`/client/documents?folder=${encodeURIComponent(data.task.document_folder_id)}`)}>Open Document Folder</Link>}
            {typeof data.documentFolder.archived_at === "string" ? <p role="status" className="dm-explorer-alert">This folder is archived. Change the task document folder before uploading new files.</p> : <>
              <TaskFolderUploader key={`${taskId}:${data.task.document_folder_id}`} workspaceId={workspaceId} taskId={taskId}
                folderId={data.task.document_folder_id} onRefresh={load} />
              <h3 className="dm-section-heading">Files in this folder</h3>
              {(() => {
                const linkedIds = new Set(data.attachments.map((file) => file.document_id).filter((id): id is string => typeof id === "string"));
                const folderFiles = data.folderDocuments.filter((file) => !linkedIds.has(String(file.id)));
                return folderFiles.length ? <ul className="divide-y divide-slate-200">{folderFiles.map((file) => {
                  const versionId = typeof file.version_id === "string" ? file.version_id : "";
                  const type = typeof file.content_type === "string" ? file.content_type : "";
                  const name = typeof file.original_filename === "string" ? file.original_filename : String(file.display_name ?? "Document");
                  return <li key={String(file.id)} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div><p className="font-semibold">{String(file.display_name ?? name)}</p><p className="text-xs text-slate-500">{type || "No available version"}</p></div>
                    <div className="flex gap-2">
                      {versionId && (type === "application/pdf" || type.startsWith("image/")) && <button type="button" className={button} disabled={busy} onClick={() => void previewDocument(versionId, type, name)}>Preview</button>}
                      {versionId && <a className={button} href={`/api/client/documents/download?workspace=${encodeURIComponent(workspaceId)}&version=${encodeURIComponent(versionId)}`}>Download</a>}
                    </div>
                  </li>;
                })}</ul> : <p className="dm-empty-folder">No files in this folder yet.</p>;
              })()}
            </>}
          </> : <p role="status" className="dm-explorer-alert">The selected folder is no longer available. Ask the task manager to select an active folder.</p>
          : <label className="block max-w-xl text-sm font-semibold">Upload a PDF, Excel, Word or image file to private task storage
            <input className={`${input} mt-1`} type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp" onChange={(event) => void uploadFile(event.target.files?.[0])} disabled={busy} />
          </label>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <select className={`${input} max-w-xl`} value={documentId} onChange={(event) => setDocumentId(event.target.value)}><option value="">Link an existing My Documents fileâ€¦</option>{documentChoices.map((document) => <option key={document.id} value={document.id} disabled={!document.version_id}>{document.display_name}</option>)}</select>
            <button type="button" className={button} disabled={!documentId || busy} onClick={() => void linkDocument()}>Link document</button>
          </div>
          {data.attachments.length === 0 ? <p className="dm-empty-folder">No private or linked task attachments yet.</p> :
            <ul className="divide-y divide-slate-200">{data.attachments.map((file) => <li key={String(file.id)} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div><p className="font-semibold">{String(file.file_name)}</p><p className="text-xs text-slate-500">{file.linked_document ? `Linked from My Documents Â· ${String(file.content_type)}` : `${Math.ceil(Number(file.file_size) / 1024)} KB Â· ${String(file.uploaded_by_name ?? "Workspace user")}`}</p></div>
              <div className="flex gap-2"><a className={button} target="_blank" rel="noreferrer" href={`/api/client/tasks/${encodeURIComponent(taskId)}/workspace/attachments/${encodeURIComponent(String(file.id))}?workspace=${encodeURIComponent(workspaceId)}`}>{String(file.content_type).startsWith("image/") || file.content_type === "application/pdf" ? "Preview" : "Download"}</a>
                {(data.canEdit || file.uploaded_by === userId) && <button className={button} disabled={busy} onClick={() => void request(`/api/client/tasks/${taskId}/workspace/attachments/${file.id}`, "DELETE").catch((cause) => setError(cause instanceof Error ? cause.message : "Attachment could not be removed."))}>Remove</button>}</div>
            </li>)}</ul>}
        </section>}

        {section === "checklists" && <section className="dm-task-panel">
          <h2 className="dm-section-heading">Checklists and subtasks</h2>
          <div className="dm-explorer-toolbar" role="toolbar" aria-label="Task checklist exports">
            <button type="button" className={button} disabled={(!data.checklists.length && !checklistPackages.length) || busy} onClick={() => void exportChecklist("xlsx")}>Excel</button>
            <button type="button" className={button} disabled={(!data.checklists.length && !checklistPackages.length) || busy} onClick={() => void exportChecklist("docx")}>Word</button>
            <button type="button" className={button} disabled={(!data.checklists.length && !checklistPackages.length) || busy} onClick={() => void exportChecklist("pdf")}>PDF</button>
            <button type="button" className={button} disabled={busy} onClick={() => window.print()}>Print</button>
          </div>
          {checklistPackagesEnabled && <div className="mt-5 space-y-4">
            <div>
              <h3 className="font-semibold">Multiple task checklists</h3>
              <p className="text-sm text-slate-600">Create separate dated checklists, then track steps, comments, attachments and completion history.</p>
            </div>
            {checklistPackagesError && <p role="alert" className="text-sm text-rose-700">{checklistPackagesError}</p>}
            <form className="grid gap-2 rounded-lg border p-3 md:grid-cols-2" onSubmit={(event) => void submitChecklistPackage(event)}>
              <label className="text-sm font-semibold">Checklist name
                <input className={`${input} mt-1`} required maxLength={200} value={packageTitle} onChange={(event) => setPackageTitle(event.target.value)} />
              </label>
              <label className="text-sm font-semibold">Required target date
                <input className={`${input} mt-1`} type="date" required value={packageTargetDate} onChange={(event) => setPackageTargetDate(event.target.value)} />
              </label>
              <label className="text-sm font-semibold">Description (optional)
                <input className={`${input} mt-1`} maxLength={2000} value={packageDescription} onChange={(event) => setPackageDescription(event.target.value)} />
              </label>
              <label className="text-sm font-semibold">Responsible Workspace members (optional)
                <select className={`${input} mt-1`} multiple value={packageAssignees} onChange={(event) => setPackageAssignees(Array.from(event.target.selectedOptions, (option) => option.value))}>
                  {team.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
                </select>
              </label>
              <button className={`${button} md:col-span-2 md:justify-self-start`} disabled={busy || !packageTargetDate}>Create checklist</button>
            </form>
            {checklistPackages.map((checklist) => <article key={checklist.id} className="space-y-4 rounded-lg border p-4">
              <header className="grid gap-2 md:grid-cols-[1fr_auto]">
                <div>
                  <input aria-label="Checklist package name" className="w-full font-semibold" defaultValue={checklist.title} maxLength={200} onBlur={(event) => {
                    if (event.target.value.trim() && event.target.value !== checklist.title) {
                      void request(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages/${encodeURIComponent(checklist.id)}`, "PATCH", JSON.stringify({ title: event.target.value })).catch((cause) => setError(cause instanceof Error ? cause.message : "Checklist name could not be saved."));
                    }
                  }} />
                  {typeof checklist.description === "string" && checklist.description && <p className="mt-1 text-sm text-slate-600">{checklist.description}</p>}
                </div>
                <label className="text-sm font-semibold">Target date
                  <input className={`${input} mt-1 min-h-9`} type="date" required defaultValue={checklist.target_date} onBlur={(event) => {
                    if (event.target.value && event.target.value !== checklist.target_date) {
                      void request(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages/${encodeURIComponent(checklist.id)}`, "PATCH", JSON.stringify({ targetDate: event.target.value })).catch((cause) => setError(cause instanceof Error ? cause.message : "Checklist target date could not be saved."));
                    }
                  }} />
                </label>
              </header>
              <div className="space-y-2">
                <h4 className="text-sm font-semibold">Steps and individual deadlines</h4>
                {checklist.steps.length ? checklist.steps.map((step) => <div key={String(step.id)} className="grid gap-2 rounded-md bg-slate-50 p-3 md:grid-cols-[1fr_auto]">
                  <div>
                    <p className="font-medium">{String(step.title)}</p>
                    {typeof step.instructions === "string" && step.instructions && <p className="text-sm text-slate-600">{step.instructions}</p>}
                    <p className="text-xs text-slate-500">Deadline: {readableDate(step.deadline)} Â· {String(step.status)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-xs font-semibold">Status
                      <select className={`${input} min-h-9`} value={String(step.status)} disabled={busy} onChange={(event) => void updateChecklistPackageStep(checklist.id, String(step.id), event.target.value)}>
                        {["Not Started", "In Progress", "Completed", "Reopened"].map((status) => <option key={status}>{status}</option>)}
                      </select>
                    </label>
                    <label className={`${button} cursor-pointer`}>Attach file
                      <input className="sr-only" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp" disabled={busy} onChange={(event) => void uploadChecklistPackageAttachment(event.target.files?.[0], checklist.id, String(step.id))} />
                    </label>
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <h5 className="text-xs font-semibold">Step comments</h5>
                    {checklist.comments.filter((entry) => entry.step_id === step.id).map((entry) =>
                      <p key={String(entry.id)} className="rounded bg-white p-2 text-sm">
                        <strong>{String(entry.author_name ?? "Workspace user")}</strong> Â· {String(entry.comment)}
                      </p>
                    )}
                    <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) =>
                      void addChecklistPackageComment(event, checklist.id, String(step.id))
                    }>
                      <textarea
                        className={`${input} min-h-16`}
                        required
                        maxLength={5000}
                        aria-label={`Comment on ${String(step.title)}`}
                        value={packageStepComments[String(step.id)] ?? ""}
                        onChange={(event) => setPackageStepComments((current) => ({
                          ...current,
                          [String(step.id)]: event.target.value,
                        }))}
                      />
                      <button className={`${button} sm:self-start`} disabled={busy || !(packageStepComments[String(step.id)] ?? "").trim()}>
                        Add step comment
                      </button>
                    </form>
                  </div>
                </div>) : <p className="text-sm text-slate-600">No steps yet. Add a step with its own deadline.</p>}
                <form className="grid gap-2 rounded-md border p-3 md:grid-cols-3" onSubmit={(event) => void addChecklistPackageStep(event, checklist.id)}>
                  <input className={input} required maxLength={500} placeholder="Step title" value={packageStepTitle} onChange={(event) => setPackageStepTitle(event.target.value)} />
                  <label className="text-sm font-semibold">Required step deadline
                    <input className={`${input} mt-1`} type="date" required value={packageStepDeadline} onChange={(event) => setPackageStepDeadline(event.target.value)} />
                  </label>
                  <input className={input} maxLength={2000} placeholder="Instructions (optional)" value={packageStepInstructions} onChange={(event) => setPackageStepInstructions(event.target.value)} />
                  <button className={`${button} md:col-span-3 md:justify-self-start`} disabled={busy || !packageStepDeadline}>Add step</button>
                </form>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold">Comments</h4>
                  {checklist.comments.filter((entry) => entry.step_id == null).map((entry) => <p key={String(entry.id)} className="rounded bg-slate-50 p-2 text-sm"><strong>{String(entry.author_name ?? "Workspace user")}</strong> Â· {String(entry.comment)}</p>)}
                  <form className="space-y-2" onSubmit={(event) => void addChecklistPackageComment(event, checklist.id)}>
                    <textarea className={`${input} min-h-20`} required maxLength={5000} aria-label={`Comment on ${checklist.title}`} value={packageComment} onChange={(event) => setPackageComment(event.target.value)} />
                    <button className={button} disabled={busy || !packageComment.trim()}>Add comment</button>
                  </form>
                </div>
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold">Optional attachments</h4>
                  <label className={`${button} inline-flex cursor-pointer items-center`}>Upload attachment
                    <input className="sr-only" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp" disabled={busy} onChange={(event) => void uploadChecklistPackageAttachment(event.target.files?.[0], checklist.id)} />
                  </label>
                  {checklist.attachments.map((file) => <div key={String(file.id)} className="flex items-center justify-between gap-2 text-sm">
                    <a className="text-teal-800 underline" href={`/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages/${encodeURIComponent(checklist.id)}/attachments/${encodeURIComponent(String(file.id))}?workspace=${encodeURIComponent(workspaceId)}`}>{String(file.file_name)}</a>
                    <button className={button} disabled={busy} onClick={() => void request(`/api/client/tasks/${encodeURIComponent(taskId)}/workspace/checklists/packages/${encodeURIComponent(checklist.id)}/attachments/${encodeURIComponent(String(file.id))}`, "DELETE").catch((cause) => setError(cause instanceof Error ? cause.message : "Attachment could not be removed."))}>Remove</button>
                  </div>)}
                </div>
              </div>
              <details>
                <summary className="cursor-pointer text-sm font-semibold">Completion and reopen history ({checklist.history.length})</summary>
                {checklist.history.length ? <ol className="mt-2 space-y-1 text-sm">{checklist.history.map((entry) => <li key={String(entry.id)}>{String(entry.actor_name)} changed {String(entry.previous_status)} to {String(entry.new_status)} Â· {new Date(String(entry.changed_at)).toLocaleString()}</li>)}</ol> : <p className="mt-2 text-sm text-slate-600">No completion changes recorded.</p>}
              </details>
            </article>)}
          </div>}
          <div className="space-y-2" aria-label="Checklist progress">
            <p className="text-sm font-medium text-slate-600">{data.checklists.filter((item) => item.is_completed === true).length} of {data.checklists.length} checklist items complete</p>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-teal-700" style={{ width: `${data.checklists.length ? Math.round(data.checklists.filter((item) => item.is_completed === true).length / data.checklists.length * 100) : 0}%` }} /></div>
          </div>
          <form className="grid gap-2 md:grid-cols-4" onSubmit={(event) => { event.preventDefault(); void submitWorkspaceAction("checklist_add", {
            title: checklistTitle,
            checklistName: checklistName,
            stepInstructions: checklistInstructions,
            targetCompletionDate: checklistTargetDate,
            responsiblePersonIds: checklistAssignees ? [checklistAssignees] : [],
          }).then(() => { setChecklistTitle(""); setChecklistName(""); setChecklistInstructions(""); setChecklistTargetDate(""); setChecklistAssignees(""); }); }}>
            <input className={input} maxLength={200} required placeholder="Checklist name" value={checklistName} onChange={(event) => setChecklistName(event.target.value)} />
            <input className={input} maxLength={500} required placeholder="Checklist item" value={checklistTitle} onChange={(event) => setChecklistTitle(event.target.value)} />
            <input className={input} maxLength={2000} placeholder="Step-by-step instructions" value={checklistInstructions} onChange={(event) => setChecklistInstructions(event.target.value)} />
            <input className={input} type="date" required aria-label="Checklist target completion date" value={checklistTargetDate} onChange={(event) => setChecklistTargetDate(event.target.value)} />
            <select className={input} value={checklistAssignees} onChange={(event) => setChecklistAssignees(event.target.value)} aria-label="Responsible person">
              <option value="">Unassigned</option>
              {team.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
            </select>
            <button className={button} disabled={busy || !checklistTargetDate}>Add item</button>
          </form>
          {data.checklists.map((item) => <div key={String(item.id)} className="flex items-center gap-3 rounded-lg border p-3">
            <input aria-label={`Complete ${String(item.title)}`} type="checkbox" checked={item.is_completed === true} onChange={(event) => void patchChecklist(item, { isCompleted: event.target.checked })} />
            <input aria-label="Checklist item title" className={`${input} min-h-9`} defaultValue={String(item.title)} onBlur={(event) => { if (event.target.value.trim() && event.target.value !== item.title) void patchChecklist(item, { title: event.target.value }); }} />
            <div className="min-w-0 flex-1">
              {typeof item.checklist_name === "string" && <p className="text-xs font-semibold text-teal-800">{item.checklist_name}</p>}
              {typeof item.step_instructions === "string" && <p className="text-sm text-slate-600">{item.step_instructions}</p>}
              {typeof item.individual_target_date === "string" && <p className="text-xs text-slate-500">Step deadline: {item.individual_target_date}</p>}
            </div>
            {item.is_completed === true && <span className="text-xs text-emerald-700">Complete</span>}
          </div>)}
          <h3 className="pt-3 font-semibold">Subtasks</h3>
          <form className="grid gap-2 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void submitWorkspaceAction("create_subtask", { title: subtaskTitle, description: subtaskDescription, assignedTo: subtaskAssignee }).then(() => { setSubtaskTitle(""); setSubtaskDescription(""); }); }}>
            <input className={input} required maxLength={200} placeholder="Subtask title" value={subtaskTitle} onChange={(event) => setSubtaskTitle(event.target.value)} />
            <input className={input} maxLength={2000} placeholder="Description (optional)" value={subtaskDescription} onChange={(event) => setSubtaskDescription(event.target.value)} />
            {data.canEdit && <select className={input} value={subtaskAssignee} onChange={(event) => setSubtaskAssignee(event.target.value)}><option value="">Choose assigneeâ€¦</option>{team.filter((member) => member.role === "client_user").map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</select>}
            <button className={button} disabled={busy || (data.canEdit && !subtaskAssignee)}>Add subtask</button>
          </form>
          {data.subtasks.map((item) => <article key={String(item.id)} className="rounded-lg border p-3"><Link className="font-semibold text-teal-800 underline" href={workspaceHref(`/client/work/tasks/${encodeURIComponent(String(item.id))}`)}>{String(item.title)}</Link><p className="mt-1 text-sm text-slate-600">{String(item.status).replaceAll("_", " ")} Â· {readableDate(item.due_date)}</p></article>)}
        </section>}

        {section === "comments" && <section className="dm-task-panel">
          <h2 className="dm-section-heading">Task discussion</h2>
          <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void submitWorkspaceAction("comment", { comment }).then(() => setComment("")); }}>
            <label className="block text-sm font-semibold">Add a comment<textarea className={`${input} mt-1 min-h-24`} maxLength={5000} required value={comment} onChange={(event) => setComment(event.target.value)} /></label>
            <button className={button} disabled={busy}>Post comment</button>
          </form>
          {data.comments.length ? data.comments.map((item) => <article key={String(item.id)} className="rounded-lg bg-slate-50 p-4"><div className="flex justify-between gap-2"><strong>{String(item.author_name)}</strong><time className="text-xs text-slate-500">{new Date(String(item.created_at)).toLocaleString()}</time></div><p className="mt-2 whitespace-pre-wrap">{String(item.comment)}</p></article>) : <p className="text-sm text-slate-600">No comments yet.</p>}
        </section>}

        {section === "activity" && <section className="dm-task-panel">
          <h2 className="dm-section-heading">Activity history</h2>
          <ol className="mt-4 space-y-4">{data.activity.map((item) => <li key={String(item.id)} className="border-l-2 border-teal-700 pl-4"><p><strong>{String(item.actor_name)}</strong> {String(item.summary)}</p><time className="text-xs text-slate-500">{new Date(String(item.created_at)).toLocaleString()}</time></li>)}</ol>
          {data.activity.length === 0 && <p className="mt-3 text-sm text-slate-600">No activity recorded yet.</p>}
        </section>}

        {section === "voice" && <section className="dm-task-panel">
          <h2 className="dm-section-heading">Voice notes</h2>
          {data.task.voice_note_available ? <audio controls preload="metadata" className="w-full" src={`/api/client/tasks/${encodeURIComponent(taskId)}/voice?workspace=${encodeURIComponent(workspaceId)}`}>Audio playback is not supported by this browser.</audio> : <p className="text-sm text-slate-600">No voice instructions are attached to this task.</p>}
          <ClientTaskVoiceNotes taskId={taskId} workspaceId={workspaceId} userId={userId} people={team} />
        </section>}

        {section === "reminders" && <section className="dm-task-panel">
          <h2 className="dm-section-heading">Task reminders</h2>
          <p className="text-sm text-slate-600">Reminder delivery, snooze, stop, and re-enable actions are managed through the Workspace notification inbox.</p>
          <ClientPersonalTaskReminders workspaceId={workspaceId} taskId={taskId} />
          <ClientTaskNotificationInbox workspaceId={workspaceId} taskId={taskId} />
        </section>}

        {section === "completion" && <section className="dm-task-panel">
          <h2 className="dm-section-heading">Completion and approval</h2>
          <p className="text-sm text-slate-600">{data.task.requires_completion_evidence ? "Supporting evidence is required before this task can be completed." : "Proof of completion is optional. Independent task documents can be uploaded at any time."}</p>
          {process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true"
            ? <ClientTaskProof taskId={taskId} taskStatus={data.task.status} workspaceId={workspaceId} manager={role === "client_administrator"} />
            : <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Evidence features are disabled until the Development schema is verified.</p>}
        </section>}
              </> : section === "overview" ? <section className="dm-task-panel">
                <h2 className="dm-section-heading">Task details</h2>
                <p className="whitespace-pre-wrap">{task.description || "No description provided."}</p>
                <dl className="dm-task-details">
                  <div><dt>Assigned user</dt><dd>{team.find((member) => member.id === task.assigned_to)?.name ?? "Assigned Workspace Member"}</dd></div>
                  <div><dt>Created by</dt><dd>{team.find((member) => member.id === task.created_by)?.name ?? "Workspace Manager"}</dd></div>
                  <div><dt>Deadline</dt><dd>{readableDate(task.due_date)}</dd></div>
                  <div><dt>Related Workspace</dt><dd>Current Workspace</dd></div>
                </dl>
              </section> : <p className="dm-task-panel">Workspace-only actions are unavailable until the Development schema is verified.</p>}
            </div>
          </div>
        </> : <p role="status" className="dm-task-panel">{error || "Loading task detailsâ€¦"}</p>}
      </section>
      {preview && <dialog open className="dm-explorer-dialog" aria-label={`Preview ${preview.name}`}>
        <header className="dm-dialog-header"><h2 className="dm-section-heading">{preview.name}</h2>
          <button type="button" onClick={() => setPreview(null)}>Close preview</button></header>
        <div className="dm-dialog-body">
          {preview.type.startsWith("image/") ? <Image src={preview.url} alt={preview.name} width={1200} height={900} unoptimized className="max-h-[70dvh] max-w-full object-contain" /> :
            <iframe src={preview.url} title={`Preview ${preview.name}`} className="dm-pdf-preview" />}
        </div>
      </dialog>}
    </main>
  );
}
