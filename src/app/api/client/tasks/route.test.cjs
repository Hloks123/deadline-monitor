/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const otherWorkspace = "39c6786d-9b20-438f-8e64-a079682a0648";
const actor = "0b111111-1111-4111-8111-111111111111";
const assignee = "0b222222-2222-4222-8222-222222222222";
const taskId = "0b333333-3333-4333-8333-333333333333";
let role = "client_user";
let currentUser = actor;
let adminCalls = 0;
let adminAvailable = true;
let reads = [];
const taskRows = [
  { id: taskId, organisation_id: workspace, created_by: actor, assigned_to: assignee },
  { id: "another", organisation_id: workspace, created_by: "someone-else", assigned_to: "other-member" },
  { id: "elsewhere", organisation_id: otherWorkspace, created_by: actor, assigned_to: assignee },
];
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/admin/authorization") return {
    adminServiceUnavailable: () => NextResponse.json({ error: "unavailable" }, { status: 503 }),
    invalidRequest: (message) => NextResponse.json({ error: message }, { status: 400 }),
    isRecord: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    readJson: (request) => request.json(), requireSameOrigin: () => null,
    safeBackendFailure: () => NextResponse.json({ error: "backend" }, { status: 500 }),
  };
  if (request === "@/lib/auth/workspace") return {
    getWorkspaceAccess: async () => ({ status: "authorized", userId: currentUser, platformRoles: [], memberships: [{ organisationId: workspace, role }] }),
  };
  if (request === "@/lib/clientWorkspaceAuthorization") return {
    getClientWorkspaceMemberships: (access) => access.memberships,
  };
  if (request === "@/lib/supabase/server") return { createClient: async () => ({
    from: (table) => {
      const state = { table, workspace: "", participants: "" };
      const query = {
        select: () => query,
        eq: (column, value) => { if (column === "organisation_id") state.workspace = value; return query; },
        or: (value) => { state.participants = value; return query; },
        order: async () => {
          reads.push(state);
          const expected = `created_by.eq.${currentUser},assigned_to.eq.${currentUser}`;
          return { data: taskRows.filter((task) => task.organisation_id === state.workspace &&
            state.participants === expected && (task.created_by === currentUser || task.assigned_to === currentUser)), error: null };
        },
      };
      return query;
    },
  }) };
  if (request === "@/lib/supabase/admin") return { createAdminClient: () => {
    adminCalls++;
    if (!adminAvailable) return null;
    return { from: () => {
      const query = {
        select: () => query, eq: () => query,
        maybeSingle: async () => ({ data: { id: taskId, created_by: actor, assigned_to: assignee, status: "pending_acceptance", updated_at: "2026-01-01T00:00:00.000Z" }, error: null }),
      };
      return query;
    } };
  } };
  return original.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { GET, POST, PATCH } = require("./route.ts");
Module._load = original;

function request(body, id = workspace) {
  return new Request(`http://localhost/api/client/tasks?workspace=${id}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

test("Members cannot assign tasks or select another Workspace", async () => {
  role = "client_user"; adminCalls = 0;
  const body = { title: "Fictional task", assignedTo: [assignee], dueDate: "2027-01-01", priority: "medium" };
  assert.equal((await POST(request(body))).status, 403);
  assert.equal((await POST(request(body, otherWorkspace))).status, 403);
  assert.equal(adminCalls, 0);
});

test("Members cannot reassign even tasks they created", async () => {
  role = "client_user";
  const response = await PATCH(request({ taskId, expectedUpdatedAt: "2026-01-01T00:00:00.000Z", action: "reassign", assignedTo: assignee }));
  assert.equal(response.status, 403);
});

test("a Workspace Manager passes the assignment permission gate", async () => {
  role = "client_administrator"; adminAvailable = false;
  try {
    const response = await POST(request({ title: "Fictional task", assignedTo: [assignee], dueDate: "2027-01-01", priority: "medium" }));
    assert.equal(response.status, 503);
  } finally { adminAvailable = true; }
});

test("private task reads are scoped to the Workspace and authenticated participant", async () => {
  for (const [user, expected] of [[actor, [taskId]], [assignee, [taskId]], ["other-member", ["another"]], ["unrelated", []]]) {
    currentUser = user; reads = [];
    const response = await GET(new Request(`http://localhost/api/client/tasks?workspace=${workspace}`));
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).tasks.map((task) => task.id), expected);
    assert.equal(reads[0].workspace, workspace);
    assert.equal(reads[0].participants, `created_by.eq.${user},assigned_to.eq.${user}`);
  }
  currentUser = actor;
  assert.equal((await GET(new Request(`http://localhost/api/client/tasks?workspace=${otherWorkspace}`))).status, 403);
});
