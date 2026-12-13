/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;
const originalResolve = Module._resolveFilename;
let access;
const queries = [];
const profiles = [
  { id: "manager", display_name: "Workspace Manager", email: "manager@example.test", active: true },
  { id: "member", display_name: "Alex Member", email: "alex@example.test", active: true },
  { id: "invitee", display_name: "Invited Person", email: "invitee@example.test", active: true },
];

function resultFor(table, filters) {
  if (table === "profiles" && filters.id) {
    return profiles.find(({ id }) => id === filters.id) ?? null;
  }
  if (table === "profiles" && filters.in_id) {
    return profiles.filter(({ id }) => filters.in_id.includes(id));
  }
  if (table === "profiles" && filters.or) {
    return profiles.filter(({ id }) => id === "member");
  }
  if (table === "organisations") {
    return [{ id: "workspace-a", name: "Managed Workspace", workspace_type: "company", status: "active" }];
  }
  if (table === "organisation_memberships") {
    return [
      { user_id: "manager", organisation_id: "workspace-a", role: "client_administrator", active: true, created_at: "2026-01-01" },
      { user_id: "member", organisation_id: "workspace-a", role: "client_user", active: true, created_at: "2026-02-01" },
    ];
  }
  if (table === "workspace_invitations") {
    return [{ id: "invitation-a", organisation_id: "workspace-a", invited_user_id: "invitee", role: "client_user", status: "pending", created_at: "2026-03-01" }];
  }
  return [];
}

function queryFor(table) {
  const filters = { table };
  queries.push(filters);
  const query = {
    select() { return query; },
    eq(column, value) { filters[column] = value; return query; },
    neq(column, value) { filters[`neq_${column}`] = value; return query; },
    in(column, values) { filters[`in_${column}`] = values; return query; },
    or(value) { filters.or = value; return query; },
    order() { return query; },
    maybeSingle() { return Promise.resolve({ data: resultFor(table, filters), error: null }); },
    then(resolve, reject) {
      return Promise.resolve({ data: resultFor(table, filters), error: null }).then(resolve, reject);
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
    return { NextResponse: { json: (body, options = {}) => new Response(JSON.stringify(body), { status: options.status ?? 200 }) } };
  }
  if (request === "@/lib/auth/workspace") return { getWorkspaceAccess: async () => access };
  if (request === "@/lib/clientWorkspaceAuthorization") {
    return { getClientWorkspaceMemberships: (value) => value.memberships.filter(({ role }) => ["client_administrator", "client_user"].includes(role)) };
  }
  if (request === "@/lib/supabase/server") return { createClient: async () => ({}) };
  if (request === "@/lib/supabase/admin") return { createAdminClient: () => ({ from: queryFor }) };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
};

const { GET } = require("./route.ts");

test("Global Accounts limits Manager data to Workspaces where the caller is Manager", async () => {
  queries.length = 0;
  access = {
    status: "authorized",
    userId: "manager",
    platformRoles: [],
    memberships: [
      { organisationId: "workspace-a", role: "client_administrator" },
      { organisationId: "workspace-b", role: "client_user" },
    ],
  };
  const response = await GET(new Request("https://example.test/api/client/global-accounts"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.role, "manager");
  assert.deepEqual(body.workspaces.map(({ id }) => id), ["workspace-a"]);
  assert.ok(body.members.some(({ id }) => id === "member"));
  assert.ok(body.invitations.every(({ workspaceId }) => workspaceId === "workspace-a"));
  for (const query of queries.filter(({ table, in_organisation_id }) => table !== "organisations" && in_organisation_id)) {
    assert.deepEqual(query.in_organisation_id, ["workspace-a"]);
  }
});

test("Global Accounts Members receive only their own profile and no management records", async () => {
  queries.length = 0;
  access = {
    status: "authorized",
    userId: "member",
    platformRoles: [],
    memberships: [{ organisationId: "workspace-a", role: "client_user" }],
  };
  const response = await GET(new Request("https://example.test/api/client/global-accounts"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.role, "member");
  assert.equal(body.user.id, "member");
  assert.deepEqual(body.workspaces, []);
  assert.deepEqual(body.members, []);
  assert.deepEqual(body.invitations, []);
  assert.equal(queries.some(({ table }) => table === "organisation_memberships" || table === "workspace_invitations"), false);
});
