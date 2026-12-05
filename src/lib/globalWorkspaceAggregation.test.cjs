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
  aggregateGlobalWorkspaceData,
  getGlobalAggregationMemberships,
  resolveGlobalWorkspaceRoster,
} = require("./globalWorkspaceAggregation.ts");
const {
  selectVisibleActiveWorkspaceMemberships,
} = require("./auth/workspace.ts");

const workspaces = [
  { id: "workspace-a", name: "Project Workspace" },
  { id: "workspace-b", name: "Company Workspace" },
];

test("Manager and Member aggregate exactly their active client memberships", async () => {
  for (const role of ["client_administrator", "client_user"]) {
    const access = {
      status: "authorized",
      userId: "user-1",
      displayName: "User",
      platformRoles: [],
      memberships: [
        {
          organisationId: "workspace-a",
          role,
          isPrimary: false,
          jobTitle: "",
        },
        {
          organisationId: "workspace-b",
          role,
          isPrimary: false,
          jobTitle: "",
        },
      ],
      defaultWorkspace: "client",
    };
    const memberships = getGlobalAggregationMemberships(access);
    const requestedIds = [];
    const result = await aggregateGlobalWorkspaceData(
      memberships.map(({ organisationId }) => ({
        id: organisationId,
        name: organisationId,
      })),
      async (workspace) => {
        requestedIds.push(workspace.id);
        return { records: [], tasks: [] };
      },
    );

    assert.equal(result.complete, true);
    assert.deepEqual(requestedIds.sort(), ["workspace-a", "workspace-b"]);
    assert.ok(!requestedIds.includes("unrelated-workspace"));
  }
});

test("Administrator aggregation requires explicit client membership", () => {
  const administrator = {
    status: "authorized",
    userId: "admin-1",
    displayName: "Administrator",
    platformRoles: ["administrator"],
    memberships: [],
    defaultWorkspace: "consultant",
  };
  assert.deepEqual(getGlobalAggregationMemberships(administrator), []);

  const assignedAdministrator = {
    ...administrator,
    memberships: [
      {
        organisationId: "workspace-a",
        role: "client_user",
        isPrimary: false,
        jobTitle: "",
      },
    ],
  };
  assert.deepEqual(
    getGlobalAggregationMemberships(assignedAdministrator).map(
      ({ organisationId }) => organisationId,
    ),
    ["workspace-a"],
  );
});

test("aggregates only the supplied authorised Workspace set and attributes every item", async () => {
  const result = await aggregateGlobalWorkspaceData(workspaces, async (workspace) => ({
    records: [
      {
        id: "same-record-id",
        name: `${workspace.name} record`,
        expiryDate: "2026-12-10",
        status: "Current",
      },
    ],
    tasks: [
      {
        id: `task-${workspace.id}`,
        title: `${workspace.name} task`,
        dueDate: "2026-12-11",
        status: "pending",
        assignedToCurrentUser: true,
      },
    ],
  }));

  assert.equal(result.complete, true);
  assert.deepEqual(result.failedWorkspaces, []);
  assert.deepEqual(result.workspaces, workspaces);
  assert.equal(result.items.length, 4);
  assert.deepEqual(
    result.items
      .filter((item) => item.itemType === "record")
      .map((item) => [item.workspaceId, item.workspaceName, item.itemId])
      .sort(),
    [
      ["workspace-a", "Project Workspace", "same-record-id"],
      ["workspace-b", "Company Workspace", "same-record-id"],
    ].sort(),
  );
  assert.notEqual(
    result.items.find((item) => item.workspaceId === "workspace-a").identity,
    result.items.find((item) => item.workspaceId === "workspace-b").identity,
  );
  assert.ok(
    result.items.every((item) =>
      item.href.endsWith(`workspace=${item.workspaceId}`),
    ),
  );
  assert.ok(
    result.items.every(
      (item) => item.date && item.status && item.workspaceName,
    ),
  );
});

test("roster includes authorised empty Workspaces and excludes unrelated or inactive Workspaces", async () => {
  const selectedMemberships = selectVisibleActiveWorkspaceMemberships(
    [
      {
        user_id: "user-1",
        organisation_id: "workspace-a",
        role: "client_administrator",
        is_primary: false,
        job_title: "",
        active: true,
      },
      {
        user_id: "user-1",
        organisation_id: "workspace-empty",
        role: "client_user",
        is_primary: false,
        job_title: "",
        active: true,
      },
      {
        user_id: "user-1",
        organisation_id: "inactive-membership",
        role: "client_user",
        is_primary: false,
        job_title: "",
        active: false,
      },
      {
        user_id: "user-1",
        organisation_id: "inactive-workspace",
        role: "client_user",
        is_primary: false,
        job_title: "",
        active: true,
      },
      {
        user_id: "other-user",
        organisation_id: "unrelated-workspace",
        role: "client_administrator",
        is_primary: false,
        job_title: "",
        active: true,
      },
    ],
    "user-1",
    new Set([
      "workspace-a",
      "workspace-empty",
      "inactive-membership",
      "inactive-workspace",
    ]),
  );
  const access = {
    status: "authorized",
    userId: "user-1",
    displayName: "User",
    platformRoles: [],
    memberships: selectedMemberships,
    defaultWorkspace: "client",
  };
  const memberships = getGlobalAggregationMemberships(access);
  const roster = resolveGlobalWorkspaceRoster(memberships, [
    { id: "workspace-a", name: "Project Workspace", status: "active" },
    { id: "workspace-empty", name: "Empty Workspace", status: "active" },
    {
      id: "inactive-workspace",
      name: "Inactive Workspace",
      status: "inactive",
    },
    {
      id: "unrelated-workspace",
      name: "Unrelated Workspace",
      status: "active",
    },
  ]);
  const loadedIds = [];
  const result = await aggregateGlobalWorkspaceData(
    roster.loadableWorkspaces,
    async (workspace) => {
      loadedIds.push(workspace.id);
      return workspace.id === "workspace-a"
        ? {
            records: [
              {
                id: "authorised-record",
                name: "Authorised record",
                expiryDate: null,
                status: "Current",
              },
            ],
            tasks: [],
          }
        : { records: [], tasks: [] };
    },
  );

  assert.deepEqual(
    result.workspaces,
    [
      { id: "workspace-a", name: "Project Workspace" },
      { id: "workspace-empty", name: "Empty Workspace" },
    ],
  );
  assert.deepEqual(roster.failedWorkspaces, []);
  assert.deepEqual(loadedIds, ["workspace-a", "workspace-empty"]);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].workspaceId, "workspace-a");
  assert.ok(!result.workspaces.some(({ id }) => id === "inactive-membership"));
  assert.ok(!result.workspaces.some(({ id }) => id === "inactive-workspace"));
  assert.ok(!result.workspaces.some(({ id }) => id === "unrelated-workspace"));
});

test("marks the aggregate incomplete when a Workspace fails to load", async () => {
  const result = await aggregateGlobalWorkspaceData(workspaces, async (workspace) => {
    if (workspace.id === "workspace-b") {
      throw new Error("backend detail must not be returned");
    }
    return {
      records: [],
      tasks: [
        {
          id: "visible-task",
          title: "Assigned task",
          dueDate: "2026-12-12",
          assignedToCurrentUser: true,
          status: "accepted",
        },
      ],
    };
  });

  assert.equal(result.complete, false);
  assert.deepEqual(result.workspaces, workspaces);
  assert.deepEqual(result.failedWorkspaces, [
    {
      workspaceId: "workspace-b",
      workspaceName: "Company Workspace",
      status: "unavailable",
    },
  ]);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].workspaceId, "workspace-a");
});

test("marks an authorised membership without a visible organisation as unavailable", () => {
  const roster = resolveGlobalWorkspaceRoster(
    [{ organisationId: "workspace-unavailable" }],
    [],
  );

  assert.deepEqual(roster.workspaces, [
    { id: "workspace-unavailable", name: null },
  ]);
  assert.deepEqual(roster.loadableWorkspaces, []);
  assert.deepEqual(roster.failedWorkspaces, [
    {
      workspaceId: "workspace-unavailable",
      workspaceName: null,
      status: "unavailable",
    },
  ]);
});
