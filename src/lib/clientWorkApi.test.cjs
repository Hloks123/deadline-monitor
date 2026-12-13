/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const featureFlag = "NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED";
const previousFeatureFlag = process.env[featureFlag];
process.env[featureFlag] = "true";
const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const otherWorkspace = "39c6786d-9b20-438f-8e64-a079682a0648";
const userId = "0b111111-1111-4111-8111-111111111111";
let access = {
  status: "authorized",
  userId,
  platformRoles: [],
  memberships: [
    { organisationId: workspace, role: "client_administrator" },
  ],
};
let createClientCalls = 0;
let createAdminCalls = 0;
const adminClient = {};
const originalLoad = Module._load;

Module._load = function (request, parent, isMain) {
  if (request === "server-only") return {};
  if (request === "@/lib/admin/authorization") return {
    adminServiceUnavailable: () => NextResponse.json({ error: "unavailable" }, { status: 503 }),
    invalidRequest: (message) => NextResponse.json({ error: message }, { status: 400 }),
    isRecord: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    readJson: async (request) => request.json(),
    safeBackendFailure: () => NextResponse.json({ error: "backend" }, { status: 500 }),
  };
  if (request === "@/lib/auth/workspace") return {
    getWorkspaceAccess: async () => access,
  };
  if (request === "@/lib/clientWorkspaceAuthorization") return {
    getClientWorkspaceMemberships: (current) =>
      current.status === "authorized"
        ? current.memberships.filter(({ role }) =>
            role === "client_administrator" || role === "client_user")
        : [],
  };
  if (request === "@/lib/supabase/admin") return {
    createAdminClient: () => {
      createAdminCalls++;
      return adminClient;
    },
  };
  if (request === "@/lib/supabase/server") return {
    createClient: async () => {
      createClientCalls++;
      return {};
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
const apiPath = path.join(__dirname, "clientWorkApi.ts");
const { authorizeClientWork, readWorkspaceSelection } = require(apiPath);
Module._load = originalLoad;

function request(url) {
  return new Request(url);
}

test("server-backed work APIs stay disabled unless explicitly enabled", async () => {
  process.env[featureFlag] = "false";
  createClientCalls = 0;
  const result = await authorizeClientWork(
    request(`http://localhost/api/client/recurring-tasks?workspace=${workspace}`),
  );
  assert.equal("response" in result, true);
  assert.equal(result.response.status, 503);
  assert.equal(createClientCalls, 0);
  process.env[featureFlag] = "true";
});

test("Workspace selection is required and never inferred", async () => {
  createClientCalls = 0;
  const result = await authorizeClientWork(request("http://localhost/api/client/recurring-tasks"));
  assert.equal("response" in result, true);
  assert.equal(result.response.status, 400);
  assert.equal(createClientCalls, 0);
});

test("conflicting query and body Workspace IDs are rejected", () => {
  const selection = readWorkspaceSelection(
    request(`http://localhost/api/client/recurring-tasks?workspace=${workspace}`),
    { workspace: otherWorkspace },
  );
  assert.equal("response" in selection, true);
  assert.equal(selection.response.status, 400);
});

test("a member cannot use another organisation ID", async () => {
  access = {
    ...access,
    memberships: [{ organisationId: workspace, role: "client_user" }],
  };
  createAdminCalls = 0;
  const result = await authorizeClientWork(
    request(`http://localhost/api/client/recurring-tasks?workspace=${otherWorkspace}`),
  );
  assert.equal("response" in result, true);
  assert.equal(result.response.status, 403);
  assert.equal(createAdminCalls, 0);
});

test("Manager-only operations reject Members before creating the admin client", async () => {
  access = {
    ...access,
    memberships: [{ organisationId: workspace, role: "client_user" }],
  };
  createAdminCalls = 0;
  const result = await authorizeClientWork(
    request(`http://localhost/api/client/checklists/templates?workspace=${workspace}`),
    { workspace },
    { managerOnly: true },
  );
  assert.equal("response" in result, true);
  assert.equal(result.response.status, 403);
  assert.equal(createAdminCalls, 0);
});

test("an exact active Manager Workspace is authorized", async () => {
  access = {
    ...access,
    memberships: [{ organisationId: workspace, role: "client_administrator" }],
  };
  createAdminCalls = 0;
  const result = await authorizeClientWork(
    request(`http://localhost/api/client/recurring-tasks?workspace=${workspace}`),
    undefined,
    { managerOnly: true },
  );
  assert.equal("context" in result, true);
  assert.equal(result.context.membership.organisationId, workspace);
  assert.equal(result.context.membership.role, "client_administrator");
  assert.equal(result.context.access.userId, userId);
  assert.equal(result.context.admin, adminClient);
  assert.equal(createAdminCalls, 1);
});

test("unauthenticated requests are rejected", async () => {
  access = { status: "unauthenticated" };
  const result = await authorizeClientWork(
    request(`http://localhost/api/client/recurring-tasks?workspace=${workspace}`),
  );
  assert.equal("response" in result, true);
  assert.equal(result.response.status, 401);
});

test.after(() => {
  Module._load = originalLoad;
  if (previousFeatureFlag === undefined) {
    delete process.env[featureFlag];
  } else {
    process.env[featureFlag] = previousFeatureFlag;
  }
});
