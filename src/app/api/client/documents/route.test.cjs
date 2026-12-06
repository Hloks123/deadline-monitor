/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const id = (number) => `00000000-0000-4000-8000-${number.toString(16).padStart(12, "0")}`;
let rows = [];
let scopes = [];
function query() {
  let cursor = "";
  return {
    select() { return this; },
    eq(field, value) { scopes.push([field, value]); return this; },
    order() { return this; },
    gt(_field, value) { cursor = value; return this; },
    async limit(size) { return { data: rows.filter((item) => item.id > cursor).sort((a, b) => a.id.localeCompare(b.id)).slice(0, size), error: null }; },
  };
}
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/admin/authorization") return {
    invalidRequest: () => NextResponse.json({ error: "invalid" }, { status: 400 }),
    safeBackendFailure: () => NextResponse.json({ error: "backend" }, { status: 500 }),
  };
  if (request === "@/lib/documents/server") return {
    requireDocumentWorkspace: async (value) => value === workspace
      ? { workspace, supabase: { from: () => query() } }
      : { response: NextResponse.json({ error: "denied" }, { status: 403 }) },
  };
  if (request === "@/lib/documents/uploadValidation") return require(path.resolve(__dirname, "../../../../lib/documents/uploadValidation.ts"));
  return original.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { GET } = require("./route.ts");
Module._load = original;
function request(cursor = "", target = workspace) {
  return new Request(`http://localhost/api/client/documents?workspace=${target}&kind=audit${cursor ? `&cursor=${cursor}` : ""}`);
}

test("document audit cursor preserves existing events during concurrent inserts", async () => {
  scopes = [];
  rows = Array.from({ length: 205 }, (_, i) => ({ id: id((i + 1) * 2) }));
  const originalIds = rows.map((item) => item.id);
  const first = await (await GET(request())).json();
  rows.push({ id: id(1) }, { id: id(405) });
  const second = await (await GET(request(first.nextCursor))).json();
  const third = await (await GET(request(second.nextCursor))).json();
  const ids = [...first.items, ...second.items, ...third.items].map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(originalIds.every((eventId) => ids.includes(eventId)));
  assert.equal(third.nextCursor, null);
  assert.ok(scopes.every(([field, value]) => field === "organisation_id" && value === workspace));
  assert.equal((await GET(request("", id(2)))).status, 403);
  assert.equal((await GET(request("invalid"))).status, 400);
});
