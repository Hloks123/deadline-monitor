/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    request = path.resolve(__dirname, "..", `${request.slice(2)}.ts`);
  }
  return resolveFilename.call(this, request, parent, isMain, options);
};

require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  module._compile(output, filename);
};

const {
  selectVisibleActiveWorkspaceMemberships,
} = require("./workspace.ts");

test("Workspace access membership selection excludes inactive and invisible Workspaces", () => {
  const memberships = selectVisibleActiveWorkspaceMemberships(
    [
      {
        user_id: "user-1",
        organisation_id: "active-workspace",
        role: "client_user",
        is_primary: false,
        job_title: "",
        active: true,
      },
      {
        user_id: "user-1",
        organisation_id: "inactive-workspace",
        role: "client_user",
        is_primary: false,
        job_title: "",
        active: false,
      },
      {
        user_id: "user-1",
        organisation_id: "invisible-workspace",
        role: "client_administrator",
        is_primary: false,
        job_title: "",
        active: true,
      },
      {
        user_id: "other-user",
        organisation_id: "active-workspace",
        role: "client_administrator",
        is_primary: false,
        job_title: "",
        active: true,
      },
    ],
    "user-1",
    new Set(["active-workspace"]),
  );

  assert.deepEqual(
    memberships.map(({ organisationId }) => organisationId),
    ["active-workspace"],
  );
});
