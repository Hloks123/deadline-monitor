/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    request = path.resolve(__dirname, "..", `${request.slice(2)}.ts`);
  }
  return originalResolve.call(this, request, parent, isMain, options);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);

const {
  buildLegacyWorkArchive,
  readLegacyWorkInventory,
} = require("./legacyWorkInventory.ts");
const {
  clearAuthenticatedClientOrganisation,
  getClientProfileStorageKey,
  setAuthenticatedClientOrganisation,
} = require("./clientWorkspaceConstants.ts");
const workspaceId = "65648708-cf21-4de2-855f-814256f58e88";
const sourceOrganisationId = "legacy-workspace-a";

test.afterEach(() => {
  clearAuthenticatedClientOrganisation();
  delete global.window;
  delete global.localStorage;
});

test("legacy work inventory is Workspace-scoped, exportable and non-destructive", () => {
  const storage = new Map();
  global.window = { localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
  } };
  global.localStorage = global.window.localStorage;
  setAuthenticatedClientOrganisation({
    id: workspaceId,
    name: "Fictional Workspace",
    role: "client_administrator",
    isPrimary: false,
    userId: "user-a",
    userName: "Manager",
    userEmail: "manager@example.test",
  }, sourceOrganisationId);

  storage.set(getClientProfileStorageKey("docmon_recurring_tasks_v1"), JSON.stringify([
    { id: "local-task-1", organisationId: sourceOrganisationId, name: "Local task" },
    { id: "foreign-task", organisationId: "legacy-workspace-b", name: "Other tenant" },
  ]));
  storage.set(getClientProfileStorageKey("docmon_recurring_occurrences_v1"), JSON.stringify([
    { id: "local-occurrence", organisationId: sourceOrganisationId },
    { id: "foreign-occurrence", organisationId: "legacy-workspace-b" },
  ]));
  storage.set(getClientProfileStorageKey("docmon_client_workspace_v1"), JSON.stringify({
    organisationId: sourceOrganisationId,
    people: [{ id: "local-person", organisationId: sourceOrganisationId, name: "Local person" }],
    trackers: [{ id: "local-tracker", organisationId: sourceOrganisationId }],
    items: [{ id: "local-item", organisationId: sourceOrganisationId, trackerId: "local-tracker" }],
  }));
  const before = new Map(storage);

  const result = readLegacyWorkInventory(workspaceId);
  assert.equal(result.status, "ready");
  assert.equal(result.inventory.recurringTasks.length, 1);
  assert.equal(result.inventory.occurrences.length, 1);
  assert.equal(result.inventory.workspaceState.trackers.length, 1);
  assert.equal(result.inventory.workspaceState.items.length, 1);

  const archive = buildLegacyWorkArchive(result.inventory, "2026-12-10T00:00:00.000Z");
  assert.equal(archive.targetWorkspaceId, workspaceId);
  assert.equal(archive.sourceLegacyOrganisationId, sourceOrganisationId);
  assert.equal(archive.sourceUserId, "user-a");
  assert.equal(archive.recurringTasks.length, 1);
  assert.deepEqual(storage, before);
});

test("legacy work is not read when the Workspace identity mapping is ambiguous", () => {
  const storage = { getItem() { throw new Error("Should not inspect unscoped browser data."); } };
  global.window = { localStorage: storage };
  global.localStorage = storage;
  const result = readLegacyWorkInventory(workspaceId);
  assert.equal(result.status, "blocked");
  assert.match(result.message, /mapping is unavailable/);
});
