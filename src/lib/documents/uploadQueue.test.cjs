/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

global.indexedDB = undefined;
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) request = `${path.resolve(__dirname, "..", "..", request.slice(2))}.ts`;
  return resolveFilename.call(this, request, parent, isMain, options);
};
require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
};
const { listPersistedUploads, savePersistedUpload, savePersistedUploads, replacePersistedUpload, removePersistedUploads } = require("./uploadQueue.ts");

test("durable queue reports unsupported browser storage rather than silently losing files", async () => {
  await assert.rejects(listPersistedUploads("workspace"), /unavailable/);
  await assert.rejects(savePersistedUpload({ id: "upload" }), /unavailable/);
  await assert.rejects(savePersistedUploads([{ id: "first" }, { id: "second" }]), /unavailable/);
  await assert.rejects(replacePersistedUpload("old", { id: "new" }), /unavailable/);
  await assert.rejects(removePersistedUploads(["upload"]), /unavailable/);
});

test("a selected batch is saved in one transaction", async () => {
  const saved = [];
  let transactions = 0;
  const transaction = { objectStore: () => ({ put: (entry) => saved.push(entry.id) }) };
  const database = { transaction: () => { transactions++; queueMicrotask(() => transaction.oncomplete()); return transaction; }, close: () => {} };
  global.indexedDB = { open: () => {
    const request = { result: database };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  try {
    await savePersistedUploads([{ id: "first" }, { id: "second" }]);
    assert.deepEqual(saved, ["first", "second"]);
    assert.equal(transactions, 1);
  } finally { global.indexedDB = undefined; }
});

test("task upload queues are isolated from the Workspace document queue", async () => {
  const entries = [
    { id: "document-upload", workspaceId: "workspace", file: {}, queueNamespace: "" },
    { id: "task-upload", workspaceId: "workspace", file: {}, queueNamespace: "task:one" },
    { id: "other-task-upload", workspaceId: "workspace", file: {}, queueNamespace: "task:two" },
  ];
  const database = {
    transaction: () => ({ objectStore: () => ({ getAll: () => {
      const request = { result: entries };
      queueMicrotask(() => request.onsuccess());
      return request;
    } }) }),
    close: () => {},
  };
  global.indexedDB = { open: () => {
    const request = { result: database };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  try {
    const saved = await listPersistedUploads("workspace", "task:one");
    assert.deepEqual(saved.map((entry) => entry.id), ["task-upload"]);
  } finally { global.indexedDB = undefined; }
});
