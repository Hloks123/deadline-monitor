/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const record = "01234567-1111-4111-8111-111111111111";
let operations = [];
let backendError = null;
let recordAccessAllowed = true;
const row = { id: "00000000-0000-4000-8000-000000000001", record_id: record, record_name: "Fictional record", actor_label: "Member",
  action: "updated", field: "status", previous_value: '{"status":"Current"}',
  new_value: '{"status":"Expired"}', occurred_at: "2026-01-01T10:00:00Z" };
let rows = [row];
function chain() {
  let cursor = "";
  return {
    select(...args) { operations.push(["select", ...args]); return this; },
    eq(...args) { operations.push(["eq", ...args]); return this; },
    is(...args) { operations.push(["is", ...args]); return this; },
    order(...args) { operations.push(["order", ...args]); return this; },
    gt(_field, value) { cursor = value; return this; },
    async limit(size) { return { data: rows.filter((item) => item.id > cursor).sort((a, b) => a.id.localeCompare(b.id)).slice(0, size), error: backendError }; },
  };
}
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/admin/authorization") return {
    invalidRequest: () => NextResponse.json({ error: "invalid" }, { status: 400 }),
    safeBackendFailure: () => NextResponse.json({ error: "backend" }, { status: 500 }),
  };
  if (request === "@/lib/documents/server") return {
    requireDocumentWorkspace: async (id) => id === workspace
      ? { workspace }
      : { response: NextResponse.json({ error: "denied" }, { status: 403 }) },
  };
  if (request === "@/lib/monitoredRecords/server") return {
    authoriseOrganisationRecordAccess: async (id) => recordAccessAllowed
      ? { ok: true, organisation: { id }, supabase: { from: (table) => { operations.push(["from", table]); return chain(); } } }
      : { ok: false, response: NextResponse.json({ error: "denied" }, { status: 403 }) },
  };
  if (request === "@/lib/documents/uploadValidation") return require(path.resolve(__dirname, "../../../../lib/documents/uploadValidation.ts"));
  if (request === "@/lib/monitoredRecords/auditHistory") return require(path.resolve(__dirname, "../../../../lib/monitoredRecords/auditHistory.ts"));
  return original.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { GET } = require("./route.ts");
Module._load = original;

function request(id = workspace, cursor = "") {
  return new Request(`http://localhost/api/client/audit-history?workspace=${id}${cursor ? `&cursor=${cursor}` : ""}`);
}

test("record audit checks both permissions and scopes active records before mapping approved fields", async () => {
  operations = []; backendError = null; recordAccessAllowed = true; rows = [row];
  const response = await GET(request());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.nextCursor, null);
  assert.equal(body.events[0].recordName, "Fictional record");
  assert.deepEqual(body.events[0].changes.map((change) => change.label), ["Status"]);
  assert.ok(operations.some((op) => op[0] === "eq" && op[1] === "organisation_id" && op[2] === workspace));
  assert.ok(operations.some((op) => op[0] === "eq" && op[1] === "organisation_records.organisation_id" && op[2] === workspace));
  assert.ok(operations.some((op) => op[0] === "is" && op[1] === "organisation_records.deleted_at" && op[2] === null));
});

test("audit rejects foreign Workspaces, record permission failures and backend errors", async () => {
  operations = []; recordAccessAllowed = true;
  assert.equal((await GET(request("39c6786d-9b20-438f-8e64-a079682a0648"))).status, 403);
  assert.equal(operations.length, 0);
  recordAccessAllowed = false;
  assert.equal((await GET(request())).status, 403);
  assert.equal(operations.length, 0);
  recordAccessAllowed = true; backendError = { message: "failed" };
  assert.equal((await GET(request())).status, 500);
  assert.equal((await GET(request(workspace, "invalid"))).status, 400);
  assert.equal((await GET(new Request(`http://localhost/api/client/audit-history?workspace=${workspace}&offset=1`))).status, 400);
});

test("cursor pagination keeps existing events exactly once across concurrent inserts", async () => {
  backendError = null; recordAccessAllowed = true;
  const id = (number) => `00000000-0000-4000-8000-${number.toString(16).padStart(12, "0")}`;
  rows = Array.from({ length: 205 }, (_, i) => ({ ...row, id: id((i + 1) * 2) }));
  const originalIds = rows.map((item) => item.id);
  const first = await (await GET(request())).json();
  rows.push({ ...row, id: id(1) }, { ...row, id: id(405) });
  const second = await (await GET(request(workspace, first.nextCursor))).json();
  const third = await (await GET(request(workspace, second.nextCursor))).json();
  const ids = [...first.events, ...second.events, ...third.events].map((event) => event.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(originalIds.every((eventId) => ids.includes(eventId)));
  assert.equal(third.nextCursor, null);
});
