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

const { getClientWorkspaceMemberships } = require("./clientWorkspaceAuthorization.ts");

function access(role, platformRoles = [], memberships) {
  return {
    status: "authorized",
    userId: "user-1",
    displayName: "User",
    platformRoles,
    memberships:
      memberships ||
      (role
        ? [{ organisationId: "workspace-1", role, isPrimary: false, jobTitle: "" }]
        : []),
    defaultWorkspace: "client",
  };
}

test("Manager and Member memberships are eligible for operational reads", () => {
  for (const role of ["client_administrator", "client_user"]) {
    assert.equal(
      getClientWorkspaceMemberships(access(role)).length,
      1,
    );
  }
});

test("Administrator access requires an explicit active client membership", () => {
  const administrator = access(null, ["administrator"]);
  assert.equal(getClientWorkspaceMemberships(administrator).length, 0);
  assert.equal(
    getClientWorkspaceMemberships(administrator, {
      allowAdministrator: true,
    }).length,
    0,
  );

  const assignedAdministrator = access(
    "client_user",
    ["administrator"],
  );
  assert.equal(
    getClientWorkspaceMemberships(assignedAdministrator).length,
    0,
  );
  assert.equal(
    getClientWorkspaceMemberships(assignedAdministrator, {
      allowAdministrator: true,
    }).length,
    1,
  );
});

test("Consultant memberships and platform authority do not broaden client access", () => {
  const assistant = access("assistant_consultant");
  const mainConsultant = access("client_user", ["main_consultant"]);
  assert.equal(getClientWorkspaceMemberships(assistant).length, 0);
  assert.equal(
    getClientWorkspaceMemberships(mainConsultant, {
      allowAdministrator: true,
    }).length,
    0,
  );
});

test("inactive or unrelated memberships are not selected", () => {
  const {
    selectVisibleActiveWorkspaceMemberships,
  } = require("./auth/workspace.ts");
  const rows = [
    {
      user_id: "user-1",
      organisation_id: "workspace-authorised",
      role: "client_user",
      is_primary: false,
      job_title: "",
      active: true,
    },
    {
      user_id: "user-1",
      organisation_id: "workspace-inactive-membership",
      role: "client_user",
      is_primary: false,
      job_title: "",
      active: false,
    },
    {
      user_id: "user-1",
      organisation_id: "workspace-unrelated",
      role: "client_user",
      is_primary: false,
      job_title: "",
      active: true,
    },
  ];
  const memberships = selectVisibleActiveWorkspaceMemberships(
    rows,
    "user-1",
    new Set(["workspace-authorised"]),
  );
  const member = access(
    null,
    [],
    memberships.map((membership) => ({
      ...membership,
      isPrimary: membership.isPrimary,
    })),
  );
  assert.deepEqual(
    getClientWorkspaceMemberships(member).map(({ organisationId }) => organisationId),
    ["workspace-authorised"],
  );
});
