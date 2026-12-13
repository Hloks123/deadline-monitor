/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "true";
process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = "true";
process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED = "false";

const originalLoad = Module._load;
const originalResolve = Module._resolveFilename;
const queries = [];
const organisations = [
  { id: "workspace-a", name: "Workspace A", status: "active" },
  { id: "workspace-b", name: "Workspace B", status: "active" },
];
const notificationRows = {
  "workspace-a": [{
    id: "notice-a", organisation_id: "workspace-a", recipient_id: "user-a",
    task_id: "task-a", kind: "task_reminder", title: "Reminder A",
    message: "Fictional task", created_at: "2026-03-10T09:00:00Z", read_at: null,
  }],
  "workspace-b": [{
    id: "notice-b", organisation_id: "workspace-b", recipient_id: "user-a",
    task_id: "task-b", kind: "task_reminder", title: "Reminder B",
    message: "Fictional task", created_at: "2026-03-10T09:00:00Z", read_at: null,
  }],
};

function createAdminQuery(table) {
  const filters = { table };
  const query = {
    select() { return query; },
    eq(column, value) { filters[column] = value; return query; },
    order() { return query; },
    limit() {
      queries.push(filters);
      return Promise.resolve({ data: notificationRows[filters.organisation_id] ?? [], error: null });
    },
    in(column, values) {
      filters[column] = values;
      queries.push(filters);
      const data = (values ?? []).map((id) => ({
        id,
        title: `Title ${id}`,
        due_date: "2026-03-11",
        status: "accepted",
      }));
      return Promise.resolve({ data, error: null });
    },
  };
  return query;
}

Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) request = path.resolve(__dirname, "..", "..", "..", "..", request.slice(2));
  return originalResolve.call(this, request, parent, isMain, options);
};
Module._load = function (request, parent, isMain) {
  if (request === "next/server") {
    return {
      NextResponse: {
        json(body, options = {}) {
          return new Response(JSON.stringify(body), { status: options.status ?? 200 });
        },
      },
    };
  }
  if (request === "@/lib/auth/workspace") {
    return {
      getWorkspaceAccess: async () => ({
        status: "authorized",
        userId: "user-a",
        memberships: [
          { organisationId: "workspace-a", role: "client_user" },
          { organisationId: "workspace-b", role: "client_administrator" },
        ],
      }),
    };
  }
  if (request === "@/lib/clientWorkspaceAuthorization") {
    return {
      getClientWorkspaceMemberships: (access) => access.memberships.filter(({ role }) =>
        role === "client_user" || role === "client_administrator",
      ),
    };
  }
  if (request === "@/lib/supabase/server") {
    return {
      createClient: async () => ({
        from() {
          return {
            select() { return this; },
            in(column, values) {
              assert.equal(column, "id");
              assert.deepEqual(values, ["workspace-a", "workspace-b"]);
              return Promise.resolve({ data: organisations, error: null });
            },
          };
        },
      }),
    };
  }
  if (request === "@/lib/supabase/admin") {
    return { createAdminClient: () => ({ from: createAdminQuery }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
};

const { GET } = require("./route.ts");

test("global reminder aggregation is restricted to active memberships and the signed-in recipient", async () => {
  const response = await GET();
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.userId, "user-a");
  assert.deepEqual(body.notifications.map(({ organisation_id }) => organisation_id), ["workspace-a", "workspace-b"]);
  assert.deepEqual(body.notifications.map(({ workspace_name }) => workspace_name), ["Workspace A", "Workspace B"]);
  assert.equal(body.complete, true);
  const notificationQueries = queries.filter(({ table }) => table === "organisation_task_notifications");
  assert.equal(notificationQueries.length, 2);
  for (const query of notificationQueries) {
    assert.equal(query.recipient_id, "user-a");
    assert.ok(["workspace-a", "workspace-b"].includes(query.organisation_id));
  }
  assert.ok(!notificationQueries.some(({ organisation_id }) => organisation_id === "workspace-other"));
});
