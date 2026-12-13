"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx-js-style";
import ClientWorkspaceShell from "@/components/client/ClientWorkspaceShell";
import LegacyWorkInventoryNotice from "@/components/client/work/LegacyWorkInventoryNotice";
import useClientWorkspaceData from "@/components/client/useClientWorkspaceData";
import { exportClientReport, type ClientReportRow } from "@/lib/clientReports";
import {
  createWorkTrackerApi,
  enhancedWorkTrackerTemplate,
  WorkTrackerApiError,
  type WorkTrackerAction,
  type WorkTrackerData,
} from "@/lib/workTracker";

const fieldClass = "mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100";
const statuses = [
  "Not Started", "In Progress", "Waiting", "On Hold", "Under Review",
  "Awaiting Confirmation", "Completed", "Skipped", "Blocked", "Overdue", "Carry Forward",
];
const priorities = ["High", "Medium", "Low", "None"];
const optionalActionColumns = [
  "Start Date", "Target Time", "Completion Date", "Dependencies",
  "Linked Task", "Linked Folder", "Linked Documents", "Last Updated",
];
const excelDateColumns = new Set(["Reporting Date", "Start Date", "Target Date", "Completion Date", "Assigned Date", "Date"]);
const excelStatusColors: Record<string, { fill: string; text: string }> = {
  Completed: { fill: "DCFCE7", text: "166534" },
  "In Progress": { fill: "DBEAFE", text: "1D4ED8" },
  "Under Review": { fill: "DBEAFE", text: "1D4ED8" },
  "Awaiting Confirmation": { fill: "DBEAFE", text: "1D4ED8" },
  Overdue: { fill: "FEE2E2", text: "991B1B" },
  Blocked: { fill: "FEE2E2", text: "991B1B" },
  "Not Started": { fill: "F1F5F9", text: "334155" },
  Waiting: { fill: "FEF3C7", text: "92400E" },
  "On Hold": { fill: "FEF3C7", text: "92400E" },
  "Carry Forward": { fill: "FEF3C7", text: "92400E" },
  Skipped: { fill: "E2E8F0", text: "475569" },
  Draft: { fill: "F1F5F9", text: "334155" },
  Active: { fill: "DBEAFE", text: "1D4ED8" },
  Archived: { fill: "E2E8F0", text: "475569" },
};
const trackerTabs = ["Overview", "My Trackers", "Actions", "Templates", "Reports & Downloads"] as const;
type TrackerTab = (typeof trackerTabs)[number];
type PickerTask = {
  id: string;
  title: string;
  assigned_to: string;
  due_date: string | null;
  status: string;
};
type PickerFolder = { id: string; parent_id: string | null; name: string };
type PickerDocument = {
  id: string;
  folder_id: string | null;
  display_name: string;
  category: string;
  updated_at: string;
  content_type: string | null;
  version_id: string | null;
};
const api = createWorkTrackerApi();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function excelDateSerial(value: unknown) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z?)?$/.exec(value);
  if (!match) return null;
  const [year, month, day] = match[1].split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.toISOString().slice(0, 10) !== match[1]) return null;
  const daySerial = (date.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
  const timeFraction = match[2]
    ? (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4])) / 86400
    : 0;
  return daySerial + timeFraction;
}

function emptyData(workspaceId = ""): WorkTrackerData {
  return { workspaceId, role: "client_user", trackers: [], actions: [], members: [], activity: [], trackerEvents: [] };
}

function emptyActionForm() {
  return {
    title: "",
    workstream: "",
    originalTiming: "",
    targetDate: "",
    targetTime: "",
    priority: "Medium",
    status: "Not Started",
    progressPercent: 0,
    nextAction: "",
    dependenciesNotes: "",
    linkedTaskId: "",
    documentFolderId: "",
    linkedDocumentIds: [] as string[],
    reviewRequired: false,
    assignedUserIds: [] as string[],
  };
}

export default function ServerBackedWorkTracker() {
  const workspace = useClientWorkspaceData({ includePrototypeWork: false });
  return <ServerBackedWorkTrackerWorkspace key={workspace.authOrganisationId} workspace={workspace} />;
}

function ServerBackedWorkTrackerWorkspace({
  workspace,
}: {
  workspace: ReturnType<typeof useClientWorkspaceData>;
}) {
  const workspaceId = workspace.authOrganisationId;
  const [data, setData] = useState<WorkTrackerData>(() => emptyData(workspaceId));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [schemaUnavailable, setSchemaUnavailable] = useState(false);
  const [message, setMessage] = useState("");
  const [selectedTracker, setSelectedTracker] = useState("");
  const [activeTab, setActiveTab] = useState<TrackerTab>("Overview");
  const [trackerSearch, setTrackerSearch] = useState("");
  const [trackerStatusFilter, setTrackerStatusFilter] = useState("All statuses");
  const [trackerPage, setTrackerPage] = useState(1);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [actionFilterDraft, setActionFilterDraft] = useState({
    workstream: "",
    member: "",
    priority: "",
    status: "",
    review: "",
    from: "",
    to: "",
  });
  const [actionFilters, setActionFilters] = useState(actionFilterDraft);
  const [visibleColumns, setVisibleColumns] = useState<string[]>([]);
  const [selectedActionIds, setSelectedActionIds] = useState<string[]>([]);
  const [templatePreview, setTemplatePreview] = useState(false);
  const [templateName, setTemplateName] = useState("Deadline Monitor Enhanced Work Tracker");
  const [templateStartDate, setTemplateStartDate] = useState(localDate());
  const [templateEndDate, setTemplateEndDate] = useState(localDate());
  const [templateRequestKey, setTemplateRequestKey] = useState("");
  const [templateOwnerId, setTemplateOwnerId] = useState("");
  const [templateDuplicate, setTemplateDuplicate] = useState(false);
  const [duplicateTrackerId, setDuplicateTrackerId] = useState("");
  const [creationReceipt, setCreationReceipt] = useState<{
    id: string;
    name: string;
    actionCount: number;
    workstreamCount: number;
    createdAt: string;
  } | null>(null);
  const [tasks, setTasks] = useState<PickerTask[]>([]);
  const [folders, setFolders] = useState<PickerFolder[]>([]);
  const [documents, setDocuments] = useState<PickerDocument[]>([]);
  const [pickerError, setPickerError] = useState("");
  const [pickerLoading, setPickerLoading] = useState(true);
  const [taskSearch, setTaskSearch] = useState("");
  const [folderSearch, setFolderSearch] = useState("");
  const [documentSearch, setDocumentSearch] = useState("");
  const [trackerSort, setTrackerSort] = useState<"name" | "created" | "target">("name");
  const [creatingTracker, setCreatingTracker] = useState(false);
  const [editingTrackerId, setEditingTrackerId] = useState("");
  const [creatingAction, setCreatingAction] = useState(false);
  const [editingActionId, setEditingActionId] = useState("");
  const [saving, setSaving] = useState(false);
  const [trackerForm, setTrackerForm] = useState({
    name: "",
    description: "",
    periodType: "Weekly tracker",
    startDate: "",
    endDate: "",
    ownerId: "",
    status: "Active",
  });
  const [actionForm, setActionForm] = useState(emptyActionForm);
  const [assignmentDrafts, setAssignmentDrafts] = useState<Record<string, string[]>>({});

  const load = useCallback(async () => {
    if (!workspaceId) {
      setLoading(false);
      setData(emptyData());
      setLoadFailed(false);
      setSchemaUnavailable(false);
      return;
    }
    setLoading(true);
    setLoadFailed(false);
    setSchemaUnavailable(false);
    setError("");
    try {
      const result = await api.load(workspaceId);
      setData(result);
      setSelectedTracker((current) =>
        result.trackers.some((tracker) => tracker.id === current)
          ? current
          : result.trackers[0]?.id ?? "",
      );
      setError("");
    } catch (caught) {
      const failure = caught instanceof Error ? caught.message : "Work Tracker could not be loaded.";
      setError(failure);
      setLoadFailed(true);
      setSchemaUnavailable(
        caught instanceof WorkTrackerApiError &&
        caught.code === "WORK_TRACKER_SCHEMA_UNAVAILABLE",
      );
      setData(emptyData(workspaceId));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    void fetch(`/api/client/work-tracker/pickers?workspace=${encodeURIComponent(workspaceId)}`, {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || result.workspaceId !== workspaceId ||
          !Array.isArray(result.tasks) || !Array.isArray(result.folders) || !Array.isArray(result.documents)) {
        throw new Error(isRecord(result) && typeof result.error === "string"
          ? result.error
          : "Workspace link selectors could not be loaded.");
      }
      const validTasks = result.tasks.filter((item): item is PickerTask =>
        isRecord(item) && typeof item.id === "string" && typeof item.title === "string" &&
        typeof item.assigned_to === "string" && typeof item.status === "string" &&
        (item.due_date === null || typeof item.due_date === "string"));
      const validFolders = result.folders.filter((item): item is PickerFolder =>
        isRecord(item) && typeof item.id === "string" && typeof item.name === "string" &&
        (item.parent_id === null || typeof item.parent_id === "string"));
      const validDocuments = result.documents.filter((item): item is PickerDocument =>
        isRecord(item) && typeof item.id === "string" && typeof item.display_name === "string" &&
        (item.folder_id === null || typeof item.folder_id === "string") &&
        typeof item.updated_at === "string" &&
        (item.content_type === null || typeof item.content_type === "string") &&
        typeof item.version_id === "string");
      if (!controller.signal.aborted) {
        setTasks(validTasks);
        setFolders(validFolders);
        setDocuments(validDocuments);
      }
    }).catch((pickerLoadError: unknown) => {
      if (!controller.signal.aborted) {
        setPickerError(pickerLoadError instanceof Error
          ? pickerLoadError.message
          : "Workspace link selectors could not be loaded.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setPickerLoading(false);
    });
    return () => controller.abort();
  }, [workspaceId]);

  const isManager = workspace.role === "client_administrator";
  const currentUserId = workspace.userId;

const canCreateTracker =
  Boolean(workspaceId && currentUserId && (isManager || workspace.role === "client_user"));

const canManageTracker = (tracker: { owner_id: string | null }) =>
  isManager || Boolean(currentUserId && tracker.owner_id === currentUserId);
  const selectedTrackerRow = data.trackers.find(({ id }) => id === selectedTracker);
  const actions = useMemo(() => data.actions.filter((action) =>
    !selectedTracker || action.tracker_id === selectedTracker
  ), [data.actions, selectedTracker]);
  const filteredActions = useMemo(() => actions.filter((action) => {
    const matchesWorkstream = !actionFilters.workstream ||
      (action.workstream?.trim() || "Unassigned Workstream") === actionFilters.workstream;
    const matchesMember = !actionFilters.member ||
      action.assignments.some((assignment) => assignment.assigned_user_id === actionFilters.member);
    const matchesPriority = !actionFilters.priority || action.priority === actionFilters.priority;
    const matchesStatus = !actionFilters.status || action.status === actionFilters.status;
    const matchesReview = !actionFilters.review ||
      (actionFilters.review === "yes" ? action.review_required : !action.review_required);
    const matchesFrom = !actionFilters.from || Boolean(action.target_date && action.target_date >= actionFilters.from);
    const matchesTo = !actionFilters.to || Boolean(action.target_date && action.target_date <= actionFilters.to);
    return matchesWorkstream && matchesMember && matchesPriority && matchesStatus &&
      matchesReview && matchesFrom && matchesTo;
  }), [actions, actionFilters]);
  const workstreams = useMemo(() => [...new Set(actions.map((action) =>
    action.workstream?.trim() || "Unassigned Workstream",
  ))].sort((a, b) => a.localeCompare(b)), [actions]);
  const workstreamGroups = useMemo(() => workstreams.map((workstream) => ({
    workstream,
    actions: filteredActions.filter((action) =>
      (action.workstream?.trim() || "Unassigned Workstream") === workstream,
    ),
  })).filter((group) => group.actions.length), [filteredActions, workstreams]);
  const actionMatches = useMemo(() => {
    const query = trackerSearch.trim().toLocaleLowerCase("en-US");
    return data.trackers.filter((tracker) =>
      (trackerStatusFilter === "All statuses" || tracker.status === trackerStatusFilter) &&
      (!query || `${tracker.name} ${tracker.description ?? ""}`.toLocaleLowerCase("en-US").includes(query)),
    ).sort((left, right) => {
      if (trackerSort === "created") return (right.created_at ?? "").localeCompare(left.created_at ?? "");
      if (trackerSort === "target") return left.end_date.localeCompare(right.end_date);
      return left.name.localeCompare(right.name);
    });
  }, [data.trackers, trackerSearch, trackerStatusFilter, trackerSort]);
  const trackerPageSize = 10;
  const trackerPageCount = Math.max(1, Math.ceil(actionMatches.length / trackerPageSize));
  const visibleTrackers = actionMatches.slice((trackerPage - 1) * trackerPageSize, trackerPage * trackerPageSize);
  const dueTodayCount = actions.filter((action) =>
    action.target_date === localDate() && !["Completed", "Skipped"].includes(action.status)
  ).length;
  const overdueCount = actions.filter((action) =>
    action.target_date && action.target_date < localDate() &&
    !["Completed", "Skipped"].includes(action.status)
  ).length;
  const completedCount = actions.filter((action) => action.status === "Completed").length;
  const outstandingCount = actions.filter((action) => !["Completed", "Skipped"].includes(action.status)).length;
  const awaitingReviewCount = actions.filter((action) => action.review_required &&
    ["Under Review", "Awaiting Confirmation"].includes(action.status)).length;
  const folderPath = (folderId: string | null) => {
    if (!folderId) return "Root";
    const names: string[] = [];
    const visited = new Set<string>();
    let current = folders.find(({ id }) => id === folderId);
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      names.unshift(current.name);
      current = current.parent_id ? folders.find(({ id }) => id === current?.parent_id) : undefined;
    }
    return names.join(" / ") || "Unavailable or removed";
  };
  const selectedDocuments = actionForm.linkedDocumentIds
    .map((id) => documents.find((document) => document.id === id))
    .filter((document): document is PickerDocument => Boolean(document));
  const unavailableSelectedDocumentIds = actionForm.linkedDocumentIds
    .filter((id) => !documents.some((document) => document.id === id));

  async function submitTracker(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId) return;
    setSaving(true);
    try {
      const result = await api.createTracker(workspaceId, {
  ...trackerForm,
  ownerId: isManager ? trackerForm.ownerId : currentUserId,
});
      setMessage("Tracker created successfully.");
      setCreatingTracker(false);
      setEditingTrackerId("");
      setTrackerForm({
        ...trackerForm,
        name: "",
        description: "",
        ownerId: "",
        status: "Active",
      });
      await load();
      if (isRecord(result.tracker) && typeof result.tracker.id === "string") {
        setSelectedTracker(result.tracker.id);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Tracker could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function createTemplateTracker(confirmedCopy = false, requestKeyOverride?: string) {
    if (!workspaceId) return;
    const name = templateName.trim();
    const ownerId = isManager
      ? templateOwnerId || data.members[0]?.userId || ""
      : currentUserId;
    const requestKey = requestKeyOverride ?? templateRequestKey;
    if (!name || !ownerId || !templateStartDate || !templateEndDate ||
        templateStartDate > templateEndDate || !requestKey) {
      setError("Enter a tracker name, active Workspace owner, and valid start and target dates.");
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const result = await api.createTracker(workspaceId, {
        template: "enhanced-work-tracker",
        name,
        startDate: templateStartDate,
        endDate: templateEndDate,
        ...(isManager ? { ownerId } : {}),
        allowDuplicate: confirmedCopy,
        requestKey,
      });
      if (result.duplicate === true) {
        setDuplicateTrackerId(
          isRecord(result.tracker) && typeof result.tracker.id === "string"
            ? result.tracker.id
            : "",
        );
        setTemplateDuplicate(true);
        setMessage("A tracker using this template already exists in this Workspace.");
        return;
      }
      if (!isRecord(result.tracker) || typeof result.tracker.id !== "string") {
        throw new Error("Tracker was created, but its confirmation details were unavailable.");
      }
      const actionCount = typeof result.actionCount === "number" ? result.actionCount : enhancedWorkTrackerTemplate.length;
      const workstreamCount = typeof result.workstreamCount === "number" ? result.workstreamCount : templateWorkstreamCount;
      setCreationReceipt({
        id: result.tracker.id,
        name: typeof result.tracker.name === "string" ? result.tracker.name : name,
        actionCount,
        workstreamCount,
        createdAt: typeof result.tracker.created_at === "string" ? result.tracker.created_at : new Date().toISOString(),
      });
      setMessage("Tracker created successfully.");
      setTemplatePreview(false);
      setTemplateDuplicate(false);
      setTemplateRequestKey("");
      await load();
      setSelectedTracker(result.tracker.id);
      setActiveTab("Templates");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Template tracker could not be created.");
    } finally {
      setSaving(false);
    }
  }

  function openExistingTemplateTracker() {
    const existing = data.trackers.find((tracker) => tracker.id === duplicateTrackerId);
    if (!existing) return;
    setSelectedTracker(existing.id);
    setActiveTab("Actions");
    setTemplateDuplicate(false);
  }

  function beginEditTracker(tracker: WorkTrackerData["trackers"][number]) {
    setTrackerForm({
      name: tracker.name,
      description: tracker.description ?? "",
      periodType: tracker.period_type,
      startDate: tracker.start_date,
      endDate: tracker.end_date,
      ownerId: tracker.owner_id ?? "",
      status: tracker.status,
    });
    setSelectedTracker(tracker.id);
    setEditingTrackerId(tracker.id);
    setCreatingTracker(true);
    setActiveTab("My Trackers");
  }

  async function saveTrackerChanges(event: FormEvent<HTMLFormElement>, trackerId: string) {
    event.preventDefault();
    if (!workspaceId) return;
    setSaving(true);
    setError("");
    try {
      await api.updateTracker(workspaceId, isManager
        ? { trackerId, ...trackerForm }
        : {
          trackerId,
          name: trackerForm.name,
          description: trackerForm.description,
          startDate: trackerForm.startDate,
          endDate: trackerForm.endDate,
        });
      setMessage("Tracker details updated and recorded.");
      setCreatingTracker(false);
      setEditingTrackerId("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Tracker details could not be updated.");
    } finally {
      setSaving(false);
    }
  }

  async function updateTrackerStatus(trackerId: string, status: string) {
    if (!workspaceId) return;
    setSaving(true);
    setError("");
    try {
      await api.updateTracker(workspaceId, { trackerId, status });
      setMessage(status === "Archived" ? "Tracker archived. Its actions and history were preserved." : "Tracker status updated.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Tracker status could not be updated.");
    } finally {
      setSaving(false);
    }
  }

  async function submitAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId || !selectedTracker) return;
    setSaving(true);
    try {
      if (editingActionId) {
        const updatePayload: Record<string, unknown> = {
          ...actionForm,
          operation: "update",
          actionId: editingActionId,
        };
        if (!isManager) {
          delete updatePayload.reviewRequired;
          delete updatePayload.assignedUserIds;
        }
        await api.updateAction(workspaceId, updatePayload);
        setMessage("Action changes saved to the Workspace tracker.");
      } else {
        await api.createAction(workspaceId, {
          ...actionForm,
          trackerId: selectedTracker,
          assignedUserIds: actionForm.assignedUserIds,
        });
        setMessage("Action saved to the Workspace tracker.");
      }
      setCreatingAction(false);
      setEditingActionId("");
      setActionForm(emptyActionForm());
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Action could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function editAction(action: WorkTrackerAction) {
    setCreatingAction(false);
    setEditingActionId(action.id);
    setActionForm({
      title: action.title,
      workstream: action.workstream ?? "",
      originalTiming: action.original_timing ?? "",
      targetDate: action.target_date ?? "",
      targetTime: action.target_time ?? "",
      priority: action.priority,
      status: action.status,
      progressPercent: action.progress_percent,
      nextAction: action.next_action ?? "",
      dependenciesNotes: action.dependencies_notes ?? "",
      linkedTaskId: action.linked_task_id ?? "",
      documentFolderId: action.document_folder_id ?? "",
      linkedDocumentIds: action.linked_documents?.map((document) => document.id) ?? [],
      reviewRequired: action.review_required,
      assignedUserIds: action.assignments.map(({ assigned_user_id }) => assigned_user_id),
    });
  }

  async function updateStatus(action: WorkTrackerAction, status: string) {
    if (!workspaceId) return;
    setSaving(true);
    try {
      await api.updateActionStatus(workspaceId, { actionId: action.id, status });
      setMessage(`Action marked ${status.toLowerCase()}.`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Action status could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function updateAssignments(action: WorkTrackerAction) {
    if (!workspaceId) return;
    const ids = assignmentDrafts[action.id] ?? action.assignments.map(({ assigned_user_id }) => assigned_user_id);
    setSaving(true);
    try {
      await api.assignAction(workspaceId, {
        actionId: action.id,
        operation: "assign",
        assignments: ids.map((userId) => ({
          userId,
          role: action.assignments.find((assignment) => assignment.assigned_user_id === userId)?.role_on_action ?? "Contributor",
        })),
      });
      setMessage("Action assignments updated.");
      setAssignmentDrafts((current) => {
        const next = { ...current };
        delete next[action.id];
        return next;
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Assignments could not be updated.");
    } finally {
      setSaving(false);
    }
  }

  function actionsForScope(trackerId: string, scope: "full" | "filtered" | "selected") {
    const trackerActions = data.actions.filter((action) => action.tracker_id === trackerId);
    if (scope === "full") return trackerActions;
    if (scope === "selected") {
      return trackerActions.filter((action) => selectedActionIds.includes(action.id));
    }
    return filteredActions.filter((action) => action.tracker_id === trackerId);
  }

  function actionReportRows(exportActions: WorkTrackerAction[]): ClientReportRow[] {
    const normalized: Record<string, ClientReportRow["normalizedStatus"]> = {
      "Not Started": "not_started",
      "In Progress": "in_progress",
      Waiting: "awaiting_confirmation",
      "On Hold": "in_progress",
      "Under Review": "in_progress",
      "Awaiting Confirmation": "awaiting_confirmation",
      Completed: "completed",
      Skipped: "skipped",
      Blocked: "blocked",
      Overdue: "overdue",
      "Carry Forward": "upcoming",
    };
    const orderedWorkstreams = [...new Set(exportActions.map((action) =>
      action.workstream?.trim() || "Unassigned Workstream",
    ))].sort((a, b) => a.localeCompare(b));
    const workstreamNumbers = new Map(orderedWorkstreams.map((name, index) => [name, index + 1]));
    const sequenceByWorkstream = new Map<string, number>();
    return exportActions.map((action) => {
      const workstream = action.workstream?.trim() || "Unassigned Workstream";
      const sequence = (sequenceByWorkstream.get(workstream) ?? 0) + 1;
      sequenceByWorkstream.set(workstream, sequence);
      const actionNumber = action.action_number ?? `${workstreamNumbers.get(workstream) ?? 1}.${sequence}`;
      const assigned = action.assignments.map((assignment) =>
        data.members.find((member) => member.userId === assignment.assigned_user_id)?.name,
      ).filter((name): name is string => Boolean(name));
      const folder = folders.find(({ id }) => id === action.document_folder_id)?.name;
      const linkedDocs = action.linked_documents?.map((document) => document.display_name).join(", ");
      const task = tasks.find(({ id }) => id === action.linked_task_id);
      return {
        id: action.id,
        organisationId: action.organisation_id,
        type: "Work Tracker action",
        status: action.status,
        normalizedStatus: normalized[action.status],
        dueDate: action.target_date ?? "",
        category: action.workstream ?? "",
        person: assigned.join(", ") || "Unassigned",
        priority: action.priority,
        cells: {
          "Action Number": actionNumber,
          "Start Date": action.date_assigned ?? "",
          Workstream: workstream,
          "Action Title": action.title,
          "Responsible Person": assigned.join(", ") || "Unassigned",
          Priority: action.priority,
          "Target Date": action.target_date ?? "",
          "Target Time": action.target_time ?? "",
          Status: action.status,
          Progress: `${action.progress_percent}%`,
          "Review Required": action.review_required ? "Yes" : "No",
          "Next Action": action.next_action ?? "",
          "Linked Task": task?.title ?? action.linked_task_title ?? (action.linked_task_id ? "Unavailable or removed" : ""),
          "Linked Folder": folder ?? action.document_folder_name ?? (action.document_folder_id ? "Unavailable or removed" : ""),
          "Linked Documents": linkedDocs ?? (action.document_link ? "Unavailable or removed" : ""),
          Dependencies: action.dependencies_notes ?? "",
          "Completion Date": action.actual_completion ?? "",
        },
      };
    });
  }

  async function downloadTracker(
    trackerId: string,
    format: "xlsx" | "pdf" | "docx",
    scope: "full" | "filtered" | "selected" = "full",
  ) {
    const tracker = data.trackers.find(({ id }) => id === trackerId);
    if (!tracker) {
      setError("Select an available tracker before exporting.");
      return;
    }
    const exportActions = actionsForScope(trackerId, scope);
    if (!exportActions.length) {
      setError(scope === "selected" ? "Select at least one action to export." : "There are no actions matching this export.");
      return;
    }
    const columns = [
      "Action Number", "Start Date", "Workstream", "Action Title", "Responsible Person", "Priority",
      "Target Date", "Target Time", "Status", "Progress", "Review Required",
      "Next Action", "Linked Task", "Linked Folder", "Linked Documents", "Dependencies",
      "Completion Date",
    ];
    const rows = actionReportRows(exportActions);
    const workspaceName = workspace.organisation?.company ?? "Workspace";
    setSaving(true);
    setError("");
    try {
      if (format !== "xlsx") {
        await exportClientReport({
          format,
          organisation: workspaceName,
          reportTitle: `${tracker.name} — Work Tracker`,
          periodLabel: `${tracker.start_date} to ${tracker.end_date}`,
          columns,
          rows,
          workspaceId,
        });
        setMessage(`${scope === "full" ? "Full" : scope === "filtered" ? "Filtered" : "Selected"} tracker ${format.toUpperCase()} export prepared.`);
        return;
      }

      const workbook = XLSX.utils.book_new();
      const completed = exportActions.filter((action) => action.status === "Completed").length;
      const overdue = exportActions.filter((action) =>
        action.target_date && action.target_date < localDate() &&
        !["Completed", "Skipped"].includes(action.status),
      ).length;
      const overview = [
        ["Deadline Monitor"],
        ["Workspace", workspaceName],
        ["Tracker", tracker.name],
        ["Description", tracker.description ?? ""],
        ["Reporting Date", localDate()],
        ["Start Date", tracker.start_date],
        ["Target Date", tracker.end_date],
        ["Total Actions", exportActions.length],
        ["Completed Actions", completed],
        ["Outstanding Actions", exportActions.length - completed],
        ["Overdue Actions", overdue],
      ];
      const actionRows = [
        columns,
        ...rows.map((row) => columns.map((column) => row.cells[column] ?? "")),
      ];
      const streamRows: Array<Array<string | number>> = [
        ["Workstream", "Total Actions", "Completed", "Outstanding", "Overdue"],
      ];
      for (const stream of [...new Set(exportActions.map((action) => action.workstream || "Unassigned Workstream"))].sort()) {
        const streamActions = exportActions.filter((action) => (action.workstream || "Unassigned Workstream") === stream);
        streamRows.push([
          stream,
          streamActions.length,
          streamActions.filter((action) => action.status === "Completed").length,
          streamActions.filter((action) => !["Completed", "Skipped"].includes(action.status)).length,
          streamActions.filter((action) => action.target_date && action.target_date < localDate() &&
            !["Completed", "Skipped"].includes(action.status)).length,
        ]);
      }
      const assignmentRows: Array<Array<string | number>> = [
        ["Action Number", "Action Title", "Responsible Person", "Role", "Status", "Assigned Date", "Completion Date"],
      ];
      for (const action of exportActions) {
        for (const assignment of action.assignments) {
          assignmentRows.push([
            action.action_number ?? "",
            action.title,
            data.members.find((member) => member.userId === assignment.assigned_user_id)?.name ?? "Workspace member",
            assignment.role_on_action,
            assignment.assignment_status,
            assignment.assigned_date ?? "",
            assignment.completed_date ?? "",
          ]);
        }
      }
      const actionIds = new Set(exportActions.map((action) => action.id));
      const activityRows: Array<Array<string | number>> = [
        ["Action Number", "Actor", "Event", "Summary", "Date"],
        ...data.activity.filter((event) => actionIds.has(event.action_id)).map((event) => [
          exportActions.find((action) => action.id === event.action_id)?.action_number ?? "",
          event.actor_name,
          event.event_type,
          event.summary,
          event.created_at,
        ]),
      ];
      const sheets: Array<[string, Array<Array<string | number>>]> = [
        ["Tracker Overview", overview],
        ["Action Register", actionRows],
        ["Workstreams", streamRows],
        ["Assignments", assignmentRows],
        ["Activity History", activityRows],
      ];
      for (const [name, values] of sheets) {
        const sheet = XLSX.utils.aoa_to_sheet(values);
        sheet["!cols"] = (values[0] ?? []).map((heading) => ({
          wch: Math.min(42, Math.max(14, String(heading).length + 4)),
        }));
        if (values.length > 1 && name !== "Tracker Overview") {
          sheet["!freeze"] = { xSplit: 0, ySplit: 1 };
          sheet["!autofilter"] = { ref: XLSX.utils.encode_range({
            s: { r: 0, c: 0 }, e: { r: values.length - 1, c: Math.max(0, values[0].length - 1) },
          }) };
          for (let column = 0; column < (values[0] ?? []).length; column += 1) {
            const headerAddress = XLSX.utils.encode_cell({ r: 0, c: column });
            const headerCell = sheet[headerAddress];
            if (headerCell) headerCell.s = {
              font: { bold: true, color: { rgb: "FFFFFF" } },
              fill: { fgColor: { rgb: "0F766E" } },
              alignment: { wrapText: true, vertical: "center" },
            };
            const heading = String(values[0][column] ?? "");
            for (let rowIndex = 1; rowIndex < values.length; rowIndex += 1) {
              const cellAddress = XLSX.utils.encode_cell({ r: rowIndex, c: column });
              const cell = sheet[cellAddress];
              if (!cell) continue;
              if (excelDateColumns.has(heading) && typeof cell.v === "string") {
                const serial = excelDateSerial(cell.v);
                if (serial !== null) {
                  cell.v = serial;
                  cell.t = "n";
                  cell.z = heading === "Date" ? "yyyy-mm-dd hh:mm" : "yyyy-mm-dd";
                }
              }
              if (heading === "Progress" && typeof cell.v === "string" && /^\d{1,3}%$/.test(cell.v)) {
                cell.v = Number(cell.v.slice(0, -1)) / 100;
                cell.t = "n";
                cell.z = "0%";
              }
              if (heading === "Status" && typeof cell.v === "string") {
                const colors = excelStatusColors[cell.v];
                if (colors) cell.s = {
                  font: { bold: true, color: { rgb: colors.text } },
                  fill: { fgColor: { rgb: colors.fill } },
                };
              }
            }
          }
        } else if (name === "Tracker Overview") {
          const title = sheet.A1;
          if (title) title.s = { font: { bold: true, sz: 16, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "0F766E" } } };
          for (const rowIndex of [4, 5, 6]) {
            const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex, c: 1 })];
            const serial = cell ? excelDateSerial(cell.v) : null;
            if (cell && serial !== null) {
              cell.v = serial;
              cell.t = "n";
              cell.z = "yyyy-mm-dd";
            }
          }
        }
        XLSX.utils.book_append_sheet(workbook, sheet, name);
      }
      const slug = tracker.name.normalize("NFKD").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60) || "work-tracker";
      XLSX.writeFile(workbook, `${slug}-tracker.xlsx`);
      setMessage(`${scope === "full" ? "Full" : scope === "filtered" ? "Filtered" : "Selected"} tracker Excel export prepared.`);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "The Work Tracker export could not be generated.");
    } finally {
      setSaving(false);
    }
  }

  const trackerCounts = (trackerId: string) => {
    const rows = data.actions.filter(({ tracker_id }) => tracker_id === trackerId);
    const completed = rows.filter(({ status }) => status === "Completed").length;
    const overdue = rows.filter((action) =>
      action.target_date && action.target_date < localDate() &&
      !["Completed", "Skipped"].includes(action.status),
    ).length;
    return { total: rows.length, completed, outstanding: rows.length - completed, overdue };
  };
  const workspaceName = workspace.organisation?.company ?? "Selected Workspace";
  const templateWorkstreamCount = new Set(enhancedWorkTrackerTemplate.map(({ workstream }) => workstream)).size;

  return (
    <ClientWorkspaceShell title="Work Tracker">
      <main className="space-y-4 p-4 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-950">Work Tracker</h2>
            <p className="mt-1 text-sm text-slate-600">Manage authorised Workspace trackers, workstreams and actions.</p>
          </div>
          <button type="button" onClick={() => void load()} className="min-h-10 rounded-lg border border-slate-300 px-3 font-semibold">Refresh</button>
        </header>
        <nav aria-label="Work Tracker tabs" className="flex gap-1 overflow-x-auto border-b border-slate-200">
          {trackerTabs.map((tab) => (
            <button key={tab} type="button" role="tab" aria-selected={activeTab === tab}
              onClick={() => setActiveTab(tab)}
              className={`min-h-11 whitespace-nowrap border-b-2 px-3 text-sm font-semibold ${activeTab === tab ? "border-teal-700 text-teal-900" : "border-transparent text-slate-600 hover:text-slate-900"}`}>
              {tab}
            </button>
          ))}
        </nav>
        {error && !loadFailed && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
        <details className="text-sm text-slate-600">
          <summary className="cursor-pointer">Legacy browser data information</summary>
          <div className="mt-2"><LegacyWorkInventoryNotice ready={workspace.ready} workspaceId={workspaceId} /></div>
        </details>
        {loading ? <p role="status" className="rounded-lg bg-slate-50 p-5 text-slate-700">Loading Workspace actions…</p> : loadFailed ? (
          <section role="alert" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950">
            <h3 className="font-bold">{schemaUnavailable ? "Work Tracker setup is required" : "Work Tracker data is unavailable"}</h3>
            <p className="text-sm">{error}</p>
            {isManager && (
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled aria-describedby="work-tracker-readiness" className="min-h-10 rounded-lg bg-slate-300 px-4 font-semibold text-slate-600">Create Tracker</button>
                <button type="button" disabled aria-describedby="work-tracker-readiness" className="min-h-10 rounded-lg bg-slate-300 px-4 font-semibold text-slate-600">Create Tracker from Template</button>
              </div>
            )}
            <p id="work-tracker-readiness" className="text-sm">
              {schemaUnavailable
                ? "Manager controls are disabled until the required Development migration is approved, applied and verified."
                : "Tracker counts, tables and Manager actions are hidden until the Workspace data can be loaded."}
            </p>
            <button type="button" onClick={() => void load()} className="min-h-10 rounded-lg border border-amber-800 px-3 font-semibold">Retry load</button>
          </section>
        ) : (
          <>
            {activeTab === "Overview" && (
              <section className="space-y-4">
                <label className="block max-w-lg text-sm font-semibold">Tracker summary
                  <select className={fieldClass} value={selectedTracker} onChange={(event) => setSelectedTracker(event.target.value)}>
                    <option value="">All visible trackers</option>
                    {data.trackers.map((tracker) => <option key={tracker.id} value={tracker.id}>{tracker.name} · {tracker.status}</option>)}
                  </select>
                </label>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {[
                    ["Total Trackers", selectedTracker ? 1 : data.trackers.length],
                    ["Active Trackers", data.trackers.filter((tracker) => (!selectedTracker || tracker.id === selectedTracker) && tracker.status === "Active").length],
                    ["Total Actions", actions.length],
                    ["Completed Actions", completedCount],
                    ["Outstanding Actions", outstandingCount],
                    ["Overdue Actions", overdueCount],
                    ["Actions Awaiting Review", awaitingReviewCount],
                  ].map(([label, count]) => (
                    <div key={label} className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-sm text-slate-600">{label}</p><p className="mt-1 text-2xl font-bold text-slate-950">{count}</p>
                    </div>
                  ))}
                </div>
                <p className="text-sm text-slate-600">Due today: <strong>{dueTodayCount}</strong>. Status totals reflect only records you are authorised to view.</p>
              </section>
            )}

            {activeTab === "My Trackers" && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div><h3 className="text-lg font-bold">Tracker Register</h3><p className="text-sm text-slate-600">Trackers and action counts in {workspaceName}.</p></div>
                  {canCreateTracker && <button type="button" onClick={() => {
                    setTrackerForm((current) => ({ ...current, startDate: current.startDate || localDate(), endDate: current.endDate || localDate(new Date(Date.now() + 6 * 86400000)) }));
                    setEditingTrackerId("");
                    setCreatingTracker(true);
                  }} className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white">+ Create Tracker</button>}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="text-sm font-semibold">Search trackers<input className={fieldClass} value={trackerSearch} onChange={(event) => { setTrackerSearch(event.target.value); setTrackerPage(1); }} /></label>
                  <label className="text-sm font-semibold">Status<select className={fieldClass} value={trackerStatusFilter} onChange={(event) => { setTrackerStatusFilter(event.target.value); setTrackerPage(1); }}><option>All statuses</option>{["Draft", "Active", "Completed", "Archived"].map((status) => <option key={status}>{status}</option>)}</select></label>
                  <label className="text-sm font-semibold">Sort by<select className={fieldClass} value={trackerSort} onChange={(event) => setTrackerSort(event.target.value as typeof trackerSort)}><option value="name">Name</option><option value="created">Created date</option><option value="target">Target date</option></select></label>
                </div>
                {creatingTracker && canCreateTracker && (
                  <form onSubmit={(event) => editingTrackerId ? void saveTrackerChanges(event, editingTrackerId) : void submitTracker(event)} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
                    <h4 className="text-lg font-bold sm:col-span-2 lg:col-span-3">{editingTrackerId ? "Edit tracker" : "Create tracker"}</h4>
                    <label className="text-sm font-semibold">Name<input required maxLength={120} className={fieldClass} value={trackerForm.name} onChange={(event) => setTrackerForm({ ...trackerForm, name: event.target.value })} /></label>
                    {!editingTrackerId && <label className="text-sm font-semibold">Period<select className={fieldClass} value={trackerForm.periodType} onChange={(event) => setTrackerForm({ ...trackerForm, periodType: event.target.value })}>{["Daily checklist", "Weekly tracker", "Monthly tracker", "Custom tracker"].map((item) => <option key={item}>{item}</option>)}</select></label>}
                    {!editingTrackerId && isManager && (
  <label className="text-sm font-semibold">
    Owner
    <select
      required
      className={fieldClass}
      value={isManager ? trackerForm.ownerId : currentUserId}
      disabled={!isManager}
      onChange={(event) =>
        setTrackerForm({
          ...trackerForm,
          ownerId: event.target.value,
        })
      }
    >
      <option value="">Select an active member</option>
      {data.members
        .filter((member) => isManager || member.userId === currentUserId)
        .map((member) => (
          <option key={member.userId} value={member.userId}>
            {member.name}
          </option>
        ))}
    </select>
  </label>
)}
                    {!editingTrackerId && !isManager && <p className="text-sm text-slate-600">Owner: You. Members can create trackers only for themselves.</p>}
                    <label className="text-sm font-semibold">Start date<input required type="date" className={fieldClass} value={trackerForm.startDate} onChange={(event) => setTrackerForm({ ...trackerForm, startDate: event.target.value })} /></label>
                    <label className="text-sm font-semibold">Target date<input required type="date" className={fieldClass} value={trackerForm.endDate} onChange={(event) => setTrackerForm({ ...trackerForm, endDate: event.target.value })} /></label>
                    {isManager && <label className="text-sm font-semibold">Status<select className={fieldClass} value={trackerForm.status} onChange={(event) => setTrackerForm({ ...trackerForm, status: event.target.value })}>{["Draft", "Active", "Completed", "Archived"].map((item) => <option key={item}>{item}</option>)}</select></label>}
                    <label className="text-sm font-semibold sm:col-span-2 lg:col-span-3">Description<textarea maxLength={2000} className={fieldClass} value={trackerForm.description} onChange={(event) => setTrackerForm({ ...trackerForm, description: event.target.value })} /></label>
                    <div className="flex gap-2 sm:col-span-2 lg:col-span-3"><button disabled={saving} className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Save tracker</button><button type="button" onClick={() => { setCreatingTracker(false); setEditingTrackerId(""); }} className="min-h-10 rounded-lg border px-4">Cancel</button></div>
                  </form>
                )}
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                  <table className="min-w-[1100px] w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>{["Tracker Name", "Description", "Workspace", "Created Date", "Start Date", "Target Date", "Total Actions", "Completed", "Outstanding", "Overdue", "Status", "Actions"].map((heading) => <th key={heading} className="px-3 py-3">{heading}</th>)}</tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleTrackers.map((tracker) => {
                        const counts = trackerCounts(tracker.id);
                        return <tr key={tracker.id}>
                          <td className="px-3 py-3 font-semibold">{tracker.name}{tracker.template_key && <span className="mt-1 block text-xs font-normal text-teal-800">Enhanced Work Tracker template</span>}</td><td className="max-w-64 px-3 py-3">{tracker.description || "—"}</td><td className="px-3 py-3">{workspaceName}</td>
                          <td className="px-3 py-3">{tracker.created_at ? new Date(tracker.created_at).toLocaleDateString() : "—"}</td><td className="px-3 py-3">{tracker.start_date}</td><td className="px-3 py-3">{tracker.end_date}</td>
                          <td className="px-3 py-3">{counts.total}</td><td className="px-3 py-3">{counts.completed}</td><td className="px-3 py-3">{counts.outstanding}</td><td className="px-3 py-3">{counts.overdue}</td><td className="px-3 py-3">{tracker.status}</td>
                          <td className="px-3 py-3"><div className="flex flex-wrap gap-1">
                            <button type="button" onClick={() => { setSelectedTracker(tracker.id); setActiveTab("Actions"); }} className="rounded border px-2 py-1">Open Tracker</button>
                            <button type="button" onClick={() => { setSelectedTracker(tracker.id); setActiveTab("Actions"); }} className="rounded border px-2 py-1">View Actions</button>
                            {canManageTracker(tracker) && <button type="button" onClick={() => beginEditTracker(tracker)} className="rounded border px-2 py-1">Edit</button>}
                            {isManager && <button type="button" onClick={() => void updateTrackerStatus(tracker.id, tracker.status === "Archived" ? "Active" : "Archived")} className="rounded border px-2 py-1">{tracker.status === "Archived" ? "Restore" : "Archive"}</button>}
                            <button type="button" onClick={() => void downloadTracker(tracker.id, "xlsx", "full")} className="rounded border border-teal-700 px-2 py-1 text-teal-900">Download Full Tracker</button>
                            <details><summary className="cursor-pointer rounded border px-2 py-1">History</summary><ol className="absolute z-10 mt-1 max-h-56 max-w-80 overflow-auto rounded border bg-white p-3 shadow">{data.trackerEvents.filter(({ tracker_id }) => tracker_id === tracker.id).map((event) => <li key={event.id} className="border-b py-1 text-xs">{data.members.find(({ userId }) => userId === event.actor_id)?.name ?? "Workspace user"} · {event.summary} · {new Date(event.created_at).toLocaleString()}</li>)}{!data.trackerEvents.some(({ tracker_id }) => tracker_id === tracker.id) && <li className="text-xs">No tracker history recorded.</li>}</ol></details>
                          </div></td>
                        </tr>;
                      })}
                      {!visibleTrackers.length && <tr><td colSpan={12} className="p-8 text-center text-slate-600">No trackers match these filters.</td></tr>}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between text-sm"><span>Page {trackerPage} of {trackerPageCount} · {actionMatches.length} trackers</span><div className="flex gap-2"><button type="button" disabled={trackerPage <= 1} onClick={() => setTrackerPage((page) => page - 1)} className="rounded border px-3 py-1 disabled:opacity-40">Previous</button><button type="button" disabled={trackerPage >= trackerPageCount} onClick={() => setTrackerPage((page) => page + 1)} className="rounded border px-3 py-1 disabled:opacity-40">Next</button></div></div>
              </section>
            )}

            {activeTab === "Actions" && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <label className="block max-w-lg flex-1 text-sm font-semibold">Tracker
                    <select className={fieldClass} value={selectedTracker} onChange={(event) => setSelectedTracker(event.target.value)}><option value="">All visible trackers</option>{data.trackers.map((tracker) => <option key={tracker.id} value={tracker.id}>{tracker.name} · {tracker.status}</option>)}</select>
                  </label>
                  {selectedTrackerRow && canManageTracker(selectedTrackerRow) && <button type="button" onClick={() => { setEditingActionId(""); setActionForm(emptyActionForm()); setCreatingAction((current) => !current); }} className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white">+ Add Action</button>}
                </div>
                <button type="button" aria-expanded={filtersExpanded} onClick={() => setFiltersExpanded((expanded) => !expanded)} className="rounded-lg border px-3 py-2 text-sm font-semibold">Filters {filtersExpanded ? "−" : "+"}</button>
                <details className="rounded-lg border bg-white p-3">
                  <summary className="cursor-pointer text-sm font-semibold">Optional columns</summary>
                  <div className="mt-2 flex flex-wrap gap-3">{optionalActionColumns.map((column) => <label key={column} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={visibleColumns.includes(column)} onChange={(event) => setVisibleColumns((current) => event.target.checked ? [...current, column] : current.filter((value) => value !== column))} />{column}</label>)}</div>
                </details>
                {filtersExpanded && <div className="grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="text-sm font-semibold">Workstream<select className={fieldClass} value={actionFilterDraft.workstream} onChange={(event) => setActionFilterDraft({ ...actionFilterDraft, workstream: event.target.value })}><option value="">All workstreams</option>{workstreams.map((stream) => <option key={stream}>{stream}</option>)}</select></label>
                  <label className="text-sm font-semibold">Responsible person<select className={fieldClass} value={actionFilterDraft.member} onChange={(event) => setActionFilterDraft({ ...actionFilterDraft, member: event.target.value })}><option value="">All people</option>{data.members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>
                  <label className="text-sm font-semibold">Priority<select className={fieldClass} value={actionFilterDraft.priority} onChange={(event) => setActionFilterDraft({ ...actionFilterDraft, priority: event.target.value })}><option value="">All priorities</option>{priorities.map((item) => <option key={item}>{item}</option>)}</select></label>
                  <label className="text-sm font-semibold">Status<select className={fieldClass} value={actionFilterDraft.status} onChange={(event) => setActionFilterDraft({ ...actionFilterDraft, status: event.target.value })}><option value="">All statuses</option>{statuses.map((item) => <option key={item}>{item}</option>)}</select></label>
                  <label className="text-sm font-semibold">Review status<select className={fieldClass} value={actionFilterDraft.review} onChange={(event) => setActionFilterDraft({ ...actionFilterDraft, review: event.target.value })}><option value="">All review statuses</option><option value="yes">Review required</option><option value="no">No review required</option></select></label>
                  <label className="text-sm font-semibold">Target from<input type="date" className={fieldClass} value={actionFilterDraft.from} onChange={(event) => setActionFilterDraft({ ...actionFilterDraft, from: event.target.value })} /></label>
                  <label className="text-sm font-semibold">Target to<input type="date" className={fieldClass} value={actionFilterDraft.to} onChange={(event) => setActionFilterDraft({ ...actionFilterDraft, to: event.target.value })} /></label>
                  <div className="flex items-end gap-2"><button type="button" onClick={() => setActionFilters(actionFilterDraft)} className="min-h-10 rounded-lg bg-teal-700 px-3 font-semibold text-white">Apply Filters</button><button type="button" onClick={() => { const cleared = { workstream: "", member: "", priority: "", status: "", review: "", from: "", to: "" }; setActionFilterDraft(cleared); setActionFilters(cleared); }} className="min-h-10 rounded-lg border px-3">Clear Filters</button></div>
                </div>}
                {selectedTrackerRow && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4">
                  <div><h3 className="font-bold">{selectedTrackerRow.name}</h3><p className="text-sm text-slate-600">{selectedTrackerRow.description || "No description"} · {selectedTrackerRow.start_date} – {selectedTrackerRow.end_date}</p></div>
                  <p className="text-sm text-slate-600">{completedCount} completed · {outstandingCount} outstanding · {overdueCount} overdue</p>
                </div>}
                {creatingAction && selectedTrackerRow && canManageTracker(selectedTrackerRow) && (
                  <form onSubmit={(event) => void submitAction(event)} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
                    <h3 className="text-lg font-bold sm:col-span-2 lg:col-span-3">{editingActionId ? "Edit action" : "Create action"}</h3>
                    <label className="text-sm font-semibold">Workstream<input maxLength={200} className={fieldClass} value={actionForm.workstream} onChange={(event) => setActionForm({ ...actionForm, workstream: event.target.value })} /></label>
                    <label className="text-sm font-semibold">Original timing<input maxLength={500} className={fieldClass} value={actionForm.originalTiming} onChange={(event) => setActionForm({ ...actionForm, originalTiming: event.target.value })} /></label>
                    <label className="text-sm font-semibold sm:col-span-2">Action title<input required maxLength={500} className={fieldClass} value={actionForm.title} onChange={(event) => setActionForm({ ...actionForm, title: event.target.value })} /></label>
                    <label className="text-sm font-semibold">Target date<input type="date" className={fieldClass} value={actionForm.targetDate} onChange={(event) => setActionForm({ ...actionForm, targetDate: event.target.value })} /></label>
                    <label className="text-sm font-semibold">Target time<input type="time" step={1} className={fieldClass} value={actionForm.targetTime} onChange={(event) => setActionForm({ ...actionForm, targetTime: event.target.value })} /></label>
                    <label className="text-sm font-semibold">Priority<select className={fieldClass} value={actionForm.priority} onChange={(event) => setActionForm({ ...actionForm, priority: event.target.value })}>{priorities.map((item) => <option key={item}>{item}</option>)}</select></label>
                    <label className="text-sm font-semibold">Status<select className={fieldClass} value={actionForm.status} onChange={(event) => setActionForm({ ...actionForm, status: event.target.value })}>{statuses.map((item) => <option key={item}>{item}</option>)}</select></label>
                    <label className="text-sm font-semibold">Progress %<input type="number" min={0} max={100} step={1} className={fieldClass} value={actionForm.progressPercent} onChange={(event) => setActionForm({ ...actionForm, progressPercent: Number(event.target.value) })} /></label>
                    <label className="text-sm font-semibold">Next action<input maxLength={2000} className={fieldClass} value={actionForm.nextAction} onChange={(event) => setActionForm({ ...actionForm, nextAction: event.target.value })} /></label>
                    {isManager && <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={actionForm.reviewRequired} onChange={(event) => setActionForm({ ...actionForm, reviewRequired: event.target.checked })} />Review required</label>}
                    {!editingActionId && isManager && <fieldset className="sm:col-span-2 lg:col-span-3"><legend className="text-sm font-semibold">Responsible people</legend><div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{data.members.map((member) => <label key={member.userId} className="flex items-center gap-2 rounded-lg border p-2 text-sm"><input type="checkbox" checked={actionForm.assignedUserIds.includes(member.userId)} onChange={(event) => setActionForm((current) => ({ ...current, assignedUserIds: event.target.checked ? [...current.assignedUserIds.filter((id) => id !== member.userId), member.userId] : current.assignedUserIds.filter((id) => id !== member.userId) }))} />{member.name}</label>)}</div></fieldset>}
                    {!isManager && !editingActionId && <p className="text-sm text-slate-600 sm:col-span-2 lg:col-span-3">This action will be assigned to you. A Workspace Manager manages team assignments.</p>}
                    <fieldset className="sm:col-span-2 lg:col-span-3 rounded-lg border p-3">
                      <legend className="px-1 text-sm font-semibold">Select Task</legend>
                      <input aria-label="Search tasks" placeholder="Search title, person or status" className={fieldClass} value={taskSearch} onChange={(event) => setTaskSearch(event.target.value)} />
                      <select className={fieldClass} value={actionForm.linkedTaskId} onChange={(event) => setActionForm({ ...actionForm, linkedTaskId: event.target.value })}>
                        <option value="">No linked task</option>
                        {actionForm.linkedTaskId && !tasks.some(({ id }) => id === actionForm.linkedTaskId) && <option value={actionForm.linkedTaskId}>Unavailable or removed</option>}
                        {tasks.filter((task) => `${task.title} ${task.status} ${data.members.find(({ userId }) => userId === task.assigned_to)?.name ?? ""}`.toLowerCase().includes(taskSearch.toLowerCase())).map((task) => <option key={task.id} value={task.id}>{task.title} · {data.members.find(({ userId }) => userId === task.assigned_to)?.name ?? "Unassigned"} · Due {task.due_date ?? "—"} · {task.status}</option>)}
                      </select>
                      <div className="mt-2 flex gap-2">{actionForm.linkedTaskId && tasks.some(({ id }) => id === actionForm.linkedTaskId) && <a className="rounded border px-3 py-2 text-sm" href={`/client/work/tasks/${actionForm.linkedTaskId}`}>View Task</a>}<button type="button" onClick={() => setActionForm({ ...actionForm, linkedTaskId: "" })} className="rounded border px-3 py-2 text-sm">Clear Selection</button></div>
                    </fieldset>
                    <fieldset className="sm:col-span-2 lg:col-span-3 rounded-lg border p-3">
                      <legend className="px-1 text-sm font-semibold">Select Folder</legend>
                      <input aria-label="Search folders" placeholder="Search folder names" className={fieldClass} value={folderSearch} onChange={(event) => setFolderSearch(event.target.value)} />
                      <select className={fieldClass} value={actionForm.documentFolderId} onChange={(event) => setActionForm({ ...actionForm, documentFolderId: event.target.value })}><option value="">No linked folder</option>{actionForm.documentFolderId && !folders.some(({ id }) => id === actionForm.documentFolderId) && <option value={actionForm.documentFolderId}>Unavailable or removed</option>}{folders.filter((folder) => folderPath(folder.id).toLowerCase().includes(folderSearch.toLowerCase())).map((folder) => <option key={folder.id} value={folder.id}>{folderPath(folder.id)}</option>)}</select>
                      <div className="mt-2 flex gap-2">{actionForm.documentFolderId && folders.some(({ id }) => id === actionForm.documentFolderId) && <a className="rounded border px-3 py-2 text-sm" href={`/client/documents?folder=${encodeURIComponent(actionForm.documentFolderId)}`}>Open selected folder</a>}<button type="button" onClick={() => setActionForm({ ...actionForm, documentFolderId: "" })} className="rounded border px-3 py-2 text-sm">Clear Selection</button></div>
                    </fieldset>
                    <fieldset className="sm:col-span-2 lg:col-span-3 rounded-lg border p-3">
                      <legend className="px-1 text-sm font-semibold">Select Documents</legend>
                      <input aria-label="Search documents" placeholder="Search document names, folders or file types" className={fieldClass} value={documentSearch} onChange={(event) => setDocumentSearch(event.target.value)} />
                      <div className="mt-2 max-h-56 overflow-y-auto rounded-lg border">
                        {documents.filter((document) => `${document.display_name} ${folderPath(document.folder_id)} ${document.content_type ?? ""} ${document.category}`.toLowerCase().includes(documentSearch.toLowerCase())).map((document) => <label key={document.id} className="flex items-start gap-2 border-b p-2 text-sm last:border-0"><input type="checkbox" className="mt-1" checked={actionForm.linkedDocumentIds.includes(document.id)} onChange={(event) => setActionForm((current) => ({ ...current, linkedDocumentIds: event.target.checked ? [...new Set([...current.linkedDocumentIds, document.id])] : current.linkedDocumentIds.filter((id) => id !== document.id) }))} /><span><strong>{document.display_name}</strong><span className="block text-xs text-slate-600">{folderPath(document.folder_id)} · {document.content_type ?? document.category} · {new Date(document.updated_at).toLocaleDateString()}</span></span></label>)}
                        {!documents.length && !pickerLoading && <p className="p-3 text-sm text-slate-600">No available documents.</p>}
                      </div>
                      <ul className="mt-2 flex flex-wrap gap-2">{selectedDocuments.map((document) => <li key={document.id} className="flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-sm"><a className="underline" href={document.version_id ? `/api/client/documents/download?workspace=${encodeURIComponent(workspaceId)}&version=${encodeURIComponent(document.version_id)}` : undefined}>{document.display_name}</a><button type="button" aria-label={`Remove ${document.display_name}`} onClick={() => setActionForm((current) => ({ ...current, linkedDocumentIds: current.linkedDocumentIds.filter((id) => id !== document.id) }))}>×</button></li>)}{unavailableSelectedDocumentIds.map((id) => <li key={id} className="flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 text-sm text-amber-900">Unavailable or removed<button type="button" aria-label="Remove unavailable document" onClick={() => setActionForm((current) => ({ ...current, linkedDocumentIds: current.linkedDocumentIds.filter((linkedId) => linkedId !== id) }))}>×</button></li>)}</ul>
                      {pickerLoading && workspaceId && <p className="mt-2 text-sm text-slate-600">Loading authorised Workspace links…</p>}
                      {pickerError && <p role="alert" className="mt-2 text-sm text-red-700">{pickerError}</p>}
                      <p className="mt-2 text-xs text-slate-500">Private files are accessed through the authenticated Workspace download endpoint.</p>
                    </fieldset>
                    <label className="text-sm font-semibold sm:col-span-2 lg:col-span-3">Dependencies / notes<textarea maxLength={4000} className={fieldClass} value={actionForm.dependenciesNotes} onChange={(event) => setActionForm({ ...actionForm, dependenciesNotes: event.target.value })} /></label>
                    <div className="flex gap-2 sm:col-span-2 lg:col-span-3"><button disabled={saving} className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Save Action</button><button type="button" onClick={() => { setCreatingAction(false); setEditingActionId(""); }} className="min-h-10 rounded-lg border px-4">Cancel</button></div>
                  </form>
                )}
                {!selectedTrackerRow && <p className="rounded-xl border border-dashed p-6 text-slate-600">Select a tracker to view its actions.</p>}
                {selectedTrackerRow && workstreamGroups.map((group, groupIndex) => (
                  <details key={group.workstream} open className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                    <summary className="cursor-pointer bg-slate-50 px-4 py-3 font-semibold">{group.workstream} <span className="text-sm font-normal text-slate-600">· {group.actions.length} actions</span></summary>
                    <div className="overflow-x-auto">
                      <table className="min-w-[1150px] w-full text-left text-sm">
                        <thead className="bg-white text-xs uppercase text-slate-600"><tr>
                          <th className="px-3 py-3"><input type="checkbox" aria-label={`Select all ${group.workstream} actions`} checked={group.actions.length > 0 && group.actions.every(({ id }) => selectedActionIds.includes(id))} onChange={(event) => setSelectedActionIds((current) => event.target.checked ? [...new Set([...current, ...group.actions.map(({ id }) => id)])] : current.filter((id) => !group.actions.some((action) => action.id === id)))} /></th>
                          <th className="px-3 py-3">Action Number</th><th className="px-3 py-3">Workstream</th><th className="px-3 py-3">Action Title</th><th className="px-3 py-3">Responsible Person</th><th className="px-3 py-3">Priority</th><th className="px-3 py-3">Target Date</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Progress</th><th className="px-3 py-3">Review</th><th className="px-3 py-3">Next Action</th><th className="px-3 py-3">Actions</th>
                          {visibleColumns.map((column) => <th key={column} className="px-3 py-3">{column}</th>)}
                        </tr></thead>
                        <tbody className="divide-y divide-slate-100">
                          {group.actions.map((action, actionIndex) => {
                            const assignees = action.assignments.map((assignment) => data.members.find(({ userId }) => userId === assignment.assigned_user_id)?.name).filter((name): name is string => Boolean(name));
                            const displayNumber = action.action_number ?? `${groupIndex + 1}.${actionIndex + 1}`;
                            const completedLate = action.status === "Completed" && Boolean(action.target_date && action.actual_completion && action.actual_completion > action.target_date);
                            const tone = completedLate ? "bg-red-100 text-red-900" : action.status === "Completed" ? "bg-emerald-100 text-emerald-900" : action.target_date && action.target_date < localDate() ? "bg-red-100 text-red-900" : ["In Progress", "Under Review", "Awaiting Confirmation"].includes(action.status) ? "bg-blue-100 text-blue-900" : action.target_date && action.target_date <= localDate(new Date(Date.now() + 3 * 86400000)) ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-800";
                            const selectedTask = tasks.find(({ id }) => id === action.linked_task_id);
                            const selectedFolder = folders.find(({ id }) => id === action.document_folder_id);
                            return <tr key={action.id} className="align-top">
                              <td className="px-3 py-3"><input type="checkbox" aria-label={`Select ${action.title}`} checked={selectedActionIds.includes(action.id)} onChange={(event) => setSelectedActionIds((current) => event.target.checked ? [...current, action.id] : current.filter((id) => id !== action.id))} /></td>
                              <td className="px-3 py-3 font-mono">{displayNumber}</td><td className="px-3 py-3">{group.workstream}</td><td className="max-w-80 px-3 py-3 font-medium">{action.title}</td><td className="px-3 py-3">{assignees.join(", ") || "Unassigned"}</td><td className="px-3 py-3">{action.priority}</td><td className="px-3 py-3">{action.target_date ?? "—"}{action.target_time ? ` · ${action.target_time}` : ""}</td>
                              <td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${tone}`}>{action.status}</span>{!isManager && <select aria-label={`Update status for ${action.title}`} disabled={saving} className={`${fieldClass} min-w-40`} value={action.status} onChange={(event) => void updateStatus(action, event.target.value)}>{statuses.map((status) => <option key={status}>{status}</option>)}</select>}</td>
                              <td className="px-3 py-3"><progress max={100} value={action.progress_percent} aria-label={`${action.progress_percent}% complete`} /> {action.progress_percent}%</td><td className="px-3 py-3">{action.review_required ? "Required" : "Not required"}</td><td className="max-w-48 px-3 py-3">{action.next_action || "—"}</td>
                              <td className="px-3 py-3"><div className="flex flex-col gap-1">{canManageTracker(selectedTrackerRow) && (isManager || action.created_by === currentUserId) && <button type="button" onClick={() => { editAction(action); setCreatingAction(true); }} className="rounded border px-2 py-1">Edit</button>}<select aria-label={`Update status for ${action.title}`} disabled={saving || isManager} className={`${fieldClass} min-w-40`} value={action.status} onChange={(event) => void updateStatus(action, event.target.value)}><option value={action.status}>{isManager ? "Manage in Edit" : "Update status"}</option>{!isManager && statuses.filter((status) => status !== action.status).map((status) => <option key={status}>{status}</option>)}</select></div></td>
                              {visibleColumns.map((column) => <td key={column} className="max-w-56 px-3 py-3">
                                {column === "Start Date" ? action.date_assigned ?? "—" : column === "Target Time" ? action.target_time ?? "—" : column === "Completion Date" ? action.actual_completion ?? "—" : column === "Dependencies" ? action.dependencies_notes ?? "—" : column === "Linked Task" ? selectedTask ? <a className="underline" href={`/client/work/tasks/${selectedTask.id}`}>{selectedTask.title}</a> : action.linked_task_id ? "Unavailable or removed" : "—" : column === "Linked Folder" ? selectedFolder ? <a className="underline" href={`/client/documents?folder=${encodeURIComponent(selectedFolder.id)}`}>{folderPath(selectedFolder.id)}</a> : action.document_folder_id ? "Unavailable or removed" : "—" : column === "Linked Documents" ? action.linked_documents?.length ? <ul>{action.linked_documents.map((document) => <li key={document.id}><a className="underline" href={`/api/client/documents/download?workspace=${encodeURIComponent(workspaceId)}&version=${encodeURIComponent(document.version_id)}`}>{document.display_name}</a></li>)}</ul> : action.document_link ? "Unavailable or removed" : "—" : column === "Last Updated" ? new Date(action.last_updated).toLocaleString() : "—"}
                              </td>)}
                            </tr>;
                          })}
                          {!group.actions.length && <tr><td colSpan={12 + visibleColumns.length} className="p-5 text-center text-slate-600">No actions in this Workstream.</td></tr>}
                        </tbody>
                      </table>
                    </div>
                    <details className="border-t p-3"><summary className="cursor-pointer text-sm font-semibold">Assignments and activity history</summary>
                      {group.actions.map((action) => <div key={action.id} className="border-b py-3 last:border-0"><h4 className="font-semibold">{action.action_number ?? action.title}</h4>
                        {isManager && <><div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{data.members.map((member) => { const assigned = assignmentDrafts[action.id] ?? action.assignments.map(({ assigned_user_id }) => assigned_user_id); return <label key={member.userId} className="flex items-center gap-2 rounded border p-2 text-sm"><input type="checkbox" checked={assigned.includes(member.userId)} onChange={(event) => setAssignmentDrafts((current) => ({ ...current, [action.id]: event.target.checked ? [...assigned, member.userId] : assigned.filter((id) => id !== member.userId) }))} />{member.name}</label>; })}</div>
                        <button type="button" disabled={saving} onClick={() => void updateAssignments(action)} className="mt-2 rounded border px-3 py-2 text-sm">Save assignments</button></>}
                        <ol className="mt-2 space-y-1 text-sm text-slate-600">{data.activity.filter(({ action_id }) => action_id === action.id).map((event) => <li key={event.id}>{event.actor_name} · {event.summary} · {new Date(event.created_at).toLocaleString()}</li>)}{!data.activity.some(({ action_id }) => action_id === action.id) && <li>No activity recorded.</li>}</ol>
                      </div>)}
                    </details>
                  </details>
                ))}
                {selectedTrackerRow && !workstreamGroups.length && <p className="rounded-xl border border-dashed p-8 text-center text-slate-600">No actions match the selected tracker and filters.</p>}
                {selectedTrackerRow && <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-3">
                  <span className="mr-2 text-sm font-semibold">{selectedActionIds.length} selected</span>
                  <button type="button" onClick={() => void downloadTracker(selectedTrackerRow.id, "xlsx", "selected")} className="rounded border px-3 py-2 text-sm">Download Selected</button>
                  <button type="button" onClick={() => void downloadTracker(selectedTrackerRow.id, "xlsx", "filtered")} className="rounded border px-3 py-2 text-sm">Download Filtered</button>
                </div>}
              </section>
            )}

            {activeTab === "Templates" && canCreateTracker && (
              <section className="space-y-4">
                <div><h3 className="text-lg font-bold">Tracker Templates</h3><p className="text-sm text-slate-600">Preview the action register before creating a Workspace tracker.</p></div>
                <article className="rounded-xl border border-slate-200 bg-white p-4">
                  <h4 className="font-bold">Deadline Monitor Enhanced Work Tracker</h4>
                  <p className="mt-1 text-sm text-slate-600">A structured template for project tracking, workstream responsibilities and review. Contains {templateWorkstreamCount} workstreams and {enhancedWorkTrackerTemplate.length} predefined actions.</p>
                  <button type="button" onClick={() => { setTemplateDuplicate(false); setTemplateRequestKey(crypto.randomUUID()); setTemplateEndDate((current) => current === templateStartDate ? localDate(new Date(Date.now() + 364 * 86400000)) : current); setTemplatePreview(true); }} className="mt-3 min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white">Create Tracker from Template</button>
                </article>
                {templatePreview && <section className="space-y-3 rounded-xl border border-teal-200 bg-teal-50 p-4">
                  <h4 className="font-bold">Template Preview</h4>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <p><strong>Template:</strong> Enhanced Work Tracker</p><p><strong>Workstreams:</strong> {templateWorkstreamCount}</p><p><strong>Actions:</strong> {enhancedWorkTrackerTemplate.length}</p><p><strong>Workspace:</strong> {workspaceName}</p>
                    <label className="text-sm font-semibold">Proposed Tracker Name<input className={fieldClass} value={templateName} maxLength={120} onChange={(event) => setTemplateName(event.target.value)} /></label>
                    {isManager
                      ? <label className="text-sm font-semibold">Owner<select className={fieldClass} value={templateOwnerId || data.members[0]?.userId || ""} onChange={(event) => setTemplateOwnerId(event.target.value)}>{data.members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>
                      : <p className="text-sm text-slate-600">Owner: You. The template tracker will be created for your account.</p>}
                    <label className="text-sm font-semibold">Start Date<input type="date" className={fieldClass} value={templateStartDate} onChange={(event) => setTemplateStartDate(event.target.value)} /></label>
                    <label className="text-sm font-semibold">Target Date<input type="date" className={fieldClass} value={templateEndDate} onChange={(event) => setTemplateEndDate(event.target.value)} /></label>
                  </div>
                  <details><summary className="cursor-pointer font-semibold">Preview action titles</summary><ol className="mt-2 list-decimal space-y-1 pl-6 text-sm">{enhancedWorkTrackerTemplate.map((action) => <li key={action.actionNumber}>{action.workstream} — {action.title}</li>)}</ol></details>
                  {templateDuplicate && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3"><p className="font-semibold">A tracker using this template already exists in this Workspace.</p><div className="mt-2 flex flex-wrap gap-2">{duplicateTrackerId && <button type="button" onClick={openExistingTemplateTracker} className="rounded border px-3 py-2">Open Existing Tracker</button>}<button type="button" disabled={saving} onClick={() => { const key = crypto.randomUUID(); setTemplateRequestKey(key); void createTemplateTracker(true, key); }} className="rounded border px-3 py-2">Create Another Copy</button><button type="button" onClick={() => { setTemplateDuplicate(false); setTemplatePreview(false); }} className="rounded border px-3 py-2">Cancel</button></div></div>}
                  {!templateDuplicate && <div className="flex gap-2"><button type="button" disabled={saving} onClick={() => void createTemplateTracker()} className="min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white disabled:opacity-50">Create Tracker</button><button type="button" onClick={() => { setTemplatePreview(false); setTemplateRequestKey(""); }} className="min-h-10 rounded-lg border px-4">Cancel</button></div>}
                </section>}
                {creationReceipt && <section role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <h4 className="font-bold">Tracker created successfully.</h4><p className="mt-2 text-sm">{creationReceipt.name} · {creationReceipt.workstreamCount} Workstreams · {creationReceipt.actionCount} Actions · {workspaceName} · {new Date(creationReceipt.createdAt).toLocaleString()}</p>
                  <div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => { setSelectedTracker(creationReceipt.id); setActiveTab("Actions"); }} className="rounded border px-3 py-2">Open Tracker</button><button type="button" onClick={() => { setSelectedTracker(creationReceipt.id); setActiveTab("Actions"); }} className="rounded border px-3 py-2">Assign Members</button><button type="button" onClick={() => void downloadTracker(creationReceipt.id, "xlsx")} className="rounded border px-3 py-2">Download Tracker</button></div>
                </section>}
              </section>
            )}
            {activeTab === "Templates" && !canCreateTracker && <p className="rounded-xl border border-dashed p-6 text-slate-600">An authorised Workspace membership is required to create trackers from templates.</p>}

            {activeTab === "Reports & Downloads" && (
              <section className="space-y-4">
                <div><h3 className="text-lg font-bold">Reports & Downloads</h3><p className="text-sm text-slate-600">Download authorised tracker data with readable linked records and Deadline Monitor report branding.</p></div>
                <label className="block max-w-lg text-sm font-semibold">Tracker<select className={fieldClass} value={selectedTracker} onChange={(event) => setSelectedTracker(event.target.value)}><option value="">Select a tracker</option>{data.trackers.map((tracker) => <option key={tracker.id} value={tracker.id}>{tracker.name}</option>)}</select></label>
                {selectedTrackerRow && <div className="rounded-xl border bg-white p-4">
                  <h4 className="font-semibold">{selectedTrackerRow.name}</h4><p className="text-sm text-slate-600">{trackerCounts(selectedTrackerRow.id).total} actions · {selectedTrackerRow.start_date} to {selectedTrackerRow.end_date}</p>
                  <button type="button" disabled={saving} onClick={() => void downloadTracker(selectedTrackerRow.id, "xlsx", "full")} className="mt-3 min-h-10 rounded-lg bg-teal-700 px-4 font-semibold text-white">Download Full Tracker</button>
                  <div className="mt-3 flex flex-wrap gap-2">{(["xlsx", "pdf", "docx"] as const).map((format) => <button key={format} type="button" disabled={saving} onClick={() => void downloadTracker(selectedTrackerRow.id, format, "full")} className="rounded border px-3 py-2 text-sm">{format === "xlsx" ? "Excel" : format === "pdf" ? "PDF" : "Word"} · Full</button>)}</div>
                  <div className="mt-3 flex flex-wrap gap-2">{(["xlsx", "pdf", "docx"] as const).map((format) => <button key={format} type="button" disabled={saving} onClick={() => void downloadTracker(selectedTrackerRow.id, format, "filtered")} className="rounded border px-3 py-2 text-sm">{format === "xlsx" ? "Excel" : format === "pdf" ? "PDF" : "Word"} · Filtered</button>)}</div>
                  {selectedActionIds.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{(["xlsx", "pdf", "docx"] as const).map((format) => <button key={format} type="button" disabled={saving} onClick={() => void downloadTracker(selectedTrackerRow.id, format, "selected")} className="rounded border px-3 py-2 text-sm">{format === "xlsx" ? "Excel" : format === "pdf" ? "PDF" : "Word"} · {selectedActionIds.length} selected</button>)}</div>}
                </div>}
                {!selectedTrackerRow && <p className="rounded-xl border border-dashed p-6 text-slate-600">Select a tracker to prepare an export.</p>}
              </section>
            )}
          </>
        )}
      </main>
    </ClientWorkspaceShell>
  );
}
