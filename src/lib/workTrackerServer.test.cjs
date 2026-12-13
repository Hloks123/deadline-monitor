/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const actor = "0b111111-1111-4111-8111-111111111111";
const originalFlag = process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED;
let role = "client_user";
let clientCreations = 0;
let adminClient = { from: () => ({}) };
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "server-only") return {};
  if (request === "@/lib/admin/authorization") return {
    adminServiceUnavailable: () => new Response(null, { status: 503 }),
    isRecord: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    invalidRequest: (message) => Response.json({ error: message }, { status: 400 }),
    readJson: (request) => request.json(),
    requireSameOrigin: () => null,
    safeBackendFailure: () => Response.json({ error: "failed" }, { status: 500 }),
  };
  if (request === "@/lib/auth/workspace") return {
    getWorkspaceAccess: async () => ({
      status: "authorized",
      userId: actor,
      displayName: "Workspace user",
      platformRoles: [],
      memberships: [{ organisationId: workspace, role, isPrimary: true, jobTitle: "" }],
      defaultWorkspace: "client",
    }),
  };
  if (request === "@/lib/clientWorkspaceAuthorization") return {
    getClientWorkspaceMemberships: (access) => access.memberships,
  };
  if (request === "@/lib/supabase/admin") return {
    createAdminClient: () => adminClient,
  };
  if (request === "@/lib/supabase/server") return {
    createClient: async () => {
      clientCreations += 1;
      return {};
    },
  };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const workTrackerServer = require("./workTrackerServer.ts");
Module._load = originalLoad;

test("server Work Tracker API is disabled before any database client is created", async () => {
  delete process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED;
  clientCreations = 0;
  const result = await workTrackerServer.authorizeWorkTracker(
    new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`),
  );
  assert.equal(result.response.status, 503);
  assert.equal(clientCreations, 0);
});

test("server Work Tracker accepts authorized members but reserves creation for Workspace managers", async () => {
  process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED = "true";
  role = "client_user";
  const request = new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`);
  const readResult = await workTrackerServer.authorizeWorkTracker(request);
  assert.equal("context" in readResult, true);
  const createResult = await workTrackerServer.authorizeWorkTracker(request, {}, { managerOnly: true });
  assert.equal(createResult.response.status, 403);
  role = "client_administrator";
  const managerResult = await workTrackerServer.authorizeWorkTracker(request, {}, { managerOnly: true });
  assert.equal("context" in managerResult, true);
});

test("Work Tracker mutation authorization checks required schema before returning a writable context", async () => {
  process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED = "true";
  role = "client_administrator";
  const queriedTables = [];
  adminClient = {
    from(table) {
      return {
        select(column) {
          return {
            limit: async (count) => {
              queriedTables.push([table, column, count]);
              return {
                error: table === "organisation_work_tracker_action_documents"
                  ? { code: "PGRST205" }
                  : null,
              };
            },
          };
        },
      };
    },
  };
  const result = await workTrackerServer.authorizeWorkTracker(
    new Request(`http://localhost/api/client/work-tracker?workspace=${workspace}`, { method: "POST" }),
    {},
    { mutation: true },
  );
  assert.equal(result.response.status, 503);
  assert.equal((await result.response.json()).code, "WORK_TRACKER_SCHEMA_UNAVAILABLE");
  assert.deepEqual(queriedTables.map(([table]) => table), [
    "organisation_work_trackers",
    "organisation_work_tracker_action_documents",
    "organisation_work_tracker_events",
  ]);
  adminClient = { from: () => ({}) };
});

test("missing Work Tracker relations return a safe migration-readiness response", async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    const response = workTrackerServer.workTrackerFailure(
      { code: "PGRST205" },
      "action document links",
    );
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.code, "WORK_TRACKER_SCHEMA_UNAVAILABLE");
    assert.equal(body.schemaReady, false);
    assert.match(body.error, /20261215100000_work_tracker_template_and_document_links\.sql/);
  } finally {
    console.error = originalError;
  }
});

test("Work Tracker target times must be real 24-hour times", () => {
  assert.equal(workTrackerServer.isWorkTrackerTime("09:05"), true);
  assert.equal(workTrackerServer.isWorkTrackerTime("09:05:00"), true);
  assert.equal(workTrackerServer.isWorkTrackerTime("23:59:59"), true);
  assert.equal(workTrackerServer.isWorkTrackerTime("23:59"), true);
  assert.equal(workTrackerServer.isWorkTrackerTime("24:00"), false);
  assert.equal(workTrackerServer.isWorkTrackerTime("12:60"), false);
  assert.equal(workTrackerServer.isWorkTrackerTime("12:00:60"), false);
  assert.equal(workTrackerServer.isWorkTrackerTime("9:05"), false);
});

test("Work Tracker pagination includes rows beyond the database page size", async () => {
  const rows = Array.from({ length: 501 }, (_, index) => index);
  const offsets = [];
  const result = await workTrackerServer.loadAllWorkTrackerRows({
    range: async (from, to) => {
      offsets.push([from, to]);
      return { data: rows.slice(from, to + 1), error: null };
    },
  });
  assert.deepEqual(result.data, rows);
  assert.deepEqual(offsets, [[0, 499], [500, 999]]);
});

test.after(() => {
  Module._load = originalLoad;
  if (originalFlag === undefined) delete process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED;
  else process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED = originalFlag;
});
