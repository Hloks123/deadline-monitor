export const TEAM_PERFORMANCE_TIME_ZONE = "Africa/Johannesburg";

export function teamPerformanceDateKey(
  value: string | null | undefined,
  timeZone = TEAM_PERFORMANCE_TIME_ZONE,
) {
  if (!value) return null;
  const dateOnly = /^(\d{4}-\d{2}-\d{2})$/.exec(value);
  if (dateOnly) return dateOnly[1];
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function teamPerformanceToday() {
  return teamPerformanceDateKey(new Date().toISOString()) ?? new Date().toISOString().slice(0, 10);
}

export type TeamPerformanceWorkspace = {
  id: string;
  name: string;
};

export type TeamPerformanceMember = {
  id: string;
  name: string;
  workspaceId: string;
  role: "client_administrator" | "client_user";
  departmentIds: string[];
  departmentNames: string[];
};

export type TeamPerformanceRecord = {
  identity: string;
  id: string;
  workspaceId: string;
  workspaceName: string;
  type:
    | "task"
    | "work_tracker"
    | "recurring_task"
    | "checklist"
    | "individual_target"
    | "team_target"
    | "department_target"
    | "attendance";
  title: string;
  status: string;
  memberIds: string[];
  memberNames: string[];
  memberRoles?: Array<{ memberId: string; role: "client_administrator" | "client_user" }>;
  departmentIds: string[];
  departmentNames: string[];
  team: string | null;
  targetDate: string | null;
  completionDate: string | null;
  progress: number | null;
  priority?: string | null;
  assignmentDate?: string | null;
  startDate?: string | null;
  reviewStatus?: string | null;
  evidenceReferences?: string[];
  currentQuantity?: number | null;
  targetQuantity?: number | null;
  measurementType?: string | null;
  linkedTaskId?: string | null;
  sourceTypes?: string[];
};

export type TeamPerformanceFilters = {
  workspaceIds?: string[];
  memberId?: string;
  workspaceRole?: "client_administrator" | "client_user";
  departmentId?: string;
  team?: string;
  startDate?: string;
  endDate?: string;
};

export function getTeamPerformanceWorkspaceScope(
  memberships: Array<{ organisationId: string; role: string }>,
) {
  const authorizedMemberships = memberships.filter(({ role }) =>
    role === "client_administrator" || role === "client_user"
  );
  const role = authorizedMemberships.some(({ role: memberRole }) => memberRole === "client_administrator")
    ? "manager" as const
    : "member" as const;
  const managerWorkspaceIds = [...new Set(
    authorizedMemberships
      .filter(({ role: memberRole }) => memberRole === "client_administrator")
      .map(({ organisationId }) => organisationId),
  )];
  return {
    role,
    memberships: authorizedMemberships,
    workspaceIds: [...new Set(authorizedMemberships.map(({ organisationId }) => organisationId))],
    managerWorkspaceIds,
  };
}

export function canViewTeamPerformanceMember(
  managerWorkspaceIds: ReadonlySet<string>,
  workspaceId: string,
  targetUserId: string,
  currentUserId: string,
) {
  return managerWorkspaceIds.has(workspaceId) || targetUserId === currentUserId;
}

export function selectTeamPerformanceRecords(
  records: TeamPerformanceRecord[],
  filters: TeamPerformanceFilters = {},
): TeamPerformanceRecord[] {
  const workspaceIds = filters.workspaceIds?.length
    ? new Set(filters.workspaceIds)
    : null;
  const seen = new Set<string>();

  return records.filter((record) => {
    if (workspaceIds && !workspaceIds.has(record.workspaceId)) return false;
    if (filters.memberId && !record.memberIds.includes(filters.memberId)) return false;
    if (filters.workspaceRole) {
      const workspaceMembership = record.memberRoles?.some(({ memberId, role }) =>
        (!filters.memberId || memberId === filters.memberId) && role === filters.workspaceRole
      );
      if (!workspaceMembership) return false;
    }
    if (filters.departmentId) {
      const separator = filters.departmentId.indexOf(":");
      const departmentId = separator >= 0
        ? filters.departmentId.slice(separator + 1)
        : filters.departmentId;
      if (separator >= 0 && filters.departmentId.slice(0, separator) !== record.workspaceId) return false;
      if (!record.departmentIds.includes(departmentId)) return false;
    }
    if (filters.team && record.team !== filters.team) return false;

    const reportDate = isTeamPerformanceCompleted(record.status)
      ? record.completionDate ?? record.targetDate ?? record.assignmentDate
      : record.targetDate ?? record.assignmentDate;
    if (filters.startDate && (!reportDate || reportDate < filters.startDate)) return false;
    if (filters.endDate && (!reportDate || reportDate > filters.endDate)) return false;

    const identity = `${record.workspaceId}:${record.type}:${record.id}`;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

export function mergeLinkedTeamPerformanceRecords(records: TeamPerformanceRecord[]) {
  const merged: TeamPerformanceRecord[] = [];
  const taskByWorkspaceAndId = new Map<string, TeamPerformanceRecord>();
  const seen = new Set<string>();

  for (const record of records) {
    if (seen.has(record.identity)) continue;
    seen.add(record.identity);
    if (record.type === "task") {
      taskByWorkspaceAndId.set(`${record.workspaceId}:${record.id}`, record);
    }
    merged.push(record);
  }

  for (const record of merged) {
    if (record.type !== "work_tracker" || !record.linkedTaskId) continue;
    const task = taskByWorkspaceAndId.get(`${record.workspaceId}:${record.linkedTaskId}`);
    if (!task) continue;
    const memberNameById = new Map<string, string>();
    for (const [index, memberId] of task.memberIds.entries()) {
      memberNameById.set(memberId, task.memberNames[index] ?? "");
    }
    for (const [index, memberId] of record.memberIds.entries()) {
      memberNameById.set(memberId, record.memberNames[index] ?? "");
    }
    task.memberIds = [...new Set([...task.memberIds, ...record.memberIds])];
    task.memberNames = task.memberIds.map((memberId) => memberNameById.get(memberId) ?? "");
    task.memberRoles = mergeMemberRoles(task.memberRoles ?? [], record.memberRoles ?? []);
    task.departmentIds = [...new Set([...task.departmentIds, ...record.departmentIds])];
    task.departmentNames = [...new Set([...task.departmentNames, ...record.departmentNames])];
    task.team = task.team ?? record.team;
    task.targetDate = task.targetDate ?? record.targetDate;
    task.progress = task.progress ?? record.progress;
    task.priority = task.priority ?? record.priority;
    task.reviewStatus = task.reviewStatus ?? record.reviewStatus;
    task.evidenceReferences = [...new Set([
      ...(task.evidenceReferences ?? []),
      ...(record.evidenceReferences ?? []),
      ...(record.completionDate && record.completionDate !== task.completionDate
        ? [`Linked Work Tracker action completed ${record.completionDate}`]
        : []),
    ])];
    task.sourceTypes = [...new Set([...(task.sourceTypes ?? ["task"]), "work_tracker"])];
  }

  const linkedActionIds = new Set(
    merged
      .filter((record) => record.type === "work_tracker" && record.linkedTaskId)
      .map((record) => record.identity),
  );
  return merged.filter((record) => !linkedActionIds.has(record.identity));
}

function mergeMemberRoles(
  current: NonNullable<TeamPerformanceRecord["memberRoles"]>,
  incoming: NonNullable<TeamPerformanceRecord["memberRoles"]>,
) {
  const roles = new Map(current.map((item) => [item.memberId, item.role]));
  for (const item of incoming) roles.set(item.memberId, item.role);
  return [...roles].map(([memberId, role]) => ({ memberId, role }));
}

export function teamPerformanceSummary(
  records: TeamPerformanceRecord[],
  today = teamPerformanceToday(),
) {
  const memberIds = new Set(records.flatMap((record) => record.memberIds));
  const workItemIds = new Set(
    records
      .filter((record) => ["task", "work_tracker", "checklist", "recurring_task"].includes(record.type))
      .map((record) => record.identity || `${record.workspaceId}:${record.type}:${record.id}`),
  );
  const completed = records.filter((record) =>
    isTeamPerformanceCompleted(record.status),
  );

  return {
    members: memberIds.size,
    workItems: workItemIds.size,
    completed: completed.length,
    overdue: records.filter((record) => isTeamPerformanceOverdue(record, today)).length,
  };
}

export function teamPerformanceTargetSummary(records: TeamPerformanceRecord[]) {
  const targets = records.filter((record) =>
    ["individual_target", "team_target", "department_target"].includes(record.type),
  );
  return {
    active: targets.filter((record) =>
      !isTeamPerformanceCompleted(record.status) &&
      !["cancelled", "canceled", "archived", "skipped"].includes(
        normalizeTeamPerformanceStatus(record.status),
      ),
    ).length,
    completed: targets.filter((record) => isTeamPerformanceCompleted(record.status)).length,
    pendingReviews: targets.filter((record) =>
      ["pending", "pending_review", "awaiting_review"].includes(
        normalizeTeamPerformanceStatus(record.reviewStatus ?? ""),
      ),
    ).length,
  };
}

export function isTeamPerformanceCompleted(status: string) {
  return ["completed", "complete"].includes(normalizeTeamPerformanceStatus(status));
}

export function isTeamPerformanceOverdue(
  record: Pick<TeamPerformanceRecord, "targetDate" | "status"> & Partial<Pick<TeamPerformanceRecord, "type">>,
  today = teamPerformanceToday(),
) {
  if (record.type === "attendance") return false;
  return record.targetDate !== null &&
    record.targetDate < today &&
    !["completed", "complete", "cancelled", "canceled", "archived", "skipped"].includes(
      normalizeTeamPerformanceStatus(record.status),
    );
}

function normalizeTeamPerformanceStatus(status: string) {
  return status.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

export type TeamPerformancePeriod =
  | "all"
  | "this_week"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "last_quarter"
  | "this_year"
  | "custom";

export function teamPerformancePeriodRange(
  period: TeamPerformancePeriod,
  today = teamPerformanceToday(),
): { startDate: string; endDate: string } | null {
  if (period === "all" || period === "custom") return null;
  const current = new Date(`${today}T00:00:00.000Z`);
  const year = current.getUTCFullYear();
  const month = current.getUTCMonth();
  const day = current.getUTCDate();
  const date = (value: Date) => value.toISOString().slice(0, 10);
  if (period === "this_week") {
    const mondayOffset = (current.getUTCDay() + 6) % 7;
    const start = new Date(Date.UTC(year, month, day - mondayOffset));
    const end = new Date(Date.UTC(year, month, day - mondayOffset + 6));
    return { startDate: date(start), endDate: date(end) };
  }
  if (period === "this_month") {
    return { startDate: date(new Date(Date.UTC(year, month, 1))), endDate: today };
  }
  if (period === "last_month") {
    return {
      startDate: date(new Date(Date.UTC(year, month - 1, 1))),
      endDate: date(new Date(Date.UTC(year, month, 0))),
    };
  }
  const quarterStartMonth = Math.floor(month / 3) * 3;
  if (period === "this_quarter") {
    return {
      startDate: date(new Date(Date.UTC(year, quarterStartMonth, 1))),
      endDate: today,
    };
  }
  if (period === "last_quarter") {
    return {
      startDate: date(new Date(Date.UTC(year, quarterStartMonth - 3, 1))),
      endDate: date(new Date(Date.UTC(year, quarterStartMonth, 0))),
    };
  }
  return { startDate: `${year}-01-01`, endDate: today };
}

export function teamPerformanceStatusCounts(records: TeamPerformanceRecord[]) {
  const counts = new Map<string, number>();
  for (const record of records) {
    const status = normalizeTeamPerformanceStatus(record.status) || "unknown";
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return [...counts].sort(([left], [right]) => left.localeCompare(right));
}

export function teamPerformanceMonthlyCompletions(records: TeamPerformanceRecord[]) {
  const counts = new Map<string, number>();
  for (const record of records) {
    if (!isTeamPerformanceCompleted(record.status) || !record.completionDate) continue;
    const month = record.completionDate.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return [...counts].sort(([left], [right]) => left.localeCompare(right));
}
