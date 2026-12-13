/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const actor = "0b111111-1111-4111-8111-111111111111";
const taskId = "0b222222-2222-4222-8222-222222222222";
const occurrenceId = "0b333333-3333-4333-8333-333333333333";
const templateId = "0b444444-4444-4444-8444-444444444444";
const runId = "0b555555-5555-4555-8555-555555555555";
const runItemId = "0b666666-6666-4666-8666-666666666666";
const personId = "0b777777-7777-4777-8777-777777777777";
let role = "client_administrator";
let admin;
let session;
let authorizationCalls = [];
const originalLoad = Module._load;

function makeAdmin(results = {}, rpcResults = {}) {
  const calls = [];
  const counters = new Map();
  function getResult(table, operation, state, single) {
    calls.push({ ...state, filters: [...state.filters], operation });
    const config = results[table] ?? {};
    const key = `${table}:${operation}:${single ? "single" : "many"}`;
    const index = counters.get(key) ?? 0;
    counters.set(key, index + 1);
    const queue = single ? config.singleQueue : config.manyQueue;
    if (queue && index < queue.length) return queue[index];
    return single ? config.single ?? null : config.many ?? [];
  }
  return {
    calls,
    client: {
      from(table) {
        const state = { table, filters: [], payload: null, columns: null };
        const query = {
          select(columns) { state.columns = columns; return query; },
          eq(column, value) { state.filters.push(["eq", column, value]); return query; },
          in(column, value) { state.filters.push(["in", column, value]); return query; },
          gte(column, value) { state.filters.push(["gte", column, value]); return query; },
          lte(column, value) { state.filters.push(["lte", column, value]); return query; },
          order(column, options) { state.filters.push(["order", column, options]); return query; },
          insert(payload) { state.payload = payload; state.operation = "insert"; return query; },
          update(payload) { state.payload = payload; state.operation = "update"; return query; },
          maybeSingle() {
            return Promise.resolve({
              data: getResult(table, state.operation ?? "select", state, true),
              error: null,
            });
          },
          then(resolve, reject) {
            return Promise.resolve({
              data: getResult(table, state.operation ?? "select", state, false),
              error: null,
            }).then(resolve, reject);
          },
        };
        return query;
      },
      async rpc(name, args) {
        calls.push({ table: "rpc", name, args });
        return { data: rpcResults[name] ?? null, error: null };
      },
    },
  };
}

Module._load = function (request, parent, isMain) {
  if (request === "@/lib/admin/authorization") return {
    backendFailure: () => NextResponse.json({ error: "backend" }, { status: 500 }),
    adminServiceUnavailable: () => NextResponse.json({ error: "unavailable" }, { status: 503 }),
    invalidRequest: (message) => NextResponse.json({ error: message }, { status: 400 }),
    requireSameOrigin: () => null,
  };
  if (request === "@/lib/clientWorkApi") return {
    authorizeClientWork: async (request, body, options = {}) => {
      authorizationCalls.push(options);
      const selected = new URL(request.url).searchParams.get("workspace") ??
        body?.workspace;
      if (selected !== workspace) {
        return { response: NextResponse.json({ error: "workspace denied" }, { status: selected ? 403 : 400 }) };
      }
      if (options.managerOnly && role !== "client_administrator") {
        return { response: NextResponse.json({ error: "manager required" }, { status: 403 }) };
      }
      return {
        context: {
          access: { userId: actor },
          membership: { organisationId: workspace, role },
          session: session?.client ?? admin.client,
          admin: admin.client,
        },
      };
    },
    backendFailure: () => NextResponse.json({ error: "backend" }, { status: 500 }),
    isCalendarDate: (value) => typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime()) &&
      new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value,
    isValidTimeZone: (value) => typeof value === "string" &&
      value === "Africa/Johannesburg",
    isUuid: (value) => typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
    readRequestBody: async (request) => {
      try { return await request.json(); } catch { return null; }
    },
  };
  return originalLoad.call(this, request, parent, isMain);
};

require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText,
  filename,
);

function loadRoute(relativePath) {
  const absolutePath = path.join(__dirname, relativePath);
  delete require.cache[absolutePath];
  return require(absolutePath);
}

const recurringTasks = loadRoute("recurring-tasks/route.ts");
const occurrences = loadRoute("task-occurrences/route.ts");
const checklistTemplates = loadRoute("checklists/templates/route.ts");
const checklistRuns = loadRoute("checklists/runs/route.ts");
const checklistCompletions = loadRoute("checklists/completions/route.ts");
const workPeople = loadRoute("work-people/route.ts");
Module._load = originalLoad;

function getRequest(pathname) {
  return new Request(`http://localhost/api/client/${pathname}?workspace=${workspace}`);
}

function postRequest(pathname, body) {
  return new Request(`http://localhost/api/client/${pathname}?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace, ...body }),
  });
}

function patchRequest(pathname, body) {
  return new Request(`http://localhost/api/client/${pathname}?workspace=${workspace}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace, ...body }),
  });
}

test("Recurring task reads are Workspace-scoped and Members see only visible tasks", async () => {
  role = "client_user";
  authorizationCalls = [];
  admin = makeAdmin({
    organisation_recurring_tasks: { many: [] },
  });
  const response = await recurringTasks.GET(getRequest("recurring-tasks"));
  assert.equal(response.status, 200);
  const query = admin.calls.find((call) => call.table === "organisation_recurring_tasks");
  assert.deepEqual(query.filters.filter(([method]) => method === "eq"), [
    ["eq", "organisation_id", workspace],
    ["eq", "client_visible", true],
  ]);
});

test("Recurring task creation uses the authorized Manager and exact Workspace", async () => {
  role = "client_administrator";
  authorizationCalls = [];
  const row = { id: taskId, organisation_id: workspace, name: "Monthly close" };
  admin = makeAdmin({ organisation_recurring_tasks: { single: row } });
  const response = await recurringTasks.POST(postRequest("recurring-tasks", {
    name: "Monthly close",
    recurrence: { frequency: "monthly" },
    startDate: "2026-12-01",
    timezone: "Africa/Johannesburg",
  }));
  assert.equal(response.status, 201);
  assert.equal(authorizationCalls[0].managerOnly, true);
  const insert = admin.calls.find((call) => call.table === "organisation_recurring_tasks");
  assert.equal(insert.payload.organisation_id, workspace);
  assert.equal(insert.payload.created_by, actor);
  assert.equal(insert.payload.timezone, "Africa/Johannesburg");
});

test("Member occurrence reads are limited to visible recurring tasks", async () => {
  role = "client_user";
  admin = makeAdmin({
    organisation_recurring_tasks: { many: [{ id: taskId }] },
    organisation_task_occurrences: { many: [] },
  });
  session = makeAdmin({ responsible_people: { many: [{ id: personId }] } });
  const response = await occurrences.GET(getRequest("task-occurrences"));
  assert.equal(response.status, 200);
  const peopleQuery = session.calls.find((call) => call.table === "responsible_people");
  assert.ok(peopleQuery.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
  assert.ok(peopleQuery.filters.some(([, column, value]) =>
    column === "profile_id" && value === actor));
  assert.equal(admin.calls.some((call) => call.table === "responsible_people"), false);
  const taskQuery = admin.calls.find((call) => call.table === "organisation_recurring_tasks");
  assert.ok(taskQuery.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
  assert.ok(taskQuery.filters.some(([, column, value]) =>
    column === "client_visible" && value === true));
  const occurrenceQuery = admin.calls.find((call) => call.table === "organisation_task_occurrences");
  assert.ok(occurrenceQuery.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
  assert.ok(occurrenceQuery.filters.some(([, column, value]) =>
    column === "recurring_task_id" && value[0] === taskId));
  assert.ok(occurrenceQuery.filters.some(([, column, value]) =>
    column === "owner_responsible_person_id" && value[0] === personId));
  session = null;
});

test("Occurrence completion is versioned, Workspace-scoped and records the actor", async () => {
  role = "client_administrator";
  const oldOccurrence = {
    id: occurrenceId, organisation_id: workspace, recurring_task_id: taskId,
    status: "upcoming", version: 3, retry_count: 0, started_at: null,
  };
  const updatedOccurrence = { ...oldOccurrence, status: "completed", version: 4 };
  admin = makeAdmin({
    organisation_task_occurrences: {
      singleQueue: [oldOccurrence, updatedOccurrence],
    },
    organisation_recurring_tasks: {
      single: {
        id: taskId, client_visible: true, client_can_skip: false,
        requires_completion_evidence: false,
      },
    },
  });
  const response = await occurrences.PATCH(patchRequest("task-occurrences", {
    occurrenceId, expectedVersion: 3, action: "complete",
  }));
  assert.equal(response.status, 200);
  const update = admin.calls.find((call) =>
    call.table === "organisation_task_occurrences" && call.operation === "update");
  assert.equal(update.payload.updated_by, actor);
  assert.equal(update.payload.version, 4);
  assert.ok(update.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
});

test("Members cannot update visible occurrences assigned to another person", async () => {
  role = "client_user";
  admin = makeAdmin({
    organisation_task_occurrences: {
      single: {
        id: occurrenceId, organisation_id: workspace, recurring_task_id: taskId,
        status: "upcoming", version: 1, retry_count: 0,
        owner_responsible_person_id: "0b777777-7777-4777-8777-777777777777",
      },
    },
    organisation_recurring_tasks: {
      single: {
        id: taskId, client_visible: true, client_can_skip: false,
        requires_completion_evidence: false,
      },
    },
  });
  session = makeAdmin({ responsible_people: { single: null } });
  const response = await occurrences.PATCH(patchRequest("task-occurrences", {
    occurrenceId, expectedVersion: 1, action: "complete",
  }));
  assert.equal(response.status, 403);
  assert.equal(admin.calls.some((call) =>
    call.table === "organisation_task_occurrences" && call.operation === "update"), false);
  assert.equal(admin.calls.some((call) => call.table === "responsible_people"), false);
  session = null;
});

test("Checklist template creation delegates atomic persistence to the Workspace RPC", async () => {
  role = "client_administrator";
  authorizationCalls = [];
  admin = makeAdmin({
    organisation_checklist_templates: {
      single: { id: templateId, organisation_id: workspace, name: "Monthly close" },
    },
  }, { create_organisation_checklist_template: templateId });
  const response = await checklistTemplates.POST(postRequest("checklists/templates", {
    name: "Monthly close",
    items: [{ title: "Reconcile", position: 0 }],
  }));
  assert.equal(response.status, 201);
  assert.equal(authorizationCalls[0].managerOnly, true);
  const rpc = admin.calls.find((call) => call.name === "create_organisation_checklist_template");
  assert.equal(rpc.args.target_organisation_id, workspace);
  assert.equal(rpc.args.actor_id, actor);
  assert.equal(rpc.args.template_items[0].title, "Reconcile");
});

test("Checklist run creation invokes idempotent Workspace-scoped persistence", async () => {
  role = "client_administrator";
  admin = makeAdmin({
    organisation_checklist_runs: {
      single: { id: runId, organisation_id: workspace, template_id: templateId },
    },
    organisation_checklist_run_items: { many: [] },
  }, { create_organisation_checklist_run: runId });
  const response = await checklistRuns.POST(postRequest("checklists/runs", {
    templateId,
    scheduledFor: "2026-12-08",
  }));
  assert.equal(response.status, 201);
  const rpc = admin.calls.find((call) => call.name === "create_organisation_checklist_run");
  assert.equal(rpc.args.target_organisation_id, workspace);
  assert.equal(rpc.args.actor_id, actor);
  assert.equal(rpc.args.target_template_id, templateId);
});

test("Checklist run assignees are verified through the authenticated Workspace session", async () => {
  role = "client_administrator";
  session = makeAdmin({
    responsible_people: { single: { id: personId } },
  });
  admin = makeAdmin({
    organisation_checklist_runs: {
      single: { id: runId, organisation_id: workspace, template_id: templateId },
    },
    organisation_checklist_run_items: { many: [] },
  }, { create_organisation_checklist_run: runId });
  const response = await checklistRuns.POST(postRequest("checklists/runs", {
    templateId,
    scheduledFor: "2026-12-08",
    assignedToResponsiblePersonId: personId,
  }));
  assert.equal(response.status, 201);
  const peopleQuery = session.calls.find((call) => call.table === "responsible_people");
  assert.ok(peopleQuery.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
  assert.ok(peopleQuery.filters.some(([, column, value]) =>
    column === "id" && value === personId));
  assert.equal(admin.calls.some((call) => call.table === "responsible_people"), false);
  session = null;
});

test("Checklist run reads include only the selected Workspace", async () => {
  role = "client_administrator";
  admin = makeAdmin({
    organisation_checklist_runs: { many: [{ id: runId, organisation_id: workspace }] },
    organisation_checklist_run_items: { many: [] },
  });
  const response = await checklistRuns.GET(getRequest("checklists/runs"));
  assert.equal(response.status, 200);
  const runQuery = admin.calls.find((call) =>
    call.table === "organisation_checklist_runs" && call.operation === "select");
  assert.ok(runQuery.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
});

test("Member checklist runs use authenticated Workspace people and only return assigned runs", async () => {
  role = "client_user";
  session = makeAdmin({ responsible_people: { many: [{ id: personId }] } });
  admin = makeAdmin({
    organisation_checklist_runs: { manyQueue: [
      [{ id: runId }],
      [{ id: runId, organisation_id: workspace }],
    ] },
    organisation_checklist_run_items: { manyQueue: [
      [{ id: runItemId, run_id: runId }],
      [{ id: runItemId, run_id: runId, organisation_id: workspace }],
    ] },
  });
  const response = await checklistRuns.GET(getRequest("checklists/runs"));
  assert.equal(response.status, 200);
  const peopleQuery = session.calls.find((call) => call.table === "responsible_people");
  assert.ok(peopleQuery.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
  assert.ok(peopleQuery.filters.some(([, column, value]) =>
    column === "profile_id" && value === actor));
  assert.equal(admin.calls.some((call) => call.table === "responsible_people"), false);
  const result = await response.json();
  assert.deepEqual(result.runs.map(({ id }) => id), [runId]);
  assert.equal(result.workspaceId, workspace);
  session = null;
});

test("Checklist completion updates enforce version and Workspace scope", async () => {
  role = "client_administrator";
  const oldItem = {
    id: runItemId, organisation_id: workspace, run_id: runId,
    status: "In Progress", version: 1, client_can_skip: true,
  };
  const updatedItem = { ...oldItem, status: "Completed", version: 2 };
  admin = makeAdmin({
    organisation_checklist_run_items: { singleQueue: [oldItem, updatedItem] },
  });
  const response = await checklistCompletions.PATCH(patchRequest("checklists/completions", {
    runItemId, expectedVersion: 1, status: "Completed",
  }));
  assert.equal(response.status, 200);
  const update = admin.calls.find((call) =>
    call.table === "organisation_checklist_run_items" && call.operation === "update");
  assert.equal(update.payload.updated_by, actor);
  assert.equal(update.payload.version, 2);
  assert.ok(update.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
});

test("Members cannot complete checklist items assigned to another person", async () => {
  role = "client_user";
  admin = makeAdmin({
    organisation_checklist_run_items: {
      single: {
        id: runItemId, organisation_id: workspace, run_id: runId,
        status: "In Progress", version: 1, client_can_skip: true,
        responsible_person_id: "0b777777-7777-4777-8777-777777777777",
      },
    },
  });
  session = makeAdmin({ responsible_people: { many: [] } });
  const response = await checklistCompletions.PATCH(patchRequest("checklists/completions", {
    runItemId, expectedVersion: 1, status: "Completed",
  }));
  assert.equal(response.status, 403);
  assert.equal(admin.calls.some((call) =>
    call.table === "organisation_checklist_run_items" && call.operation === "update"), false);
  assert.equal(admin.calls.some((call) => call.table === "responsible_people"), false);
  session = null;
});

test("Member completion history is limited to items assigned to that member", async () => {
  role = "client_user";
  const item = { id: runItemId, run_id: runId, organisation_id: workspace };
  admin = makeAdmin({
    organisation_checklist_runs: { many: [] },
    organisation_checklist_run_items: { manyQueue: [
      [{ id: runItemId, run_id: runId }],
      [item],
      [item],
    ] },
    organisation_checklist_completions: {
      many: [{ id: "history-a", organisation_id: workspace, run_item_id: runItemId }],
    },
  });
  session = makeAdmin({ responsible_people: { many: [{ id: personId }] } });
  const response = await checklistCompletions.GET(getRequest("checklists/completions"));
  assert.equal(response.status, 200);
  const peopleQuery = session.calls.find((call) => call.table === "responsible_people");
  assert.ok(peopleQuery.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
  assert.ok(peopleQuery.filters.some(([, column, value]) =>
    column === "profile_id" && value === actor));
  assert.equal(admin.calls.some((call) => call.table === "responsible_people"), false);
  const result = await response.json();
  assert.deepEqual(result.completions.map(({ id }) => id), ["history-a"]);
  const completionQuery = admin.calls.find((call) =>
    call.table === "organisation_checklist_completions");
  assert.ok(completionQuery.filters.some(([, column, value]) =>
    column === "organisation_id" && value === workspace));
  assert.ok(completionQuery.filters.some(([, column, value]) =>
    column === "run_item_id" && value.includes(runItemId)));
  session = null;
});

test("Empty checklist completion reads return the complete response shape", async () => {
  role = "client_administrator";
  admin = makeAdmin({
    organisation_checklist_run_items: { many: [] },
  });
  const response = await checklistCompletions.GET(getRequest("checklists/completions"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    items: [],
    completions: [],
    workspaceId: workspace,
  });

  role = "client_user";
  admin = makeAdmin();
  session = makeAdmin({ responsible_people: { many: [] } });
  const memberResponse = await checklistCompletions.GET(
    getRequest("checklists/completions"),
  );
  assert.equal(memberResponse.status, 200);
  assert.deepEqual(await memberResponse.json(), {
    items: [],
    completions: [],
    workspaceId: workspace,
  });
  session = null;
});

test("Members cannot manage checklist templates", async () => {
  role = "client_user";
  authorizationCalls = [];
  admin = makeAdmin();
  const response = await checklistTemplates.POST(postRequest("checklists/templates", {
    name: "Monthly close",
    items: [{ title: "Reconcile", position: 0 }],
  }));
  assert.equal(response.status, 403);
  assert.equal(authorizationCalls[0].managerOnly, true);
  assert.equal(admin.calls.length, 0);
});

test("Workspace people are scoped to active members and Members see only their own linked person", async () => {
  role = "client_administrator";
  admin = makeAdmin();
  session = makeAdmin({
    responsible_people: { many: [{ id: personId, name: "Alex", organisation_id: workspace }] },
  });
  let response = await workPeople.GET(getRequest("work-people"));
  assert.equal(response.status, 200);
  let result = await response.json();
  assert.equal(result.workspaceId, workspace);
  assert.deepEqual(result.people, [{
    id: personId,
    name: "Alex",
    organisation_id: workspace,
  }]);
  let query = session.calls.find((call) => call.table === "responsible_people");
  assert.equal(admin.calls.some((call) => call.table === "responsible_people"), false);
  assert.deepEqual(query.filters.filter(([method]) => method === "eq"), [
    ["eq", "organisation_id", workspace],
    ["eq", "active", true],
  ]);

  role = "client_user";
  admin = makeAdmin();
  session = makeAdmin({ responsible_people: { many: [] } });
  response = await workPeople.GET(getRequest("work-people"));
  assert.equal(response.status, 200);
  query = session.calls.find((call) => call.table === "responsible_people");
  assert.deepEqual(query.filters.filter(([method]) => method === "eq"), [
    ["eq", "organisation_id", workspace],
    ["eq", "active", true],
    ["eq", "profile_id", actor],
  ]);
  session = null;
});

test.after(() => {
  Module._load = originalLoad;
});
