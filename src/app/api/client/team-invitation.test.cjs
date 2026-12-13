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
let inviteCalls;
const managerAccess = {
  status: "authorized",
  userId: "manager-id",
  platformRoles: [],
  memberships: [{ organisationId: "workspace-a", role: "client_administrator" }],
};

function adminQuery(table) {
  let filters = {};
  const query = {
    select() { return query; },
    eq(column, value) { filters[column] = value; return query; },
    ilike(column, value) { filters[column] = value; return query; },
    maybeSingle() {
      if (table === "profiles" && filters.id === "invitee-id") {
        return Promise.resolve({ data: { id: "invitee-id", display_name: "New User", email: "new@example.test", active: true }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
    then(resolve, reject) {
      const data = table === "workspace_invitations" ? [] : [];
      return Promise.resolve({ data, count: 0, error: null }).then(resolve, reject);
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
  if (request === "@/lib/admin/authorization") {
    return {
      adminServiceUnavailable: () => Response.json({ error: "No admin client." }, { status: 503 }),
      invalidRequest: (message) => Response.json({ error: message }, { status: 400 }),
      isRecord: (value) => typeof value === "object" && value !== null && !Array.isArray(value),
      readJson: (request) => request.json(),
      requireSameOrigin: () => null,
      safeBackendFailure: () => Response.json({ error: "Backend failure." }, { status: 500 }),
    };
  }
  if (request === "@/lib/admin/audit") return { recordWorkspaceAdminAudit: async () => ({ ok: true }) };
  if (request === "@/lib/auth/workspace") return { getWorkspaceAccess: async () => access };
  if (request === "@/lib/supabase/server") {
    return {
      createClient: async () => ({
        from() {
          return {
            select() { return this; },
            eq() { return this; },
            maybeSingle() { return Promise.resolve({ data: { id: "workspace-a" }, error: null }); },
          };
        },
        rpc: async () => ({ data: "invitation-id", error: null }),
      }),
    };
  }
  if (request === "@/lib/supabase/admin") {
    return {
      createAdminClient: () => ({
        from: adminQuery,
        auth: { admin: { inviteUserByEmail: async (...args) => { inviteCalls.push(args); return { data: { user: { id: "invitee-id" } }, error: null }; } } },
      }),
    };
  }
  if (request === "@/lib/workspaceCapacity") return { getWorkspaceUsage: async () => ({ activeUsers: 1, limit: 10 }) };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
};

const { POST } = require("./team/route.ts");

test("Member cannot send invitations through the Workspace API", async () => {
  inviteCalls = [];
  access = { ...managerAccess, memberships: [{ organisationId: "workspace-a", role: "client_user" }] };
  const response = await POST(new Request("https://example.test/api/client/team?workspace=workspace-a", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "new@example.test", name: "New User", role: "client_user" }),
  }));
  assert.equal(response.status, 403);
  assert.equal(inviteCalls.length, 0);
});

test("Manager invitations use secure account activation and remain pending", async () => {
  const previousSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.NEXT_PUBLIC_SITE_URL = "https://development.example.test";
  inviteCalls = [];
  access = managerAccess;
  try {
    const response = await POST(new Request("https://example.test/api/client/team?workspace=workspace-a", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "new@example.test", name: "New User", role: "client_user" }),
    }));
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.status, "invited");
    assert.equal(inviteCalls.length, 1);
    assert.equal(inviteCalls[0][0], "new@example.test");
    assert.equal(inviteCalls[0][1].data.display_name, "New User");
    assert.equal(inviteCalls[0][1].redirectTo, "https://development.example.test/auth/callback?next=/update-password");
  } finally {
    if (previousSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = previousSiteUrl;
  }
});
