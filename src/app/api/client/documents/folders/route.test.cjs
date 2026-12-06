/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const folderId = "0b111111-1111-4111-8111-111111111111";
let failure = null;
let calls = [];
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/admin/authorization") return {
    invalidRequest: (message) => NextResponse.json({ error: message }, { status: 400 }),
    isRecord: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    readJson: (request) => request.json(), requireSameOrigin: () => null,
    safeBackendFailure: () => NextResponse.json({ error: "backend" }, { status: 500 }),
  };
  if (request === "@/lib/documents/server") return {
    requireDocumentWorkspace: async (id) => id !== workspace
      ? { response: NextResponse.json({ error: "Workspace access denied." }, { status: 403 }) }
      : { supabase: { rpc: async (name, args) => { calls.push({ name, args }); return { error: failure }; } } },
  };
  return original.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { PATCH } = require("./route.ts");
Module._load = original;

function request(operation, targetWorkspace = workspace) {
  return new Request("http://localhost/api/client/documents/folders", {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace: targetWorkspace, folderId, operation, name: null, parentId: null }),
  });
}

test("folder delete and restore use the authenticated Workspace RPC", async () => {
  calls = []; failure = null;
  for (const operation of ["archive", "restore"]) {
    assert.equal((await PATCH(request(operation))).status, 200);
    assert.equal(calls.at(-1).name, "update_workspace_document_folder");
    assert.equal(calls.at(-1).args.target_workspace, workspace);
    assert.equal(calls.at(-1).args.target_folder, folderId);
    assert.equal(calls.at(-1).args.operation, operation);
  }
  assert.equal((await PATCH(request("archive", "39c6786d-9b20-438f-8e64-a079682a0648"))).status, 403);
  assert.equal(calls.length, 2);
});

test("restore conflicts and unavailable deletion roots have actionable errors", async () => {
  failure = { code: "23505" };
  let response = await PATCH(request("restore"));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /name or template/);
  failure = { code: "22023" };
  response = await PATCH(request("restore"));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /originally deleted parent/);
  failure = null;
});
