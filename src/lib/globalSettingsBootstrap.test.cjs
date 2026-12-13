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
    request = path.resolve(__dirname, "..", request.slice(2));
  }
  return originalResolve.call(this, request, parent, isMain, options);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);

const { loadGlobalSettingsBootstrap } = require("./globalSettingsBootstrap.ts");

function response(body, ok = true) {
  return { ok, json: async () => body };
}

function access(role) {
  return {
    status: "authorized",
    userId: "test-user",
    platformRoles: [],
    memberships: [{ role, organisationId: "test-workspace" }],
  };
}

const operations = {
  complete: true,
  workspaces: [{ id: "test-workspace", name: "Test Workspace" }],
  items: [],
  failedWorkspaces: [],
};

test("Global Settings accepts active Manager and Member access without broadening their roles", async () => {
  for (const role of ["client_administrator", "client_user"]) {
    const result = await loadGlobalSettingsBootstrap(async (url) =>
      url === "/api/auth/workspace" ? response(access(role)) : response(operations),
    );
    assert.equal(result.access.memberships[0].role, role);
    assert.deepEqual(result.workspaces, [{ id: "test-workspace", name: "Test Workspace" }]);
    assert.equal(result.workspaceError, "");
  }
});

test("Workspace operation failures do not block authorized personal settings", async () => {
  const result = await loadGlobalSettingsBootstrap(async (url) =>
    url === "/api/auth/workspace" ? response(access("client_user")) : response({ error: "unavailable" }, false),
  );
  assert.equal(result.access.memberships[0].role, "client_user");
  assert.deepEqual(result.workspaces, []);
  assert.match(result.workspaceError, /Personal settings remain available/);
});

test("Workspace operation network and malformed-response errors remain explicit", async () => {
  const networkFailure = await loadGlobalSettingsBootstrap(async (url) => {
    if (url === "/api/auth/workspace") return response(access("client_administrator"));
    throw new Error("network unavailable");
  });
  assert.equal(networkFailure.access.memberships[0].role, "client_administrator");
  assert.match(networkFailure.workspaceError, /could not be loaded/);

  const malformedResponse = await loadGlobalSettingsBootstrap(async (url) =>
    url === "/api/auth/workspace" ? response(access("client_user")) : response({ error: "bad shape" }),
  );
  assert.equal(malformedResponse.access.userId, "test-user");
  assert.deepEqual(malformedResponse.workspaces, []);
  assert.match(malformedResponse.workspaceError, /could not be loaded/);
});

test("invalid workspace access still blocks Global Settings", async () => {
  await assert.rejects(
    loadGlobalSettingsBootstrap(async () => response({ status: "no_membership" }, false)),
    /Personal settings access could not be verified/,
  );
});
