import type { ClientReportDateRange, ClientReportRow } from "@/lib/clientReports";

export const workTrackerFeatureEnabled =
  process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED === "true";

export const workTrackerStatuses = [
  "Not Started",
  "In Progress",
  "Waiting",
  "On Hold",
  "Under Review",
  "Awaiting Confirmation",
  "Completed",
  "Skipped",
  "Blocked",
  "Overdue",
  "Carry Forward",
] as const;

export const workTrackerPriorities = ["High", "Medium", "Low", "None"] as const;

function workTrackerToday() {
  const parts = new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: "year" | "month" | "day") =>
    parts.find((value) => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export type WorkTrackerStatus = (typeof workTrackerStatuses)[number];
export type WorkTrackerPriority = (typeof workTrackerPriorities)[number];

export type WorkTrackerMember = {
  userId: string;
  name: string;
  role: "client_administrator" | "client_user";
};

export type WorkTrackerAssignment = {
  id: string;
  assigned_user_id: string;
  role_on_action: "Lead" | "Contributor" | "Reviewer";
  assignment_status: string;
  assigned_date: string | null;
  completed_date: string | null;
  notes: string | null;
};

export type WorkTrackerAction = {
  id: string;
  organisation_id: string;
  tracker_id: string;
  created_by?: string;
  action_number: string | null;
  workstream: string | null;
  title: string;
  original_timing: string | null;
  target_date: string | null;
  target_time: string | null;
  priority: WorkTrackerPriority;
  status: WorkTrackerStatus;
  progress_percent: number;
  date_assigned: string | null;
  actual_completion: string | null;
  linked_task_id: string | null;
  linked_task_title?: string | null;
  document_folder_id: string | null;
  document_folder_name?: string | null;
  document_link: string | null;
  linked_documents?: Array<{
    id: string;
    version_id: string;
    display_name: string;
    folder_name: string | null;
    content_type: string | null;
    updated_at: string;
  }>;
  last_updated: string;
  dependencies_notes: string | null;
  next_action: string | null;
  review_required: boolean;
  assignments: WorkTrackerAssignment[];
  tracker_name: string;
};

export type WorkTrackerActivity = {
  id: string;
  action_id: string;
  actor_id: string;
  actor_name: string;
  event_type: string;
  summary: string;
  created_at: string;
};

export type WorkTrackerTrackerEvent = {
  id: string;
  tracker_id: string;
  actor_id: string;
  event_type: string;
  summary: string;
  details: Record<string, unknown>;
  created_at: string;
};

export type WorkTrackerData = {
  workspaceId: string;
  role: WorkTrackerMember["role"];
  trackers: Array<{
    id: string;
    name: string;
    description: string | null;
    period_type: string;
    start_date: string;
    end_date: string;
    owner_id: string | null;
    status: "Draft" | "Active" | "Completed" | "Archived";
    created_at?: string;
    template_key?: string | null;
  }>;
  actions: WorkTrackerAction[];
  members: WorkTrackerMember[];
  activity: WorkTrackerActivity[];
  trackerEvents: WorkTrackerTrackerEvent[];
};

export type WorkTrackerTemplateAction = {
  actionNumber: string;
  workstream: string;
  title: string;
  originalAssignees: string;
  originalTiming: string;
  priority: WorkTrackerPriority;
  status: WorkTrackerStatus;
  progressPercent: number;
  notes: string;
  originalStatus?: string;
};

export const enhancedWorkTrackerTemplate: WorkTrackerTemplateAction[] = [
  { actionNumber: "1", workstream: "Overall Project Tracking", title: "Prepare a simple weekly project-status tracker showing client/project, engagement type, responsible staff, due date and current status.", originalAssignees: "Thabang", originalTiming: "By end of the following day", priority: "High", status: "Completed", progressPercent: 100, notes: "Review weekly." },
  { actionNumber: "2", workstream: "SMEs", title: "Complete SME VAT, recurring accounting/compliance work and follow up outstanding information and bank statements.", originalAssignees: "Hloks, Keletso and Tshego", originalTiming: "According to monthly deadlines", priority: "High", status: "In Progress", progressPercent: 0, notes: "Clients discussed: Bomela, Tank Occu Health, Molebatsi Physio, PFMIgnite, TNM Cargo and TDB&C." },
  { actionNumber: "3", workstream: "Draftworx / AFS", title: "Improve and complete Draftworx files, including accounting policies, related parties, going concern and other AFS areas.", originalAssignees: "Hloks, Keletso and Tshego", originalTiming: "Ongoing", priority: "High", status: "In Progress", progressPercent: 0, notes: "Bring files to a consistent and complete standard." },
  { actionNumber: "4", workstream: "Draftworx / CIEG", title: "Check and update CIEG supplementary schedules and ensure correct AFS presentation.", originalAssignees: "Hloks, Keletso and Tshego", originalTiming: "During Draftworx updates", priority: "Medium", status: "Not Started", progressPercent: 0, notes: "Include the final schedule/page in the financial statements." },
  { actionNumber: "5", workstream: "Northern Cape", title: "Update the supporting-documentation tracker from June through 30 September.", originalAssignees: "Hloks, Keletso and Tshego", originalTiming: "Urgent", priority: "High", status: "Not Started", progressPercent: 0, notes: "Use available reconciliations and supporting schedules." },
  { actionNumber: "6", workstream: "Northern Cape", title: "Compare the GL, AFS and supporting documents to identify misallocations and confirm whether previous findings were corrected.", originalAssignees: "Hloks, Keletso and Tshego", originalTiming: "During September review", priority: "High", status: "Not Started", progressPercent: 0, notes: "Depends on complete supporting documentation." },
  { actionNumber: "7", workstream: "Northern Cape", title: "Prepare the September Draftworx file as interim financial statements with notes.", originalAssignees: "Hloks, Keletso and Tshego", originalTiming: "During September update", priority: "High", status: "Not Started", progressPercent: 0, notes: "Coordinate with tracker update." },
  { actionNumber: "8", workstream: "Northern Cape / GRAP", title: "Update GRAP 1 accounting policies and GRAP 104 where applicable.", originalAssignees: "Hloks, Keletso and Tshego", originalTiming: "Subject to Chanty discussion", priority: "High", status: "Waiting", progressPercent: 0, notes: "Wait before finalising remaining disclosure requirements and journals.", originalStatus: "Waiting" },
  { actionNumber: "9", workstream: "Northern Cape", title: "Coordinate the RFI and contact the CFO for outstanding September information.", originalAssignees: "Boitumelo", originalTiming: "Urgent", priority: "High", status: "Not Started", progressPercent: 0, notes: "Outstanding information affects tracker and Draftworx work." },
  { actionNumber: "10", workstream: "Northern Cape AUP", title: "Complete the 15 remaining AUP batches.", originalAssignees: "Neria", originalTiming: "Same day", priority: "High", status: "In Progress", progressPercent: 0, notes: "First priority for Neria." },
  { actionNumber: "11", workstream: "Flavius Mareka", title: "Continue Draftworx work using June interim information and update the supporting-documentation tracker.", originalAssignees: "Hloks, Keletso and Tshego", originalTiming: "Ongoing", priority: "High", status: "In Progress", progressPercent: 0, notes: "Includes AFS and supporting-documentation work." },
  { actionNumber: "12", workstream: "Flavius Mareka", title: "Coordinate RFIs, client information and audit findings.", originalAssignees: "Neria", originalTiming: "Ongoing", priority: "Medium", status: "Not Started", progressPercent: 0, notes: "Central coordination responsibility." },
  { actionNumber: "13", workstream: "Flavius Mareka", title: "Review the audit action plan for AFS-related findings and retain evidence for resolved items.", originalAssignees: "Neria with support", originalTiming: "After Northern Cape AUP work", priority: "High", status: "Not Started", progressPercent: 0, notes: "Second priority for Neria." },
  { actionNumber: "14", workstream: "Flavius Mareka", title: "Prepare the Flavius Seta register.", originalAssignees: "Neria", originalTiming: "Third priority", priority: "Medium", status: "Not Started", progressPercent: 0, notes: "Complete after audit action plan." },
  { actionNumber: "15", workstream: "Westcol", title: "Coordinate RFIs, supporting documentation and communication of audit findings.", originalAssignees: "Adeline", originalTiming: "Immediate and ongoing", priority: "High", status: "In Progress", progressPercent: 0, notes: "Central Westcol coordination responsibility." },
  { actionNumber: "16", workstream: "Westcol", title: "Finalise the combined construction-project working paper covering commitments, WIP and retention monies.", originalAssignees: "Adeline", originalTiming: "Urgent", priority: "High", status: "In Progress", progressPercent: 0, notes: "Provide meaningful progress to the CFO." },
  { actionNumber: "17", workstream: "Westcol", title: "Obtain contracts and missing project/procurement information through Mpohe and procurement.", originalAssignees: "Adeline", originalTiming: "Urgent", priority: "High", status: "Not Started", progressPercent: 0, notes: "Invoices and payment batches may also be required." },
  { actionNumber: "18", workstream: "Westcol", title: "Review the construction-project template and confirm all required fields are included.", originalAssignees: "Thabang and Boitumelo", originalTiming: "Immediate", priority: "High", status: "Not Started", progressPercent: 0, notes: "Review contractor, project, funding, values, variations, retention, PPE transfers and impairment fields." },
  { actionNumber: "19", workstream: "Westcol / GRAP", title: "Research GRAP requirements and disclosures for delayed construction projects.", originalAssignees: "Adeline", originalTiming: "Before finalising working paper", priority: "Medium", status: "Not Started", progressPercent: 0, notes: "Required before completing the project working paper." },
  { actionNumber: "20", workstream: "Motheo / CIEG AUP", title: "Send a client letter confirming the engagement is in progress and request outstanding information.", originalAssignees: "Thabang to coordinate", originalTiming: "Immediate", priority: "High", status: "Not Started", progressPercent: 0, notes: "The assignment was already overdue from November." },
  { actionNumber: "21", workstream: "Motheo / CIEG AUP", title: "Use the available TB and GL to select samples and request supporting documents.", originalAssignees: "Allocated project team", originalTiming: "After client communication", priority: "High", status: "Not Started", progressPercent: 0, notes: "Supporting documents remain outstanding." },
  { actionNumber: "22", workstream: "College Allocations", title: "Prepare Seta registers for applicable colleges, including Northern Cape.", originalAssignees: "Boitumelo", originalTiming: "As information becomes available", priority: "Medium", status: "Not Started", progressPercent: 0, notes: "Subject to receipt of information." },
  { actionNumber: "23", workstream: "College Allocations", title: "Review PPE and intangible assets, NSFAS, student fees and student receivables across colleges.", originalAssignees: "Thabang", originalTiming: "Ongoing", priority: "Medium", status: "Not Started", progressPercent: 0, notes: "Apply across the relevant college files." },
];

export class WorkTrackerApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "WorkTrackerApiError";
  }
}

export function createWorkTrackerApi(fetcher: typeof fetch = fetch) {
  async function request(
    path: string,
    workspaceId: string,
    init: RequestInit = {},
  ): Promise<Record<string, unknown>> {
    if (!workspaceId) {
      throw new WorkTrackerApiError("Select an authorised Workspace first.");
    }
    let response: Response;
    try {
      response = await fetcher(
        `${path}?workspace=${encodeURIComponent(workspaceId)}`,
        {
          ...init,
          cache: "no-store",
          credentials: "same-origin",
          headers: {
            ...(init.body ? { "Content-Type": "application/json" } : {}),
            ...init.headers,
          },
        },
      );
    } catch {
      throw new WorkTrackerApiError("Work Tracker could not reach the server.");
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new WorkTrackerApiError("Work Tracker received an invalid response.", response.status);
    }
    if (!response.ok) {
      const message = typeof payload === "object" && payload !== null &&
        "error" in payload && typeof payload.error === "string"
        ? payload.error
        : "Work Tracker is unavailable.";
      const code = typeof payload === "object" && payload !== null &&
        "code" in payload && typeof payload.code === "string"
        ? payload.code
        : undefined;
      throw new WorkTrackerApiError(message, response.status, code);
    }
    if (typeof payload !== "object" || payload === null ||
      !("workspaceId" in payload) || payload.workspaceId !== workspaceId) {
      throw new WorkTrackerApiError("Work Tracker returned data for another Workspace.");
    }
    return payload as Record<string, unknown>;
  }

  const post = (path: string, workspaceId: string, body: object) =>
    request(path, workspaceId, { method: "POST", body: JSON.stringify(body) });
  const patch = (path: string, workspaceId: string, body: object) =>
    request(path, workspaceId, { method: "PATCH", body: JSON.stringify(body) });

  async function load(workspaceId: string): Promise<WorkTrackerData> {
    const payload = await request("/api/client/work-tracker", workspaceId);
    const isRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === "object" && value !== null && !Array.isArray(value);
    if (
      !["client_administrator", "client_user"].includes(String(payload.role)) ||
      !Array.isArray(payload.trackers) ||
      !Array.isArray(payload.actions) ||
      !Array.isArray(payload.members) ||
      !Array.isArray(payload.activity) ||
      !Array.isArray(payload.trackerEvents) ||
      !payload.trackers.every((tracker) => isRecord(tracker) &&
        typeof tracker.id === "string" && typeof tracker.name === "string") ||
      !payload.members.every((member) => isRecord(member) &&
        typeof member.userId === "string" && typeof member.name === "string") ||
      !payload.actions.every((action) => isRecord(action) &&
        action.organisation_id === workspaceId &&
        typeof action.id === "string" && typeof action.tracker_id === "string" &&
        typeof action.title === "string" && Array.isArray(action.assignments) &&
        action.assignments.every((assignment) => isRecord(assignment) &&
          typeof assignment.assigned_user_id === "string")) ||
      !payload.activity.every((event) => isRecord(event) &&
        typeof event.id === "string" && typeof event.action_id === "string" &&
        typeof event.actor_id === "string" && typeof event.actor_name === "string" &&
        typeof event.summary === "string" && typeof event.created_at === "string") ||
      !payload.trackerEvents.every((event) => isRecord(event) &&
        typeof event.id === "string" && typeof event.tracker_id === "string" &&
        typeof event.actor_id === "string" && typeof event.event_type === "string" &&
        typeof event.summary === "string" && typeof event.created_at === "string")
    ) {
      throw new WorkTrackerApiError("Workspace Work Tracker returned invalid data.");
    }
    return payload as unknown as WorkTrackerData;
  }

  return {
    load,
    createTracker: (workspaceId: string, body: object) => post("/api/client/work-tracker", workspaceId, body),
    createAction: (workspaceId: string, body: object) => post("/api/client/work-tracker/actions", workspaceId, body),
    updateAction: (workspaceId: string, body: object) => patch("/api/client/work-tracker/actions", workspaceId, body),
    assignAction: (workspaceId: string, body: object) => patch("/api/client/work-tracker/actions", workspaceId, body),
    updateActionStatus: (workspaceId: string, body: object) => patch("/api/client/work-tracker/actions", workspaceId, body),
    updateTracker: (workspaceId: string, body: object) => patch("/api/client/work-tracker", workspaceId, body),
  };
}

export function workTrackerReportRows(
  data: WorkTrackerData,
  range?: ClientReportDateRange | null,
): ClientReportRow[] {
  const normalised = (status: WorkTrackerStatus) => ({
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
  }[status] as import("@/lib/clientWorkspaceSelectors").NormalizedClientStatus);
  const actionById = new Map<string, WorkTrackerAction>();
  for (const action of data.actions) {
    const existing = actionById.get(action.id);
    if (!existing) {
      actionById.set(action.id, action);
      continue;
    }
    const assignmentsByUser = new Map(
      [...existing.assignments, ...action.assignments]
        .map((assignment) => [assignment.assigned_user_id, assignment] as const),
    );
    actionById.set(action.id, {
      ...existing,
      assignments: [...assignmentsByUser.values()],
    });
  }
  const uniqueActions = [...actionById.values()]
    .filter((action) => !range || (range.start === "0000-01-01" && range.end === "9999-12-31") ||
      Boolean(action.target_date && action.target_date >= range.start && action.target_date <= range.end));
  return uniqueActions.map((action) => {
    const personNames = action.assignments
      .map((assignment) => data.members.find((member) => member.userId === assignment.assigned_user_id)?.name)
      .filter((name): name is string => Boolean(name));
    const status = action.status;
    const originalNotes = action.dependencies_notes ?? "";
    const originalResponsiblePeople = originalNotes.match(
      /^Original responsible person text: ([^|]*)(?:\|.*)?$/,
    )?.[1]?.trim() ?? "";
    const dependenciesNotes = originalNotes.replace(
      /^Original responsible person text: [^|]*(?:\|\s*Original status: [^|]*)?(?:\|\s*)?/,
      "",
    ).trim();
    const targetDate = action.target_date ?? "";
    return {
      id: action.id,
      organisationId: action.organisation_id,
      type: "Work Tracker action",
      status,
      normalizedStatus: normalised(status),
      dueDate: targetDate,
      category: action.workstream || "Work Tracker",
      person: personNames.join(", ") || "Unassigned",
      priority: action.priority,
      cells: {
        "Action ID": action.action_number ?? "",
        "Workstream / Client": action.workstream ?? "",
        "Decision / Action Item": action.title,
        "Responsible Person(s) (original)": originalResponsiblePeople,
        "Responsible Person(s)": personNames.join(", ") || "Unassigned",
        "Original Timing / Deadline": action.original_timing ?? "",
        "Target Date": targetDate,
        "Target Time": action.target_time ?? "",
        Priority: action.priority,
        Status: status,
        "Progress %": `${action.progress_percent}%`,
        "Due / Health": targetDate && targetDate < workTrackerToday() &&
          !["Completed", "Skipped"].includes(status) ? "Overdue" : "",
        "Date Assigned": action.date_assigned ?? "",
        "Actual Completion": action.actual_completion ?? "",
        "Linked Task ID": action.linked_task_id ?? "",
        "Document Folder / Link": action.document_link ?? action.document_folder_id ?? "",
        "Dependencies / Notes": dependenciesNotes,
        "Next Action / Blocker": action.next_action ?? "",
        "Review Required?": action.review_required ? "Yes" : "No",
      },
    };
  });
}
