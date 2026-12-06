/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");

const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "server-only") return {};
  return load.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
};
const { recoverAbandonedDocumentUploads } = require("./uploadRecovery.ts");
const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const lease = "41f4b39b-32f7-4905-8b05-4d7f0b5fe541";
const version = "14bc34f7-83a3-4f3d-b8a8-e0b8310ff75b";

function client(path = `${workspace}/${version}`) {
  const removed = [];
  const acknowledged = [];
  return {
    removed, acknowledged,
    async rpc(name, args) {
      if (name === "list_workspace_document_upload_cleanup") return { data: [{ attempt_lease: lease }], error: null };
      if (name === "claim_workspace_document_upload_cleanup") return { data: path, error: null };
      if (name === "ack_workspace_document_upload_recovery") {
        acknowledged.push(args.attempt_lease);
        return { data: true, error: null };
      }
      throw new Error("Unexpected RPC");
    },
    storage: { from: () => ({ remove: async (paths) => { removed.push(...paths); return { error: null }; } }) },
  };
}

test("rechecks persistent attempts on repeated recovery and acknowledges only after deletion", async () => {
  const admin = client();
  assert.equal(await recoverAbandonedDocumentUploads(admin, workspace, lease), "ok");
  assert.equal(await recoverAbandonedDocumentUploads(admin, workspace, lease), "ok");
  assert.deepEqual(admin.removed, [`${workspace}/${version}`, `${workspace}/${version}`]);
  assert.deepEqual(admin.acknowledged, [lease, lease]);
});

test("does not delete paths outside the authorized Workspace or a skipped claim", async () => {
  const wrongWorkspace = client(`41f4b39b-32f7-4905-8b05-4d7f0b5fe541/${version}`);
  assert.equal(await recoverAbandonedDocumentUploads(wrongWorkspace, workspace, lease), "failed");
  assert.deepEqual(wrongWorkspace.removed, []);
  const finalized = client(null);
  assert.equal(await recoverAbandonedDocumentUploads(finalized, workspace, lease), "ok");
  assert.deepEqual(finalized.removed, []);
});

test("leaves failed cleanup unacknowledged for retry", async () => {
  const admin = client();
  admin.storage.from = () => ({ remove: async () => ({ error: { message: "failed" } }) });
  assert.equal(await recoverAbandonedDocumentUploads(admin, workspace, lease), "failed");
  assert.deepEqual(admin.acknowledged, []);
});
