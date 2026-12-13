export type ServerWorkRole =
  | "client_administrator"
  | "client_user";

export type ServerRecurringTask = {
  id: string;
  organisation_id: string;
  name: string;
  description: string;
  linked_record_id: string | null;
  owner_responsible_person_id: string | null;
  priority: "low" | "medium" | "high" | "critical";
  frequency:
    | "once"
    | "daily"
    | "weekdays"
    | "weekly"
    | "monthly"
    | "month_end"
    | "quarterly"
    | "annually"
    | "custom";
  weekdays: number[];
  day_of_month: number | null;
  recurrence_interval: number | null;
  recurrence_interval_unit: "day" | "week" | "month" | "year" | null;
  start_date: string;
  due_time: string;
  timezone: string;
  requires_completion_evidence: boolean;
  requires_consultant_review: boolean;
  client_visible: boolean;
  client_can_skip: boolean;
  status: "active" | "paused" | "cancelled" | "archived";
  version: number;
};

export type ServerTaskOccurrence = {
  id: string;
  organisation_id: string;
  recurring_task_id: string;
  scheduled_for: string;
  due_at: string;
  timezone: string;
  owner_responsible_person_id: string | null;
  status:
    | "upcoming"
    | "due_today"
    | "in_progress"
    | "completed"
    | "skipped"
    | "failed"
    | "overdue"
    | "cancelled";
  started_at: string | null;
  completed_at: string | null;
  completion_evidence?: string | null;
  skipped_reason?: string | null;
  failure_reason?: string | null;
  retry_count: number;
  version: number;
};

export type ServerChecklistTemplateItem = {
  id: string;
  organisation_id: string;
  template_id: string;
  position: number;
  title: string;
  responsible_person_id: string | null;
  target_date: string | null;
  target_time: string | null;
  client_can_skip: boolean;
  priority: "High" | "Medium" | "Low";
};

export type ServerChecklistTemplate = {
  id: string;
  organisation_id: string;
  name: string;
  description: string;
  active: boolean;
  version: number;
  items: ServerChecklistTemplateItem[];
};

export type ServerChecklistRunItem = {
  id: string;
  organisation_id: string;
  run_id: string;
  template_item_id: string | null;
  position: number;
  title: string;
  responsible_person_id: string | null;
  target_date: string | null;
  target_time: string | null;
  status:
    | "Not Started"
    | "In Progress"
    | "Scheduled"
    | "Awaiting Confirmation"
    | "Completed"
    | "Skipped"
    | "Blocked"
    | "Overdue"
    | "Carry Forward";
  client_can_skip: boolean;
  priority: "High" | "Medium" | "Low";
  progress_notes: string;
  next_action: string;
  completion_evidence: string;
  reminder_preference: string;
  completed_at: string | null;
  blocked_reason: string;
  carry_forward_reason: string;
  version: number;
};

export type ServerChecklistRun = {
  id: string;
  organisation_id: string;
  template_id: string;
  scheduled_for: string;
  template_name: string;
  assigned_to_responsible_person_id: string | null;
  status: "Active" | "Completed" | "Cancelled" | "Archived";
  version: number;
  items: ServerChecklistRunItem[];
};

export type ServerChecklistCompletion = {
  id: string;
  organisation_id: string;
  run_id: string;
  run_item_id: string;
  actor_id: string;
  previous_status: ServerChecklistRunItem["status"];
  new_status: ServerChecklistRunItem["status"];
  note: string;
  created_at: string;
};

export type ServerWorkPerson = {
  id: string;
  organisation_id: string;
  name: string;
};

export type ServerBackedMyWorkData = {
  tasks: ServerRecurringTask[];
  occurrences: ServerTaskOccurrence[];
  templates: ServerChecklistTemplate[];
  runs: ServerChecklistRun[];
  completions: ServerChecklistCompletion[];
  people: ServerWorkPerson[];
};

export type RecurringTaskInput = {
  name: string;
  description: string;
  linkedRecordId?: string | null;
  ownerId?: string | null;
  priority: ServerRecurringTask["priority"];
  recurrence: {
    frequency: ServerRecurringTask["frequency"];
    weekdays?: number[];
    dayOfMonth?: number | null;
    interval?: number | null;
    intervalUnit?: NonNullable<
      ServerRecurringTask["recurrence_interval_unit"]
    > | null;
  };
  startDate: string;
  dueTime: string;
  timezone: string;
  requiresCompletionEvidence: boolean;
  requiresConsultantReview: boolean;
  clientVisible: boolean;
  clientCanSkip: boolean;
};

export type ChecklistTemplateInput = {
  name: string;
  description: string;
  items: Array<{
    title: string;
    responsiblePersonId?: string | null;
    targetDate?: string | null;
    targetTime?: string | null;
    clientCanSkip: boolean;
    priority: ServerChecklistTemplateItem["priority"];
  }>;
};

export type ChecklistItemUpdate = {
  runItemId: string;
  expectedVersion: number;
  status: ServerChecklistRunItem["status"];
  progressNotes?: string;
  nextAction?: string;
  completionEvidence?: string;
  blockedReason?: string;
  carryForwardReason?: string;
};

export class ServerBackedMyWorkApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ServerBackedMyWorkApiError";
  }
}

export function isServerBackedMyWorkEnabled(): boolean {
  return process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED === "true";
}

export function emptyServerBackedMyWorkData(): ServerBackedMyWorkData {
  return {
    tasks: [],
    occurrences: [],
    templates: [],
    runs: [],
    completions: [],
    people: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNullableString(value: unknown): value is string | null {
  return value === null || isString(value);
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) > 0;
}

function isTask(value: unknown, workspaceId: string): value is ServerRecurringTask {
  return isRecord(value) &&
    value.organisation_id === workspaceId &&
    isString(value.id) &&
    isString(value.name) &&
    isString(value.description) &&
    isNullableString(value.linked_record_id) &&
    isNullableString(value.owner_responsible_person_id) &&
    ["low", "medium", "high", "critical"].includes(String(value.priority)) &&
    [
      "once", "daily", "weekdays", "weekly", "monthly", "month_end",
      "quarterly", "annually", "custom",
    ].includes(String(value.frequency)) &&
    Array.isArray(value.weekdays) &&
    value.weekdays.every((day) => Number.isInteger(day)) &&
    (value.day_of_month === null || Number.isInteger(value.day_of_month)) &&
    (value.recurrence_interval === null ||
      Number.isInteger(value.recurrence_interval)) &&
    (value.recurrence_interval_unit === null ||
      ["day", "week", "month", "year"].includes(
        String(value.recurrence_interval_unit),
      )) &&
    isString(value.start_date) &&
    isString(value.due_time) &&
    isString(value.timezone) &&
    typeof value.requires_completion_evidence === "boolean" &&
    typeof value.requires_consultant_review === "boolean" &&
    typeof value.client_visible === "boolean" &&
    typeof value.client_can_skip === "boolean" &&
    ["active", "paused", "cancelled", "archived"].includes(
      String(value.status),
    ) &&
    isPositiveInteger(value.version);
}

function isOccurrence(
  value: unknown,
  workspaceId: string,
): value is ServerTaskOccurrence {
  return isRecord(value) &&
    value.organisation_id === workspaceId &&
    isString(value.id) &&
    isString(value.recurring_task_id) &&
    isString(value.scheduled_for) &&
    isString(value.due_at) &&
    isString(value.timezone) &&
    isNullableString(value.owner_responsible_person_id) &&
    [
      "upcoming", "due_today", "in_progress", "completed",
      "skipped", "failed", "overdue", "cancelled",
    ].includes(String(value.status)) &&
    isNullableString(value.started_at) &&
    isNullableString(value.completed_at) &&
    (value.completion_evidence === undefined ||
      isNullableString(value.completion_evidence)) &&
    (value.skipped_reason === undefined ||
      isNullableString(value.skipped_reason)) &&
    (value.failure_reason === undefined ||
      isNullableString(value.failure_reason)) &&
    Number.isInteger(value.retry_count) &&
    Number(value.retry_count) >= 0 &&
    isPositiveInteger(value.version);
}

const checklistStatuses = [
  "Not Started", "In Progress", "Scheduled", "Awaiting Confirmation",
  "Completed", "Skipped", "Blocked", "Overdue", "Carry Forward",
] as const;

function isTemplateItem(
  value: unknown,
  workspaceId: string,
  templateId: string,
): value is ServerChecklistTemplateItem {
  return isRecord(value) &&
    value.organisation_id === workspaceId &&
    value.template_id === templateId &&
    isString(value.id) &&
    Number.isInteger(value.position) &&
    isString(value.title) &&
    isNullableString(value.responsible_person_id) &&
    isNullableString(value.target_date) &&
    isNullableString(value.target_time) &&
    typeof value.client_can_skip === "boolean" &&
    ["High", "Medium", "Low"].includes(String(value.priority));
}

function isTemplate(
  value: unknown,
  workspaceId: string,
): value is ServerChecklistTemplate {
  return isRecord(value) &&
    value.organisation_id === workspaceId &&
    isString(value.id) &&
    isString(value.name) &&
    isString(value.description) &&
    typeof value.active === "boolean" &&
    isPositiveInteger(value.version) &&
    Array.isArray(value.items) &&
    value.items.every((item) =>
      isTemplateItem(item, workspaceId, value.id as string),
    );
}

function isRunItem(
  value: unknown,
  workspaceId: string,
  runId: string,
): value is ServerChecklistRunItem {
  return isRecord(value) &&
    value.organisation_id === workspaceId &&
    value.run_id === runId &&
    isString(value.id) &&
    isNullableString(value.template_item_id) &&
    Number.isInteger(value.position) &&
    isString(value.title) &&
    isNullableString(value.responsible_person_id) &&
    isNullableString(value.target_date) &&
    isNullableString(value.target_time) &&
    checklistStatuses.includes(
      value.status as (typeof checklistStatuses)[number],
    ) &&
    typeof value.client_can_skip === "boolean" &&
    ["High", "Medium", "Low"].includes(String(value.priority)) &&
    isString(value.progress_notes) &&
    isString(value.next_action) &&
    isString(value.completion_evidence) &&
    isString(value.reminder_preference) &&
    isNullableString(value.completed_at) &&
    isString(value.blocked_reason) &&
    isString(value.carry_forward_reason) &&
    isPositiveInteger(value.version);
}

function isRun(value: unknown, workspaceId: string): value is ServerChecklistRun {
  return isRecord(value) &&
    value.organisation_id === workspaceId &&
    isString(value.id) &&
    isString(value.template_id) &&
    isString(value.scheduled_for) &&
    isString(value.template_name) &&
    isNullableString(value.assigned_to_responsible_person_id) &&
    ["Active", "Completed", "Cancelled", "Archived"].includes(
      String(value.status),
    ) &&
    isPositiveInteger(value.version) &&
    Array.isArray(value.items) &&
    value.items.every((item) =>
      isRunItem(item, workspaceId, value.id as string),
    );
}

function isCompletion(
  value: unknown,
  workspaceId: string,
): value is ServerChecklistCompletion {
  return isRecord(value) &&
    value.organisation_id === workspaceId &&
    isString(value.id) &&
    isString(value.run_id) &&
    isString(value.run_item_id) &&
    isString(value.actor_id) &&
    checklistStatuses.includes(
      value.previous_status as (typeof checklistStatuses)[number],
    ) &&
    checklistStatuses.includes(
      value.new_status as (typeof checklistStatuses)[number],
    ) &&
    isString(value.note) &&
    isString(value.created_at);
}

function isPerson(
  value: unknown,
  workspaceId: string,
): value is ServerWorkPerson {
  return isRecord(value) &&
    value.organisation_id === workspaceId &&
    isString(value.id) &&
    isString(value.name);
}

export function createServerBackedMyWorkApi(
  fetcher: typeof fetch = fetch,
) {
  async function request(
    path: string,
    workspaceId: string,
    init: RequestInit = {},
  ): Promise<Record<string, unknown>> {
    if (!workspaceId) {
      throw new ServerBackedMyWorkApiError(
        "Select an authorised Workspace before loading server-backed work.",
      );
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
      throw new ServerBackedMyWorkApiError(
        `${path} could not be reached. Existing browser data was not used.`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ServerBackedMyWorkApiError(
        `${path} returned an invalid response.`,
        response.status,
      );
    }

    if (!response.ok) {
      const message = isRecord(payload) && isString(payload.error)
        ? payload.error
        : response.status === 401
          ? "Sign in again to access server-backed work."
          : response.status === 403
            ? "You do not have permission to access this Workspace work."
            : response.status === 409
              ? "This work changed on the server. Refresh before trying again."
              : "Server-backed work is unavailable. Existing browser data was not used.";
      throw new ServerBackedMyWorkApiError(
        `${path} failed with HTTP ${response.status}: ${message}`,
        response.status,
      );
    }

    if (!isRecord(payload) || payload.workspaceId !== workspaceId) {
      throw new ServerBackedMyWorkApiError(
        `${path} returned data for a different Workspace. No data was displayed.`,
      );
    }

    return payload;
  }

  function rows<T>(
    payload: Record<string, unknown>,
    key: string,
    predicate: (value: unknown) => value is T,
    label: string,
  ): T[] {
    const values = payload[key];
    if (!Array.isArray(values) || !values.every(predicate)) {
      throw new ServerBackedMyWorkApiError(
        `The Workspace server returned invalid ${label} data.`,
      );
    }
    return values;
  }

  async function load(workspaceId: string): Promise<ServerBackedMyWorkData> {
    const [tasks, occurrences, templates, runs, completionResponse, people] =
      await Promise.all([
        request("/api/client/recurring-tasks", workspaceId),
        request("/api/client/task-occurrences", workspaceId),
        request("/api/client/checklists/templates", workspaceId),
        request("/api/client/checklists/runs", workspaceId),
        request("/api/client/checklists/completions", workspaceId),
        request("/api/client/work-people", workspaceId),
      ]);

    const completionItems = rows(
      completionResponse,
      "items",
      (value): value is ServerChecklistRunItem =>
        isRunItem(value, workspaceId, isRecord(value) && isString(value.run_id) ? value.run_id : ""),
      "checklist items",
    );
    const allowedItemIds = new Set(completionItems.map(({ id }) => id));
    const completions = rows(
      completionResponse,
      "completions",
      (value): value is ServerChecklistCompletion =>
        isCompletion(value, workspaceId) && allowedItemIds.has(value.run_item_id),
      "completion history",
    );

    return {
      tasks: rows(tasks, "tasks", (value): value is ServerRecurringTask =>
        isTask(value, workspaceId), "recurring task"),
      occurrences: rows(
        occurrences,
        "occurrences",
        (value): value is ServerTaskOccurrence =>
          isOccurrence(value, workspaceId),
        "task occurrence",
      ),
      templates: rows(
        templates,
        "templates",
        (value): value is ServerChecklistTemplate =>
          isTemplate(value, workspaceId),
        "checklist template",
      ),
      runs: rows(runs, "runs", (value): value is ServerChecklistRun =>
        isRun(value, workspaceId), "checklist run"),
      completions,
      people: rows(
        people,
        "people",
        (value): value is ServerWorkPerson => isPerson(value, workspaceId),
        "Workspace people",
      ),
    };
  }

  function post<T extends Record<string, unknown>>(
    path: string,
    workspaceId: string,
    body: T,
  ) {
    return request(path, workspaceId, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  function patch<T extends Record<string, unknown>>(
    path: string,
    workspaceId: string,
    body: T,
  ) {
    return request(path, workspaceId, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  }

  return {
    load,
    createRecurringTask: (
      workspaceId: string,
      input: RecurringTaskInput,
    ) => post("/api/client/recurring-tasks", workspaceId, input),
    updateRecurringTaskStatus: (
      workspaceId: string,
      task: ServerRecurringTask,
      status: ServerRecurringTask["status"],
    ) => patch("/api/client/recurring-tasks", workspaceId, {
      taskId: task.id,
      expectedVersion: task.version,
      status,
    }),
    updateOccurrence: (
      workspaceId: string,
      input: {
        occurrenceId: string;
        expectedVersion: number;
        action: "start" | "complete" | "skip" | "fail" | "retry";
        note?: string;
        evidence?: string;
      },
    ) => patch("/api/client/task-occurrences", workspaceId, input),
    createChecklistTemplate: (
      workspaceId: string,
      input: ChecklistTemplateInput,
    ) => post("/api/client/checklists/templates", workspaceId, {
      ...input,
      items: input.items.map((item, position) => ({ ...item, position })),
    }),
    updateChecklistTemplate: (
      workspaceId: string,
      template: ServerChecklistTemplate,
      active: boolean,
    ) => patch("/api/client/checklists/templates", workspaceId, {
      templateId: template.id,
      expectedVersion: template.version,
      active,
    }),
    createChecklistRun: (
      workspaceId: string,
      input: {
        templateId: string;
        scheduledFor: string;
        assignedToResponsiblePersonId?: string | null;
      },
    ) => post("/api/client/checklists/runs", workspaceId, input),
    updateChecklistItem: (
      workspaceId: string,
      input: ChecklistItemUpdate,
    ) => patch("/api/client/checklists/completions", workspaceId, input),
  };
}
