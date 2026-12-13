/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const XLSX = require("xlsx-js-style");

const originalFlag = process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED;
delete process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED;
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const workTracker = require("./workTracker.ts");
if (originalFlag === undefined) delete process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED;
else process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED = originalFlag;

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const actor = "0b111111-1111-4111-8111-111111111111";
const teammate = "0b222222-2222-4222-8222-222222222222";
const trackerId = "0b333333-3333-4333-8333-333333333333";
const actionId = "0b444444-4444-4444-8444-444444444444";
const template = workTracker.enhancedWorkTrackerTemplate;

function action(overrides = {}) {
  return {
    id: actionId,
    organisation_id: workspace,
    tracker_id: trackerId,
    created_by: actor,
    action_number: "3",
    workstream: "Draftworx / AFS",
    title: "Complete work",
    original_timing: null,
    target_date: "2026-12-10",
    target_time: null,
    priority: "High",
    status: "In Progress",
    progress_percent: 25,
    date_assigned: null,
    actual_completion: null,
    linked_task_id: null,
    document_folder_id: null,
    document_link: null,
    dependencies_notes: null,
    next_action: null,
    review_required: false,
    assignments: [
      { id: "a1", assigned_user_id: actor, role_on_action: "Lead", assignment_status: "In Progress", assigned_date: null, completed_date: null, notes: null },
      { id: "a2", assigned_user_id: teammate, role_on_action: "Contributor", assignment_status: "Not Started", assigned_date: null, completed_date: null, notes: null },
    ],
    tracker_name: "Annual actions",
    ...overrides,
  };
}

test("Work Tracker remains disabled unless its dedicated feature flag is true", async () => {
  assert.equal(workTracker.workTrackerFeatureEnabled, false);
  await assert.rejects(workTracker.createWorkTrackerApi(async () => {
    throw new Error("not called");
  }).load(""), /Select an authorised Workspace/);
});

test("Work Tracker preserves a structured schema-readiness response for the UI", async () => {
  const api = workTracker.createWorkTrackerApi(async () => Response.json({
    error: "Required migration is not applied.",
    code: "WORK_TRACKER_SCHEMA_UNAVAILABLE",
    schemaReady: false,
  }, { status: 503 }));
  await assert.rejects(api.load(workspace), (error) => {
    assert.ok(error instanceof workTracker.WorkTrackerApiError);
    assert.equal(error.status, 503);
    assert.equal(error.code, "WORK_TRACKER_SCHEMA_UNAVAILABLE");
    return true;
  });
});

test("enhanced workbook template preserves its 23 action rows and original owner/timing information", () => {
  assert.equal(template.length, 23);
  assert.equal(template[0].actionNumber, "1");
  assert.equal(template[0].progressPercent, 100);
  assert.equal(template[1].originalAssignees, "Hloks, Keletso and Tshego");
  assert.equal(template[7].originalTiming, "Subject to Chanty discussion");
  assert.equal(template[7].status, "Waiting");
  assert.equal(template[22].workstream, "College Allocations");
});

test("pending Work Tracker migration replaces the template function transactionally", () => {
  const migration = fs.readFileSync(path.join(
    __dirname,
    "../../supabase/migrations/20261215100000_work_tracker_template_and_document_links.sql",
  ), "utf8");
  assert.match(migration, /^\s*BEGIN;/);
  assert.match(migration, /DROP FUNCTION public\.create_enhanced_work_tracker/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.create_enhanced_work_tracker/);
  assert.match(migration, /COMMIT;\s*$/);
});

test("Work Tracker load failures do not render false-zero summaries or Manager write controls", () => {
  const component = fs.readFileSync(path.join(
    __dirname,
    "../components/client/work/ServerBackedWorkTracker.tsx",
  ), "utf8");
  assert.match(component, /const isManager = workspace\.role === "client_administrator"/);
  assert.ok(component.indexOf(": loadFailed ?") < component.indexOf('["Total Trackers"'));
  assert.match(component, /disabled aria-describedby="work-tracker-readiness"/);
  assert.match(component, /Tracker counts, tables and Manager actions are hidden/);
});

test("Work Tracker exposes owned-tracker editing and templates without exposing Manager-only controls", () => {
  const component = fs.readFileSync(path.join(
    __dirname,
    "../components/client/work/ServerBackedWorkTracker.tsx",
  ), "utf8");
  assert.match(component, /const canCreateTracker\s*=\s*Boolean\(workspaceId && currentUserId/);
  assert.match(component, /const canManageTracker = \(tracker: \{ owner_id: string \| null \}\)/);
  assert.match(component, /type="time" step=\{1\}/);
  assert.match(component, /\{selectedTrackerRow && canManageTracker\(selectedTrackerRow\) && <button/);
  assert.match(component, />\+ Add Action<\/button>/);
  assert.match(component, /action\.created_by === currentUserId/);
  assert.match(component, /\{activeTab === "Templates" && canCreateTracker && \(/);
  assert.match(component, /\{isManager && <label className="text-sm font-semibold">Status/);
  assert.match(component, /\{isManager && <label className="flex items-center gap-2 text-sm font-semibold">/);
});

test("Work Tracker document picker excludes documents without a ready version", () => {
  const picker = fs.readFileSync(path.join(
    __dirname,
    "../app/api/client/work-tracker/pickers/route.ts",
  ), "utf8");
  const component = fs.readFileSync(path.join(
    __dirname,
    "../components/client/work/ServerBackedWorkTracker.tsx",
  ), "utf8");
  assert.match(picker, /if \(!latest\) return \[\];/);
  assert.match(picker, /version_id: latest\.id/);
  assert.match(component, /typeof item\.version_id === "string"/);
});

test("enhanced tracker rows match the supplied workbook action register", () => {
  const workbook = XLSX.readFile(path.join(
    __dirname,
    "../../docs/Deadline_Monitor_Enhanced_Work_Tracker_Template.xlsx",
  ));
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets["Work Tracker"], {
    header: 1,
    raw: true,
    defval: "",
  }).slice(5).filter((row) => typeof row[0] === "number" && row[1]);
  assert.equal(rows.length, template.length);
  template.forEach((action, index) => {
    const row = rows[index];
    assert.equal(String(row[0]), action.actionNumber);
    assert.equal(row[1], action.workstream);
    assert.equal(row[2], action.title);
    assert.equal(row[3], action.originalAssignees);
    assert.equal(row[4], action.originalTiming);
    assert.equal(row[6], action.priority);
    assert.equal(row[7], action.originalStatus ?? action.status);
    assert.equal(Number(row[8] || 0) * 100, action.progressPercent);
  });
});

test("Work Tracker reports keep one action row while listing all active assignees", () => {
  const row = action();
  const result = workTracker.workTrackerReportRows({
    workspaceId: workspace,
    role: "client_administrator",
    trackers: [],
    members: [
      { userId: actor, name: "Manager", role: "client_administrator" },
      { userId: teammate, name: "Contributor", role: "client_user" },
    ],
    activity: [],
    actions: [row, { ...row, assignments: [row.assignments[0]] }],
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].cells["Responsible Person(s)"], "Manager, Contributor");
  assert.equal(result[0].cells["Decision / Action Item"], "Complete work");
  assert.equal(result[0].cells["Progress %"], "25%");
  assert.equal(result[0].normalizedStatus, "in_progress");
  assert.equal(
    workTracker.workTrackerReportRows({
      workspaceId: workspace,
      role: "client_user",
      trackers: [],
      members: [],
      actions: [action({ status: "Waiting" })],
      activity: [],
    })[0].normalizedStatus,
    "awaiting_confirmation",
  );
});

test("date-filtered tracker reports omit undated and out-of-range actions", () => {
  const result = workTracker.workTrackerReportRows({
    workspaceId: workspace,
    role: "client_user",
    trackers: [],
    members: [],
    activity: [],
    actions: [
      action({ id: actionId, target_date: null }),
      action({ id: "0b555555-5555-4555-8555-555555555555", target_date: "2026-12-11" }),
    ],
  }, { start: "2026-12-10", end: "2026-12-10", label: "Selected day" });
  assert.deepEqual(result, []);
});

test("Work Tracker API filters member visibility and does not duplicate shared assignment actions", async (t) => {
  let role = "client_user";
  const queries = [];
  const createdWrites = [];
  const rpcWrites = [];
  let rpcDuplicateResponse = false;
  const assignments = [
    { id: "as1", action_id: actionId, assigned_user_id: actor, role_on_action: "Lead", assignment_status: "In Progress", assigned_date: null, completed_date: null, notes: null },
    { id: "as2", action_id: actionId, assigned_user_id: teammate, role_on_action: "Contributor", assignment_status: "Not Started", assigned_date: null, completed_date: null, notes: null },
  ];
  const tracker = { id: trackerId, organisation_id: workspace, name: "Annual actions", description: "", period_type: "Custom tracker", start_date: "2026-12-01", end_date: "2027-12-01", owner_id: actor, status: "Active" };
  const actionRow = action({ assignments: undefined });
  class Query {
    constructor(table) { this.table = table; this.filters = []; this.selection = ""; this.payload = null; queries.push(this); }
    select(value) { this.selection = value; return this; }
    insert(value) { this.payload = value; createdWrites.push({ table: this.table, payload: value }); return this; }
    update(value) { this.payload = value; createdWrites.push({ table: this.table, operation: "update", query: this, payload: value }); return this; }
    upsert(value) { this.payload = value; createdWrites.push({ table: this.table, operation: "upsert", payload: value }); return this; }
    delete() { createdWrites.push({ table: this.table, operation: "delete", query: this }); return this; }
    eq(key, value) { this.filters.push([key, value]); return this; }
    in(key, value) { this.filters.push([key, value]); return this; }
    is(key, value) { this.filters.push([key, value]); return this; }
    or(value) { this.filters.push(["or", value]); return this; }
    order() { return this; }
    limit() { return this; }
    range() { return this; }
    single() { return Promise.resolve({ data: { id: trackerId, ...this.payload }, error: null }); }
    maybeSingle() {
      return Promise.resolve({
        data: this.table === "organisation_work_tracker_actions"
          ? actionRow
          : this.table === "organisation_work_tracker_assignments"
            ? { id: "own-assignment" }
            : tracker,
        error: null,
      });
    }
    then(resolve, reject) {
      let data = [];
      if (this.table === "organisation_work_trackers") data = [tracker];
      if (this.table === "organisation_work_tracker_actions") {
        data = Array.isArray(this.payload)
          ? this.payload.map((_, index) => ({ id: `0b${String(index + 1).padStart(6, "0")}-3333-4333-8333-333333333333` }))
          : [actionRow];
      }
      if (this.table === "organisation_work_tracker_activity") data = null;
      if (this.table === "organisation_work_tracker_assignments") {
        data = this.selection === "action_id"
          ? [{ action_id: actionId }]
          : assignments;
      }
      if (this.table === "organisation_work_tracker_activity") data = null;
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    }
  }
  const context = {
    access: { userId: actor },
    membership: { organisationId: workspace, role: "client_user" },
    admin: {
      from: (table) => new Query(table),
      rpc: async (name, args) => {
        rpcWrites.push({ name, args });
        return {
          data: rpcDuplicateResponse && args.p_allow_duplicate !== true
            ? { tracker, actionCount: 23, workstreamCount: 10, duplicate: true }
            : { tracker, actionCount: 23, workstreamCount: 10, replayed: false },
          error: null,
        };
      },
    },
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "@/lib/admin/authorization") return {
      isRecord: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    };
    if (request === "@/lib/workTracker") return workTracker;
    if (request === "@/lib/workTrackerServer") return {
      authorizeWorkTracker: async (_request, _body, options) => {
        if (options?.managerOnly && role !== "client_administrator") {
          const { NextResponse } = require("next/server");
          return { response: NextResponse.json({ error: "manager only" }, { status: 403 }) };
        }
        const requestedWorkspace = new URL(_request.url).searchParams.get("workspace");
        if (requestedWorkspace !== workspace || (_body?.workspace && _body.workspace !== workspace)) {
          const { NextResponse } = require("next/server");
          return { response: NextResponse.json({ error: "workspace denied" }, { status: 403 }) };
        }
        context.membership.role = role;
        return { context };
      },
      isWorkTrackerDate: (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value),
      isWorkTrackerTime: (value) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value),
      isWorkTrackerUuid: (value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value),
      loadAllWorkTrackerRows: async (query) => await query,
      loadActiveWorkTrackerMembers: async () => ({ members: [
        { userId: actor, name: "Manager", role: "client_administrator" },
        { userId: teammate, name: "Contributor", role: "client_user" },
      ] }),
      readWorkTrackerBody: (request) => request.json(),
      workTrackerFailure: () => require("next/server").NextResponse.json({ error: "failure" }, { status: 500 }),
    };
    return originalLoad.call(this, request, parent, isMain);
  };
  const route = require("../app/api/client/work-tracker/route.ts");
  const actionRoute = require("../app/api/client/work-tracker/actions/route.ts");
  const pickersRoute = require("../app/api/client/work-tracker/pickers/route.ts");
  t.after(() => { Module._load = originalLoad; });

  const response = await route.GET(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`));
  const payload = await response.json();
  assert.equal(payload.actions.length, 1);
  assert.equal(payload.actions[0].assignments.length, 2);
  assert.equal(payload.members.length, 2);
  assert.ok(Array.isArray(payload.activity));
  assert.ok(queries.some((query) => query.table === "organisation_work_tracker_actions" &&
    query.filters.some(([column, value]) => column === "or" && value.includes(actionId))));
  assert.ok(queries.some((query) => query.table === "organisation_work_tracker_activity" &&
    query.filters.some(([, value]) => Array.isArray(value) && value.includes(actionId))));
  const pickerResponse = await pickersRoute.GET(new Request(`http://localhost/api/client/work-tracker/pickers?workspace=${workspace}`));
  assert.equal(pickerResponse.status, 200);
  const taskPickerQuery = queries.find((query) => query.table === "organisation_tasks");
  assert.ok(taskPickerQuery.filters.some(([column, value]) => column === "or" &&
    value.includes(`created_by.eq.${actor}`) && value.includes(`assigned_to.eq.${actor}`)));

  role = "client_user";
  const memberCreatedTracker = await route.POST(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Member-owned tracker",
      description: "",
      periodType: "Weekly tracker",
      startDate: "2026-12-01",
      endDate: "2026-12-07",
      ownerId: teammate,
      status: "Archived",
    }),
  }));
  const memberTrackerPayload = await memberCreatedTracker.json();
  assert.equal(memberCreatedTracker.status, 201);
  assert.equal(memberTrackerPayload.tracker.owner_id, actor);
  assert.equal(memberTrackerPayload.tracker.status, "Active");
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_trackers" &&
    write.payload.name === "Member-owned tracker" &&
    write.payload.owner_id === actor &&
    write.payload.created_by === actor
  ));

  const memberTrackerEdit = await route.PATCH(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ trackerId, name: "Member edited tracker" }),
  }));
  assert.equal(memberTrackerEdit.status, 200);
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_trackers" &&
    write.payload.name === "Member edited tracker"
  ));
  const memberArchiveAttempt = await route.PATCH(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ trackerId, status: "Archived" }),
  }));
  assert.equal(memberArchiveAttempt.status, 403);

  tracker.owner_id = teammate;
  const otherOwnerTrackerEdit = await route.PATCH(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ trackerId, name: "Unauthorised edit" }),
  }));
  assert.equal(otherOwnerTrackerEdit.status, 403);
  tracker.owner_id = actor;

  const crossWorkspaceTrackerEdit = await route.PATCH(new Request("http://localhost/api/client/work-tracker?workspace=65648708-cf21-4de2-855f-814256f58e89", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ trackerId, name: "Cross-workspace edit" }),
  }));
  assert.equal(crossWorkspaceTrackerEdit.status, 403);
  const crossWorkspaceActionCreate = await actionRoute.POST(new Request("http://localhost/api/client/work-tracker/actions?workspace=65648708-cf21-4de2-855f-814256f58e89", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ trackerId, title: "Cross-workspace action" }),
  }));
  assert.equal(crossWorkspaceActionCreate.status, 403);

  const memberAction = await actionRoute.POST(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      trackerId,
      title: "Member-owned action",
      priority: "High",
      status: "Not Started",
      assignedUserIds: [],
    }),
  }));
  assert.equal(memberAction.status, 201, JSON.stringify(await memberAction.clone().json()));
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_tracker_actions" &&
    write.payload.title === "Member-owned action" &&
    write.payload.created_by === actor
  ));
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_tracker_assignments" &&
    Array.isArray(write.payload) &&
    write.payload.some(({ assigned_user_id }) => assigned_user_id === actor)
  ));
  const memberAssignmentAttempt = await actionRoute.POST(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      trackerId,
      title: "Attempted assignment",
      assignedUserIds: [teammate],
    }),
  }));
  assert.equal(memberAssignmentAttempt.status, 403);
  const memberAssignPatch = await actionRoute.PATCH(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      operation: "assign",
      actionId,
      assignments: [{ userId: actor, role: "Lead" }],
    }),
  }));
  assert.equal(memberAssignPatch.status, 403);

  actionRow.target_time = "09:30:00";
  const memberActionEdit = await actionRoute.PATCH(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      operation: "update",
      actionId,
      title: "Member edited own action",
      targetTime: actionRow.target_time,
    }),
  }));
  assert.equal(memberActionEdit.status, 200);
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_tracker_actions" &&
    write.payload.title === "Member edited own action" &&
    write.payload.target_time === "09:30:00"
  ));
  const memberStatusUpdate = await actionRoute.PATCH(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ actionId, status: "Completed" }),
  }));
  assert.equal(memberStatusUpdate.status, 200);
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_tracker_assignments" &&
    write.operation === "update" &&
    write.query.filters.some(([column, value]) => column === "assigned_user_id" && value === actor)
  ));
  actionRow.created_by = teammate;
  const otherAuthorEdit = await actionRoute.PATCH(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ operation: "update", actionId, title: "Unauthorised action edit" }),
  }));
  assert.equal(otherAuthorEdit.status, 403);
  actionRow.created_by = actor;
  const memberReviewChange = await actionRoute.PATCH(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ operation: "update", actionId, title: "Review flag change", reviewRequired: true }),
  }));
  assert.equal(memberReviewChange.status, 403);

  const memberTemplate = await route.POST(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      template: "enhanced-work-tracker",
      name: "Member template tracker",
      startDate: "2026-12-01",
      endDate: "2027-12-01",
      ownerId: teammate,
      requestKey: "44444444-4444-4444-8444-444444444444",
    }),
  }));
  assert.equal(memberTemplate.status, 201);
  assert.equal(rpcWrites.at(-1).args.p_owner_id, actor);
  assert.equal(rpcWrites.at(-1).args.p_actor_id, actor);
  assert.equal(rpcWrites.at(-1).args.p_actions.length, 23);
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_tracker_assignments" &&
    write.operation === "upsert" &&
    write.payload.some(({ assigned_user_id }) => assigned_user_id === actor)
  ));

  rpcDuplicateResponse = true;
  const memberDuplicate = await route.POST(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      template: "enhanced-work-tracker",
      name: "Member template tracker",
      startDate: "2026-12-01",
      endDate: "2027-12-01",
      requestKey: "55555555-5555-4555-8555-555555555555",
    }),
  }));
  const memberDuplicateBody = await memberDuplicate.json();
  assert.equal(memberDuplicate.status, 200);
  assert.equal(memberDuplicateBody.duplicate, true);
  assert.equal("tracker" in memberDuplicateBody, false);

  rpcDuplicateResponse = false;
  role = "client_administrator";
  context.membership.role = role;
  const managerCreatedTracker = await route.POST(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Manager-created tracker",
      description: "",
      periodType: "Weekly tracker",
      startDate: "2026-12-01",
      endDate: "2026-12-07",
      ownerId: teammate,
      status: "Active",
    }),
  }));
  assert.equal(managerCreatedTracker.status, 201);
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_trackers" &&
    write.payload.name === "Manager-created tracker" &&
    write.payload.owner_id === teammate
  ));
  const createdAction = await actionRoute.POST(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      trackerId,
      title: "Shared action",
      priority: "High",
      status: "Not Started",
      assignedUserIds: [actor, teammate],
    }),
  }));
  assert.equal(createdAction.status, 201, JSON.stringify(await createdAction.clone().json()));
  const assignmentInsert = createdWrites.find((write) =>
    write.table === "organisation_work_tracker_assignments" &&
    Array.isArray(write.payload) &&
    write.payload.some(({ assigned_user_id }) => assigned_user_id === teammate)
  );
  assert.deepEqual(assignmentInsert.payload.map(({ assigned_user_id }) => assigned_user_id), [actor, teammate]);

  const updatedAssignments = await actionRoute.PATCH(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      operation: "assign",
      actionId,
      assignments: [{ userId: actor, role: "Lead" }],
    }),
  }));
  const updatedPayload = await updatedAssignments.json();
  assert.equal(updatedAssignments.status, 200);
  assert.deepEqual(updatedPayload.assignedUserIds, [actor]);
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_tracker_assignments" &&
    write.operation === "delete" &&
    write.query.filters.some(([column, value]) => column === "assigned_user_id" && value.includes(teammate))
  ));

  const editedAction = await actionRoute.PATCH(new Request(`http://localhost/api/client/work-tracker/actions?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      operation: "update",
      actionId,
      title: "Updated shared action",
      targetDate: "2026-12-20",
      progressPercent: 40,
    }),
  }));
  assert.equal(editedAction.status, 200);
  assert.ok(createdWrites.some((write) =>
    write.table === "organisation_work_tracker_actions" &&
    write.payload.title === "Updated shared action" &&
    write.payload.target_date === "2026-12-20" &&
    write.payload.progress_percent === 40
  ));

  const created = await route.POST(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      template: "enhanced-work-tracker",
      name: "Deadline Monitor Enhanced Work Tracker",
      startDate: "2026-12-01",
      endDate: "2027-12-01",
      ownerId: actor,
      requestKey: "11111111-1111-4111-8111-111111111111",
    }),
  }));
  const createdPayload = await created.json();
  assert.equal(created.status, 201);
  assert.equal(createdPayload.actionCount, 23, JSON.stringify(createdPayload));
  assert.equal(rpcWrites.at(-1).name, "create_enhanced_work_tracker");
  assert.equal(rpcWrites.at(-1).args.p_actions.length, 23);
  assert.equal(rpcWrites.at(-1).args.p_request_key, "11111111-1111-4111-8111-111111111111");
  assert.equal(rpcWrites.at(-1).args.p_actions[0].originalTiming, "By end of the following day");
  assert.match(rpcWrites.at(-1).args.p_actions[0].dependenciesNotes, /Original responsible person text: Thabang/);
  assert.ok(queries.some((query) => query.table === "organisation_work_tracker_activity"));

  rpcDuplicateResponse = true;
  const duplicate = await route.POST(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      template: "enhanced-work-tracker",
      name: "Deadline Monitor Enhanced Work Tracker",
      startDate: "2026-12-01",
      endDate: "2027-12-01",
      ownerId: actor,
      requestKey: "22222222-2222-4222-8222-222222222222",
    }),
  }));
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicate, true);

  const secondCopy = await route.POST(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      template: "enhanced-work-tracker",
      name: "Second enhanced register",
      startDate: "2026-12-01",
      endDate: "2027-12-01",
      ownerId: actor,
      requestKey: "33333333-3333-4333-8333-333333333333",
      allowDuplicate: true,
    }),
  }));
  assert.equal(secondCopy.status, 201);
  assert.equal(rpcWrites.at(-1).args.p_allow_duplicate, true);

  const trackerUpdate = await route.PATCH(new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      trackerId,
      name: "Renamed tracker",
      description: "Updated scope",
      startDate: "2026-12-02",
      endDate: "2027-12-02",
      status: "Archived",
    }),
  }));
  assert.equal(trackerUpdate.status, 200);
  assert.ok(createdWrites.some((write) => write.table === "organisation_work_trackers" &&
    write.payload.name === "Renamed tracker" && write.payload.status === "Archived"));
  assert.ok(createdWrites.some((write) => write.table === "organisation_work_tracker_events" &&
    write.payload.event_type === "tracker_archived"));
});
