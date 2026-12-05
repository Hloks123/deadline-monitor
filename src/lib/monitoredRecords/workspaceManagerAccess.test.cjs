/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) request = path.resolve(__dirname, "../..", `${request.slice(2)}.ts`);
  return originalResolve.call(this, request, parent, isMain, options);
};
require.extensions[".ts"] = (module, filename) => {
  const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  module._compile(output, filename);
};

const A = "65648708-cf21-4de2-855f-814256f58e88";
const B = "0b8d2f4e-1111-4222-8333-944455556666";
let access;
let queries;
let writes;
let auditRows = [];
let teamWrites = [];
const RECORD = "e2000000-0000-4000-8000-000000000001";
let record;
const supabase = {
  from(table) {
    queries.push(table);
    let update;
    let insert;
    const filters = {};
    const query = {
      select: () => query,
      eq: (field, value) => { filters[field] = value; return query; },
      is: () => query,
      order: () => query,
      limit: () => query,
      insert: (value) => { insert = value; return query; },
      update: (value) => { update = value; return query; },
      single: async () => {
        writes.push({ kind: "insert", table, values: insert });
        record = { id: RECORD, version: 1, ...insert };
        return { data: record, error: null };
      },
      maybeSingle: async () => {
        if (table === "organisations") return { data: { id: filters.id, name: "Workspace" }, error: null };
        if (update) {
          writes.push({ kind: "update", table, filters: { ...filters }, values: update });
          if (!record || record.id !== filters.id || record.organisation_id !== filters.organisation_id || record.version !== filters.version) {
            return { data: null, error: null };
          }
          record = { ...record, ...update, version: record.version + 1 };
          return { data: record, error: null };
        }
        return { data: record?.id === filters.id && record.organisation_id === filters.organisation_id ? { id: record.id } : null, error: null };
      },
      then: (resolve, reject) => Promise.resolve({
        data: table === "organisation_audit_events" ? auditRows : [],
        error: null,
      }).then(resolve, reject),
    };
    return query;
  },
};
const adminClient = {
  from(table) {
    let inserted;
    const query = {
      select: () => query,
      eq: () => query,
      insert: (value) => { inserted = value; teamWrites.push(value); return query; },
      maybeSingle: async () => ({
        data: table === "profiles"
          ? { id: "other-user", display_name: "Test", email: "", active: true }
          : inserted ? { id: "membership", role: inserted.role, active: true } : null,
        error: null,
      }),
    };
    return query;
  },
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "server-only") return {};
  if (request === "next/server") return { NextResponse: { json: (body, init) => Response.json(body, init) } };
  if (request === "@/lib/auth/workspace") return { getWorkspaceAccess: async () => access };
  if (request === "@/lib/supabase/server") return { createClient: async () => supabase };
  if (request === "@/lib/supabase/admin") return { createAdminClient: () => adminClient };
  if (request === "@/lib/admin/audit") return { recordWorkspaceAdminAudit: async () => ({ ok: true }) };
  if (request === "@/lib/workspaceCapacity") return {
    getWorkspaceUsage: async () => ({ activeUsers: 1, limit: 5 }),
  };
  if (request === "@/lib/admin/authorization") return {
    adminServiceUnavailable: () => new Response(null, { status: 503 }),
    safeBackendFailure: () => new Response(null, { status: 503 }),
    invalidRequest: (error) => Response.json({ error }, { status: 400 }),
    isRecord: (value) => !!value && typeof value === "object" && !Array.isArray(value),
    readJson: (requestValue) => requestValue.json(),
    requireSameOrigin: () => null,
  };
  return originalLoad.call(this, request, parent, isMain);
};

const { authoriseOrganisationRecordAccess } = require("./server.ts");
const { POST } = require("../../app/api/organisations/[organisationId]/monitored-records/route.ts");
const { PATCH } = require("../../app/api/organisations/[organisationId]/monitored-records/[recordId]/route.ts");
const { GET: getHistory } = require("../../app/api/organisations/[organisationId]/monitored-records/[recordId]/history/route.ts");
const { GET: getContacts } = require("../../app/api/organisations/[organisationId]/monitored-records/contacts/route.ts");
const { POST: addTeamMember } = require("../../app/api/client/team/route.ts");
const membership = (organisationId, role) => ({ organisationId, role, isPrimary: role === "client_administrator", jobTitle: "" });
function authorized(memberships, platformRoles = []) {
  return { status: "authorized", memberships, platformRoles, userId: "user", displayName: "User" };
}

test("the server independently authorises an exact assigned Workspace", async () => {
  access = authorized([membership(A, "client_administrator")]);
  queries = [];
  const assigned = await authoriseOrganisationRecordAccess(A);
  assert.equal(assigned.ok, true);
  assert.deepEqual(queries, ["organisations"]);

  queries = [];
  const unrelated = await authoriseOrganisationRecordAccess(B);
  assert.equal(unrelated.ok, false);
  assert.equal(unrelated.response.status, 403);
  assert.deepEqual(queries, []);
});

test("a platform Administrator without Workspace membership is denied", async () => {
  access = authorized([], ["administrator"]);
  queries = [];
  const result = await authoriseOrganisationRecordAccess(A);
  assert.equal(result.ok, false);
  assert.equal(result.response.status, 403);
  assert.deepEqual(queries, []);
});

test("unauthenticated or inactive users cannot reach a Workspace", async () => {
  for (const status of ["unauthenticated", "profile_inactive", "no_membership"]) {
    access = { status };
    queries = [];
    const result = await authoriseOrganisationRecordAccess(A);
    assert.equal(result.ok, false, status);
    assert.equal(result.response.status, status === "unauthenticated" ? 401 : 403);
    assert.deepEqual(queries, []);
  }
});

for (const role of ["client_administrator", "client_user"]) {
test(`${role} create, edit, renewal and history use the real scoped handlers`, async () => {
  access = authorized([membership(A, role)]);
  queries = [];
  writes = [];
  record = null;
  const create = await POST(new Request("http://localhost/api/records", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Certificate", category: "COIDA", category2: "Certificate",
      expiryDate: "2030-01-01", status: "Current", risk: "Low", escalationLevel: "Normal",
    }),
  }), { params: Promise.resolve({ organisationId: A }) });
  assert.equal(create.status, 201);
  assert.equal(writes[0].values.organisation_id, A);

  for (const [version, changes] of [
    [1, { name: "Edited certificate" }],
    [2, { expiryDate: "2031-01-01", status: "Current" }],
  ]) {
    const result = await PATCH(new Request("http://localhost/api/records", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ version, changes }),
    }), { params: Promise.resolve({ organisationId: A, recordId: RECORD }) });
    assert.equal(result.status, 200);
  }
  assert.equal(record.name, "Edited certificate");
  assert.equal(record.expiry_date, "2031-01-01");
  for (const write of writes.slice(1)) {
    assert.equal(write.filters.organisation_id, A);
    assert.equal(write.filters.id, RECORD);
  }
  auditRows = [{
    id: "event-a", record_id: RECORD, record_name: "Certificate",
    actor_label: "User", action: "Monitored record updated", field: "record",
    previous_value: "{}", new_value: "{}", occurred_at: "2026-12-02T00:00:00Z",
  }];
  const history = await getHistory(new Request("http://localhost/history?scope=audit"), {
    params: Promise.resolve({ organisationId: A, recordId: RECORD }),
  });
  assert.equal(history.status, 200);
  assert.equal((await history.json()).events.length, 1);
  const contacts = await getContacts(new Request("http://localhost/contacts"), {
    params: Promise.resolve({ organisationId: A }),
  });
  assert.equal(contacts.status, 200);
});
}

test("real mutation handlers reject cross-Workspace and Administrator-only requests before writing", async () => {
  for (const [organisationId, currentAccess] of [
    [B, authorized([membership(A, "client_administrator")])],
    [B, authorized([membership(A, "client_user")])],
    [A, authorized([], ["administrator"])],
  ]) {
    access = currentAccess;
    queries = [];
    writes = [];
    const create = await POST(new Request("http://localhost/api/records", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    }), { params: Promise.resolve({ organisationId }) });
    const edit = await PATCH(new Request("http://localhost/api/records", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: 1, changes: { expiryDate: "2032-01-01" } }),
    }), { params: Promise.resolve({ organisationId, recordId: RECORD }) });
    const history = await getHistory(new Request("http://localhost/history?scope=audit"), {
      params: Promise.resolve({ organisationId, recordId: RECORD }),
    });

    const contacts = await getContacts(new Request("http://localhost/contacts"), {
      params: Promise.resolve({ organisationId }),
    });
    assert.equal(create.status, 403);
    assert.equal(edit.status, 403);
    assert.equal(history.status, 403);
    assert.equal(contacts.status, 403);
    assert.deepEqual(writes, []);
    assert.deepEqual(queries, []);
  }
});

test("Team access remains Manager-only while the Manager can add a member", async () => {
  for (const [role, status] of [["client_user", 403], ["client_administrator", 201]]) {
    access = authorized([membership(A, role)]);
    teamWrites = [];
    const result = await addTeamMember(new Request("http://localhost/api/client/team", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "other-user", role: "client_user" }),
    }));
    assert.equal(result.status, status);
    assert.equal(teamWrites.length, status === 201 ? 1 : 0);
    if (teamWrites.length) assert.equal(teamWrites[0].organisation_id, A);
  }
});

test("Team governance uses the exact selected Manager membership, including non-primary and multi-Workspace Managers", async () => {
  const nonPrimaryManager = { ...membership(A, "client_administrator"), isPrimary: false };
  access = authorized([nonPrimaryManager, membership(B, "client_user")]);
  for (const [query, status] of [
    [`?workspace=${A}`, 201],
    [`?workspace=${B}`, 403],
    ["?workspace=0b8d2f4e-1111-4222-8333-944455556667", 403],
    ["", 403],
  ]) {
    queries = [];
    teamWrites = [];
    const result = await addTeamMember(new Request(`http://localhost/api/client/team${query}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "other-user", role: "client_user" }),
    }));
    assert.equal(result.status, status, query);
    assert.equal(teamWrites.length, status === 201 ? 1 : 0);
    if (teamWrites.length) assert.equal(teamWrites[0].organisation_id, A);
  }
});
