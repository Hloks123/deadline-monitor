/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  getTeamPerformanceWorkspaceScope,
  canViewTeamPerformanceMember,
  isTeamPerformanceCompleted,
  isTeamPerformanceOverdue,
  mergeLinkedTeamPerformanceRecords,
  selectTeamPerformanceRecords,
  teamPerformanceDateKey,
  teamPerformanceSummary,
  teamPerformanceTargetSummary,
  teamPerformancePeriodRange,
  teamPerformanceMonthlyCompletions,
} = require("./teamPerformance.ts");

const sampleRecords = [
  {
    identity: "workspace-a:task:task-1", id: "task-1", workspaceId: "workspace-a", workspaceName: "A",
    type: "task", title: "Complete filing", status: "completed", memberIds: ["member-1"],
    memberRoles: [{ memberId: "member-1", role: "client_user" }],
    memberNames: ["Member One"], departmentIds: ["department-1"], departmentNames: ["Finance"],
    team: null, targetDate: "2026-03-10", completionDate: "2026-03-09", progress: 100,
  },
  {
    identity: "workspace-b:task:task-1", id: "task-1", workspaceId: "workspace-b", workspaceName: "B",
    type: "task", title: "Complete filing", status: "in_progress", memberIds: ["member-1", "member-2"],
    memberRoles: [
      { memberId: "member-1", role: "client_user" },
      { memberId: "member-2", role: "client_administrator" },
    ],
    memberNames: ["Member One", "Member Two"], departmentIds: [], departmentNames: [],
    team: null, targetDate: "2026-03-20", completionDate: null, progress: 50,
  },
  {
    identity: "workspace-a:work_tracker:action-1", id: "action-1", workspaceId: "workspace-a", workspaceName: "A",
    type: "work_tracker", title: "Review accounts", status: "in_progress", memberIds: ["member-2"],
    memberRoles: [{ memberId: "member-2", role: "client_user" }],
    memberNames: ["Member Two"], departmentIds: [], departmentNames: [],
    team: "Finance Team", targetDate: "2026-03-12", completionDate: null, progress: 30,
  },
];

test("Team Performance filters selected Workspaces, Members, Departments, Teams and periods", () => {
  assert.deepEqual(
    selectTeamPerformanceRecords(sampleRecords, { workspaceIds: ["workspace-a"], memberId: "member-2" })
      .map((record) => record.id),
    ["action-1"],
  );
  assert.deepEqual(
    selectTeamPerformanceRecords(sampleRecords, { departmentId: "department-1" })
      .map((record) => record.id),
    ["task-1"],
  );
  assert.deepEqual(
    selectTeamPerformanceRecords(sampleRecords, { team: "Finance Team", startDate: "2026-03-11", endDate: "2026-03-12" })
      .map((record) => record.id),
    ["action-1"],
  );
  assert.deepEqual(
    selectTeamPerformanceRecords(sampleRecords, { startDate: "2026-03-10", endDate: "2026-03-15" })
      .map((record) => record.workspaceId),
    ["workspace-a"],
  );
  assert.deepEqual(
    selectTeamPerformanceRecords(sampleRecords, { workspaceRole: "client_administrator" })
      .map((record) => record.id),
    ["task-1"],
  );
  assert.deepEqual(
    selectTeamPerformanceRecords(sampleRecords, { departmentId: "workspace-a:department-1" })
      .map((record) => record.workspaceId),
    ["workspace-a"],
  );
  const completedAndReopened = [
    { ...sampleRecords[0], completionDate: "2026-03-10", targetDate: "2026-03-20", status: "completed" },
    { ...sampleRecords[1], completionDate: "2026-03-10", targetDate: "2026-03-20", status: "in_progress" },
  ];
  assert.deepEqual(
    selectTeamPerformanceRecords(completedAndReopened, { startDate: "2026-03-09", endDate: "2026-03-11" })
      .map((record) => record.id),
    ["task-1"],
  );
  assert.deepEqual(
    selectTeamPerformanceRecords(completedAndReopened, { startDate: "2026-03-20", endDate: "2026-03-20" })
      .map((record) => record.workspaceId),
    ["workspace-b"],
  );
});

test("Team Performance deduplicates per-Workspace tasks and counts Members once across Workspaces", () => {
  const duplicated = [...sampleRecords, { ...sampleRecords[0] }];
  const selected = selectTeamPerformanceRecords(duplicated);
  assert.equal(selected.length, 3);
  assert.deepEqual(teamPerformanceSummary(selected, "2026-03-13"), {
    members: 2,
    workItems: 3,
    completed: 1,
    overdue: 1,
  });
});

test("target dashboard counts are factual and exclude closed targets from active totals", () => {
  const target = (id, status, reviewStatus = null) => ({
    ...sampleRecords[0],
    identity: `workspace-a:individual_target:${id}`,
    id,
    type: "individual_target",
    status,
    reviewStatus,
  });
  assert.deepEqual(teamPerformanceTargetSummary([
    target("active", "in_progress"),
    target("completed", "completed", "approved"),
    target("pending", "active", "pending_review"),
    target("cancelled", "cancelled"),
  ]), { active: 2, completed: 1, pendingReviews: 1 });
});

test("Team Performance merges linked Work Tracker actions without misreporting task completion", () => {
  const task = { ...sampleRecords[0], status: "in_progress", progress: 20, completionDate: null };
  const action = {
    ...sampleRecords[2],
    id: "action-linked",
    linkedTaskId: "task-1",
    memberIds: ["member-2"],
    memberNames: ["Member Two"],
    memberRoles: [{ memberId: "member-2", role: "client_administrator" }],
    progress: 75,
    completionDate: "2026-03-12",
    sourceTypes: ["task", "work_tracker"],
  };
  const merged = mergeLinkedTeamPerformanceRecords([task, action]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "task-1");
  assert.equal(merged[0].progress, 20);
  assert.equal(merged[0].completionDate, null);
  assert.match(merged[0].evidenceReferences.join(" "), /Linked Work Tracker action completed 2026-03-12/);
  assert.deepEqual(merged[0].memberIds, ["member-1", "member-2"]);
  assert.deepEqual(merged[0].sourceTypes, ["task", "work_tracker"]);
  assert.equal(teamPerformanceSummary(merged).workItems, 1);
});

test("Team Performance scope retains each active role per Workspace", () => {
  const memberships = [
    { organisationId: "managed-a", role: "client_administrator" },
    { organisationId: "managed-b", role: "client_administrator" },
    { organisationId: "member-only", role: "client_user" },
  ];
  assert.deepEqual(getTeamPerformanceWorkspaceScope(memberships), {
    role: "manager",
    memberships,
    workspaceIds: ["managed-a", "managed-b", "member-only"],
    managerWorkspaceIds: ["managed-a", "managed-b"],
  });
  assert.deepEqual(getTeamPerformanceWorkspaceScope([
    { organisationId: "member-a", role: "client_user" },
    { organisationId: "member-b", role: "client_user" },
  ]), {
    role: "member",
    memberships: [
      { organisationId: "member-a", role: "client_user" },
      { organisationId: "member-b", role: "client_user" },
    ],
    workspaceIds: ["member-a", "member-b"],
    managerWorkspaceIds: [],
  });
});

test("Team Performance applies Manager rights only in the Manager Workspace", () => {
  const scope = getTeamPerformanceWorkspaceScope([
    { organisationId: "managed", role: "client_administrator" },
    { organisationId: "member-only", role: "client_user" },
  ]);
  const managerWorkspaceIds = new Set(scope.managerWorkspaceIds);
  assert.equal(canViewTeamPerformanceMember(managerWorkspaceIds, "managed", "other-user", "user"), true);
  assert.equal(canViewTeamPerformanceMember(managerWorkspaceIds, "member-only", "other-user", "user"), false);
  assert.equal(canViewTeamPerformanceMember(managerWorkspaceIds, "member-only", "user", "user"), true);
});

test("Team Performance periods handle week, month and quarter boundaries", () => {
  assert.deepEqual(teamPerformancePeriodRange("this_week", "2026-01-01"), {
    startDate: "2025-12-29",
    endDate: "2026-01-04",
  });
  assert.deepEqual(teamPerformancePeriodRange("last_month", "2026-01-15"), {
    startDate: "2025-12-01",
    endDate: "2025-12-31",
  });
  assert.deepEqual(teamPerformancePeriodRange("last_quarter", "2026-01-15"), {
    startDate: "2025-10-01",
    endDate: "2025-12-31",
  });
  assert.equal(teamPerformancePeriodRange("all", "2026-01-15"), null);
});

test("Team Performance timestamps use the report timezone while date-only targets remain unchanged", () => {
  assert.equal(teamPerformanceDateKey("2026-03-10T23:30:00.000Z"), "2026-03-11");
  assert.equal(teamPerformanceDateKey("2026-03-10"), "2026-03-10");
});

test("Team Performance completion and overdue metrics do not treat approval as completion", () => {
  const dueItem = { status: "approved", targetDate: "2026-03-10" };
  assert.equal(isTeamPerformanceCompleted("approved"), false);
  assert.equal(isTeamPerformanceCompleted("Completed"), true);
  assert.equal(isTeamPerformanceOverdue(dueItem, "2026-03-11"), true);
  assert.deepEqual(
    teamPerformanceMonthlyCompletions([
      { ...sampleRecords[0], completionDate: "2026-03-09" },
      { ...sampleRecords[1], completionDate: null },
    ]),
    [["2026-03", 1]],
  );
});

test("Global Team Performance API enforces manager and Member scopes before aggregating", () => {
  const route = fs.readFileSync(
    path.resolve(__dirname, "../app/api/client/team-performance/route.ts"),
    "utf8",
  );
  assert.match(route, /getTeamPerformanceWorkspaceScope/);
  assert.match(route, /scope\.workspaceIds/);
  assert.match(route, /distinctRequestedIds\.some\(\(id\) => !allowedIds\.has\(id\)\)/);
  assert.match(route, /managerWorkspaceIds\.has\(workspaceId\)/);
  assert.match(route, /managerWorkspaceIds\.has\(assignment\.organisation_id\)/);
  assert.match(route, /memberByWorkspaceAndId\.get/);
  assert.match(route, /organisation_task_occurrences/);
  assert.match(route, /organisation_checklist_run_items/);
  assert.match(route, /isMissingTable\(activityResult\.error\)/);
  assert.match(route, /taskHistoryReady = false/);
  assert.match(route, /taskHistory: taskHistoryReady/);
  assert.doesNotMatch(route, /authorizeCompanyPayrollWorkspace/);
});

test("Team / Access remains readable when optional invitation schema is unavailable", () => {
  const route = fs.readFileSync(
    path.resolve(__dirname, "../app/api/client/team/route.ts"),
    "utf8",
  );
  const page = fs.readFileSync(
    path.resolve(__dirname, "../app/client/team/page.tsx"),
    "utf8",
  );
  assert.match(route, /pendingInvitationsReady = false/);
  assert.match(route, /pendingInvitationsReady,/);
  assert.match(page, /Workspace invitation management is unavailable/);
  assert.match(page, /!pendingInvitationsReady \|\| !usage/);
});

test("Global Team Performance page offers full-team and individual PDF, Excel and Word exports", () => {
  const page = fs.readFileSync(
    path.resolve(__dirname, "../components/global/TeamPerformanceView.tsx"),
    "utf8",
  );
  assert.match(page, /exportClientReport/);
  assert.match(page, /WorkspacesNavigationShell/);
  assert.match(page, /Team Members/);
  assert.match(page, /Work Records/);
  assert.match(page, /Attendance/);
  assert.match(page, /Targets/);
  assert.match(page, /Dashboard/);
  assert.match(page, /Reports/);
  assert.match(page, /format: "pdf"/);
  assert.match(page, /format: "xlsx"/);
  assert.match(page, /format: "docx"/);
  assert.match(page, /Full-team/);
  assert.match(page, /Individual Member report/);
  assert.match(page, /individualReportMember/);
  assert.match(page, /do not rank Members or infer performance judgments/);
  assert.doesNotMatch(page, /work-ethic scores|automatic employee rankings/i);
});
