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

const { resolvePrototypeClientForOrganisation } = require("./clientStore.ts");
const {
  getClientWorkspaceOrganisation,
  getClientWorkspaceRecords,
  getClientWorkspaceTasks,
  getClientWorkspaceOccurrences,
} = require("./clientWorkspace.ts");
const {
  clearAuthenticatedClientOrganisation,
  getClientProfileStorageKey,
  setAuthenticatedClientOrganisation,
} = require("./clientWorkspaceConstants.ts");
const { addResponsiblePerson, getClientWorkspaceState, getClientWorkspaceStateResult, saveWorkTracker, saveChecklistItem, updateChecklistItem } = require("./clientWorkspaceStore.ts");
const { addAuditEvent, getAuditEvents } = require("./recordStore.ts");
const {
  buildOperationalWorkspaces,
  searchOperationalWorkspaces,
} = require("./operationalWorkspaces.ts");
const {
  getWorkspaceTypeLabel,
  isCompanyWorkspaceType,
  isWorkspaceType,
} = require("./workspaceTypes.ts");

const organisations = [
  {
    id: "supabase-org-a",
    name: "Demo Construction (Pty) Ltd",
    role: "client_user",
    isPrimary: false,
    userId: "user-a",
    userName: "Client A",
    userEmail: "demo.client.a@example.com",
  },
  {
    id: "supabase-org-b",
    name: "Sample Logistics (Pty) Ltd",
    role: "client_user",
    isPrimary: false,
    userId: "user-b",
    userName: "Client B",
    userEmail: "demo.client.b@example.com",
  },
];

test.afterEach(clearAuthenticatedClientOrganisation);

test("authenticated client A maps to Demo Construction prototype data only", () => {
  const prototype = resolvePrototypeClientForOrganisation(
    organisations[0].id,
    organisations[0].name,
  );
  assert.equal(prototype?.id, "demo-construction");

  setAuthenticatedClientOrganisation(organisations[0], prototype?.id);
  assert.equal(getClientWorkspaceOrganisation()?.company, organisations[0].name);
  const records = getClientWorkspaceRecords();
  assert.ok(records.length > 0);
  assert.ok(records.every((record) => record.organisationId === "demo-construction"));
  assert.ok(!records.some((record) => record.organisationId === "sample-logistics"));
});

test("authenticated client B maps to Sample Logistics prototype data only", () => {
  const prototype = resolvePrototypeClientForOrganisation(
    organisations[1].id,
    organisations[1].name,
  );
  assert.equal(prototype?.id, "sample-logistics");

  setAuthenticatedClientOrganisation(organisations[1], prototype?.id);
  assert.equal(getClientWorkspaceOrganisation()?.company, organisations[1].name);
  const records = getClientWorkspaceRecords();
  assert.ok(records.length > 0);
  assert.ok(records.every((record) => record.organisationId === "sample-logistics"));
  assert.ok(!records.some((record) => record.organisationId === "demo-construction"));
});

test("an unmapped authenticated organisation has no prototype records", () => {
  const prototype = resolvePrototypeClientForOrganisation(
    "supabase-org-unmapped",
    "Unmapped Organisation Ltd",
  );
  assert.equal(prototype, undefined);

  setAuthenticatedClientOrganisation({
    ...organisations[1],
    id: "supabase-org-unmapped",
    name: "Unmapped Organisation Ltd",
  });
  assert.equal(getClientWorkspaceOrganisation()?.company, "Unmapped Organisation Ltd");
  assert.deepEqual(getClientWorkspaceRecords(), []);
});

test("work tracker data remains available and isolated when switching organisations", () => {
  const previousWindow = global.window;
  const previousLocalStorage = global.localStorage;
  const storage = new Map();
  global.window = { dispatchEvent() {} };
  global.localStorage = {
    getItem(key) {
      return storage.get(key) ?? null;
    },
    setItem(key, value) {
      storage.set(key, String(value));
    },
  };
  try {
    setAuthenticatedClientOrganisation(organisations[0], "demo-construction");
    storage.set(getClientProfileStorageKey("docmon_client_workspace_v1"), JSON.stringify({
      organisationId: "demo-construction",
      people: [{ id: "person-a", organisationId: "demo-construction", name: "Client A", active: true }],
      trackers: [{ id: "tracker-a", organisationId: "demo-construction" }],
      items: [{ id: "item-a", organisationId: "demo-construction" }],
      reminderPreference: { time: "14:00" },
    }));
    const clientA = getClientWorkspaceState();
    assert.deepEqual(clientA.trackers.map((tracker) => tracker.id), ["tracker-a"]);
    assert.deepEqual(clientA.items.map((item) => item.id), ["item-a"]);
    assert.deepEqual(clientA.people.map((person) => person.id), ["person-a"]);
    assert.equal(clientA.reminderPreference.time, "14:00");

    setAuthenticatedClientOrganisation(organisations[1], "sample-logistics");
    storage.set(getClientProfileStorageKey("docmon_client_workspace_v1"), JSON.stringify({
      organisationId: "sample-logistics",
      people: [{ id: "person-b", organisationId: "sample-logistics", name: "Client B", active: true }],
      trackers: [{ id: "tracker-b", organisationId: "sample-logistics" }],
      items: [{ id: "item-b", organisationId: "sample-logistics" }],
      reminderPreference: { time: "14:00" },
    }));
    const clientB = getClientWorkspaceState();
    assert.deepEqual(clientB.trackers.map((tracker) => tracker.id), ["tracker-b"]);
    assert.deepEqual(clientB.items.map((item) => item.id), ["item-b"]);
    assert.deepEqual(clientB.people.map((person) => person.id), ["person-b"]);
    assert.equal(clientB.reminderPreference.time, "14:00");
  } finally {
    clearAuthenticatedClientOrganisation();
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
    if (previousLocalStorage === undefined) delete global.localStorage;
    else global.localStorage = previousLocalStorage;
  }
});

test("unmapped authenticated Workspaces can save and reload checklist data in their own scope", () => {
  const previousWindow = global.window;
  const previousLocalStorage = global.localStorage;
  const storage = new Map();
  global.window = { dispatchEvent() {} };
  global.localStorage = {
    getItem(key) { return storage.get(key) ?? null; },
    setItem(key, value) { storage.set(key, String(value)); },
  };
  try {
    const workspace = {
      ...organisations[0],
      id: "fictional-unmapped-workspace",
      name: "Fictional Unmapped Workspace",
      userId: "fictional-user",
    };
    setAuthenticatedClientOrganisation(workspace);
    const checklistInput = {
      name: "Fictional checklist",
      periodType: "Weekly tracker",
      startDate: "2026-01-01",
      endDate: "2026-01-07",
      ownerId: "",
      reminderPreference: "In-app only",
      status: "Active",
    };
    const result = saveWorkTracker(checklistInput);
    assert.equal(result.success, true);
    assert.equal(result.tracker.organisationId, workspace.id);
    assert.deepEqual(getClientWorkspaceState().trackers.map(({ name }) => name), ["Fictional checklist"]);

    const edited = saveWorkTracker({
      ...checklistInput,
      name: "Fictional checklist edited",
      description: "Existing details preserved during edit.",
    }, result.tracker.id);
    assert.equal(edited.success, true);
    assert.equal(edited.tracker.createdAt, result.tracker.createdAt);
    assert.deepEqual(getClientWorkspaceState().trackers.map(({ name }) => name), ["Fictional checklist edited"]);

    const raw = storage.get(getClientProfileStorageKey("docmon_client_workspace_v1"));
    assert.ok(raw);
    assert.equal(JSON.parse(raw).organisationId, workspace.id);
  } finally {
    clearAuthenticatedClientOrganisation();
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
    if (previousLocalStorage === undefined) delete global.localStorage;
    else global.localStorage = previousLocalStorage;
  }
});

test("corrupted checklist storage blocks writes and preserves the original value", () => {
  const previousWindow = global.window;
  const previousLocalStorage = global.localStorage;
  const storage = new Map();
  const corrupted = '{"trackers":';
  let writeCount = 0;
  global.window = { dispatchEvent() {} };
  global.localStorage = {
    getItem(storageKey) { return storage.get(storageKey) ?? null; },
    setItem(storageKey, value) {
      writeCount += 1;
      storage.set(storageKey, String(value));
    },
  };
  try {
    setAuthenticatedClientOrganisation(organisations[0], "demo-construction");
    const key = getClientProfileStorageKey("docmon_client_workspace_v1");
    storage.set(key, corrupted);
    const loaded = getClientWorkspaceStateResult();
    assert.match(loaded.error, /could not be read safely/i);
    assert.equal(saveWorkTracker({
      name: "Must not overwrite",
      periodType: "Weekly tracker",
      startDate: "2026-01-01",
      endDate: "2026-01-07",
      ownerId: "",
      reminderPreference: "In-app only",
      status: "Active",
    }).success, false);
    assert.equal(saveChecklistItem({
      trackerId: "missing",
      task: "Must not overwrite",
      responsiblePersonId: "",
      targetDate: "2026-01-05",
      status: "Not Started",
      priority: "Medium",
      reminderPreference: "In-app only",
    }).success, false);
    assert.equal(writeCount, 0);
    assert.equal(storage.get(key), corrupted);
  } finally {
    clearAuthenticatedClientOrganisation();
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
    if (previousLocalStorage === undefined) delete global.localStorage;
    else global.localStorage = previousLocalStorage;
  }
});

test("storage read failures cannot overwrite the existing checklist value", () => {
  const previousWindow = global.window;
  const previousLocalStorage = global.localStorage;
  const original = '{"existing":"fictional"}';
  let storedValue = original;
  let writeCount = 0;
  global.window = { dispatchEvent() {} };
  global.localStorage = {
    getItem() { throw new Error("Fictional storage read failure"); },
    setItem(_key, value) { writeCount += 1; storedValue = String(value); },
  };
  try {
    setAuthenticatedClientOrganisation(organisations[0], "demo-construction");
    const loaded = getClientWorkspaceStateResult();
    assert.match(loaded.error, /storage is unavailable/i);
    const result = saveWorkTracker({
      name: "Must not overwrite",
      periodType: "Weekly tracker",
      startDate: "2026-01-01",
      endDate: "2026-01-07",
      ownerId: "",
      reminderPreference: "In-app only",
      status: "Active",
    });
    assert.equal(result.success, false);
    assert.equal(writeCount, 0);
    assert.equal(storedValue, original);
  } finally {
    clearAuthenticatedClientOrganisation();
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
    if (previousLocalStorage === undefined) delete global.localStorage;
    else global.localStorage = previousLocalStorage;
  }
});

test("two users in one organisation use separate browser workspaces", () => {
  const previousWindow = global.window;
  const previousLocalStorage = global.localStorage;
  const storage = new Map();
  global.window = { dispatchEvent() {} };
  global.localStorage = {
    getItem(key) {
      return storage.get(key) ?? null;
    },
    setItem(key, value) {
      storage.set(key, String(value));
    },
  };
  const firstUser = { ...organisations[0], userId: "first-user" };
  const secondUser = { ...organisations[0], userId: "second-user", userName: "Client B" };
  try {
    setAuthenticatedClientOrganisation(firstUser, "demo-construction");
    const person = addResponsiblePerson({ name: "First user", active: true });
    assert.equal(person.success, true);
    saveWorkTracker({
      name: "First user's tracker",
      periodType: "Weekly tracker",
      startDate: "2026-01-01",
      endDate: "2026-01-07",
      ownerId: person.person.id,
      reminderPreference: "In-app only",
      status: "Active",
    });

    assert.equal(getClientWorkspaceState().trackers.length, 1);
    addAuditEvent({
      recordId: "",
      recordName: "First user task",
      organisation: "Demo Construction",
      user: "Client A",
      action: "Created task",
      previousValue: "",
      newValue: "First user task",
    });
    assert.ok(getAuditEvents().length > 0);

    setAuthenticatedClientOrganisation(secondUser, "demo-construction");
    assert.deepEqual(getClientWorkspaceState().trackers, []);
    assert.deepEqual(getAuditEvents(), []);
  } finally {
    clearAuthenticatedClientOrganisation();
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
    if (previousLocalStorage === undefined) delete global.localStorage;
    else global.localStorage = previousLocalStorage;
  }
});

test("trackers and checklist items may be unassigned without changing completion rules", () => {
  const previousWindow = global.window;
  const previousLocalStorage = global.localStorage;
  const storage = new Map();
  global.window = { dispatchEvent() {} };
  global.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) };
  try {
    setAuthenticatedClientOrganisation(organisations[0], "demo-construction");
    const trackerInput = { name: "Fictional checklist", periodType: "Weekly tracker", startDate: "2026-01-01",
      endDate: "2026-01-07", ownerId: "", reminderPreference: "In-app only", status: "Active" };
    const tracker = saveWorkTracker(trackerInput);
    assert.equal(tracker.success, true);
    assert.equal(tracker.tracker.ownerId, "");
    assert.equal(saveWorkTracker({ ...trackerInput, ownerId: "unknown" }).success, false);

    const input = { trackerId: tracker.tracker.id, task: "Fictional task", responsiblePersonId: "",
      targetDate: "2026-01-05", status: "Not Started", priority: "Medium", reminderPreference: "In-app only" };
    const item = saveChecklistItem(input);
    assert.equal(item.success, true);
    assert.equal(item.item.responsiblePersonId, "");
    assert.equal(item.item.responsiblePersonName, "");
    assert.equal(saveChecklistItem({ ...input, responsiblePersonId: "unknown" }).success, false);
    assert.equal(updateChecklistItem(item.item.id, "Completed").success, false);
    assert.equal(updateChecklistItem(item.item.id, "Completed", "Fictional evidence").success, true);
    assert.equal(getClientWorkspaceState().items[0].completionEvidence, "Fictional evidence");
  } finally {
    clearAuthenticatedClientOrganisation();
    if (previousWindow === undefined) delete global.window; else global.window = previousWindow;
    if (previousLocalStorage === undefined) delete global.localStorage; else global.localStorage = previousLocalStorage;
  }
});

test("legacy work reads remain scoped to the current browser profile and Workspace", () => {
  const previousWindow = global.window;
  const previousLocalStorage = global.localStorage;
  const storage = new Map();
  global.window = { dispatchEvent() {} };
  global.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) };
  const firstUser = { ...organisations[0], userId: "first-user" };
  const secondUser = { ...organisations[0], userId: "second-user" };
  try {
    setAuthenticatedClientOrganisation(firstUser, "demo-construction");
    const tasks = [
      { id: "shared", organisationId: "demo-construction", clientVisible: true, status: "active" },
      { id: "consultant-only", organisationId: "demo-construction", clientVisible: false, status: "active" },
      { id: "other-workspace", organisationId: "sample-logistics", clientVisible: true, status: "active" },
    ];
    storage.set(getClientProfileStorageKey("docmon_recurring_tasks_v1"), JSON.stringify(tasks));
    storage.set(getClientProfileStorageKey("docmon_recurring_occurrences_v1"), JSON.stringify(tasks.map((task) => ({
      id: `occ-${task.id}`, recurringTaskId: task.id, organisationId: task.organisationId,
    }))));
    assert.deepEqual(getClientWorkspaceTasks().map((task) => task.id), ["shared"]);
    assert.deepEqual(getClientWorkspaceOccurrences().map((item) => item.id), ["occ-shared"]);
    setAuthenticatedClientOrganisation(secondUser, "demo-construction");
    assert.deepEqual(getClientWorkspaceTasks(), []);
    assert.deepEqual(getClientWorkspaceOccurrences(), []);
    setAuthenticatedClientOrganisation(firstUser, "sample-logistics");
    assert.deepEqual(getClientWorkspaceTasks().map((task) => task.id), ["other-workspace"]);
    assert.deepEqual(getClientWorkspaceOccurrences().map((item) => item.id), ["occ-other-workspace"]);
  } finally {
    clearAuthenticatedClientOrganisation();
    if (previousWindow === undefined) delete global.window; else global.window = previousWindow;
    if (previousLocalStorage === undefined) delete global.localStorage; else global.localStorage = previousLocalStorage;
  }
});

test("Workspace Members and Managers see only their active operational Workspaces", () => {
  const workspaces = buildOperationalWorkspaces({
    userId: "user-a",
    profileActive: true,
    memberships: [
      { user_id: "user-a", organisation_id: "org-a", role: "client_user", active: true },
      { user_id: "user-a", organisation_id: "org-b", role: "client_administrator", active: true },
      { user_id: "user-a", organisation_id: "org-c", role: "client_user", active: false },
      { user_id: "user-b", organisation_id: "org-d", role: "client_user", active: true },
    ],
    organisations: [
      { id: "org-a", name: "Compimento Incorporated", status: "active", workspace_type: "company" },
      { id: "org-b", name: "Workspace Beta", status: "active", workspace_type: "department" },
      { id: "org-c", name: "Inactive Assignment", status: "active", workspace_type: "project" },
      { id: "org-d", name: "Unrelated Workspace", status: "active", workspace_type: "fleet" },
    ],
    platformAuthority: null,
  });

  assert.deepEqual(
    workspaces.map(({ name, roleLabel, statusLabel }) => ({
      name,
      roleLabel,
      statusLabel,
    })),
    [
      { name: "Compimento Incorporated", roleLabel: "Workspace Member", statusLabel: "Active" },
      { name: "Workspace Beta", roleLabel: "Workspace Manager", statusLabel: "Active" },
    ],
  );
  assert.ok(workspaces.every(({ canOpen }) => canOpen));
});

test("only one active member Workspace without platform authority can use the existing open route", () => {
  const workspaces = buildOperationalWorkspaces({
    userId: "user-a",
    profileActive: true,
    memberships: [
      { user_id: "user-a", organisation_id: "org-a", role: "client_user", active: true },
      { user_id: "user-a", organisation_id: "org-b", role: "assistant_consultant", active: false },
    ],
    organisations: [
      { id: "org-a", name: "Compimento Incorporated", status: "active", workspace_type: "company" },
      { id: "org-b", name: "Demo Construction", status: "active", workspace_type: "company" },
    ],
    platformAuthority: false,
  });

  assert.equal(workspaces.length, 1);
  assert.equal(workspaces[0].name, "Compimento Incorporated");
  assert.equal(workspaces[0].roleLabel, "Workspace Member");
  assert.equal(workspaces[0].canOpen, true);
});

test("Assistant Consultant, inactive profiles, and platform authority do not grant operational listing or open access", () => {
  const membership = {
    user_id: "user-a",
    organisation_id: "org-a",
    role: "client_administrator",
    active: true,
  };
  const organisation = {
    id: "org-a",
    name: "Workspace Alpha",
    status: "active",
    workspace_type: "company",
  };

  assert.deepEqual(
    buildOperationalWorkspaces({
      userId: "user-a",
      profileActive: true,
      memberships: [
        { ...membership, role: "assistant_consultant" },
      ],
      organisations: [organisation],
      platformAuthority: false,
    }),
    [],
  );
  assert.deepEqual(
    buildOperationalWorkspaces({
      userId: "user-a",
      profileActive: false,
      memberships: [membership],
      organisations: [organisation],
      platformAuthority: false,
    }),
    [],
  );

  const administratorWorkspace = buildOperationalWorkspaces({
    userId: "user-a",
    profileActive: true,
    memberships: [membership],
    organisations: [organisation],
    platformAuthority: true,
  });
  assert.equal(administratorWorkspace.length, 1);
  assert.equal(administratorWorkspace[0].roleLabel, "Workspace Manager");
  assert.equal(administratorWorkspace[0].canOpen, true);
});

test("account-only users and inactive historical memberships get an empty Workspace list", () => {
  assert.deepEqual(
    buildOperationalWorkspaces({
      userId: "user-a",
      profileActive: true,
      memberships: [],
      organisations: [{
        id: "org-a",
        name: "Unrelated Workspace",
        status: "active",
        workspace_type: "company",
      }],
      platformAuthority: true,
    }),
    [],
  );
  assert.deepEqual(
    buildOperationalWorkspaces({
      userId: "user-a",
      profileActive: true,
      memberships: [
        { user_id: "user-a", organisation_id: "org-a", role: "client_user", active: false },
        { user_id: "user-a", organisation_id: "org-b", role: "assistant_consultant", active: false },
      ],
      organisations: [
        { id: "org-a", name: "Inactive Membership", status: "active", workspace_type: "company" },
        { id: "org-b", name: "Demo Construction", status: "active", workspace_type: "company" },
      ],
      platformAuthority: false,
    }),
    [],
  );
});

test("direct Workspace API requests cannot select another user's Workspace", async () => {
  const routePath = path.resolve(__dirname, "../app/api/workspaces/route.ts");
  const originalLoad = Module._load;
  const userId = "user-a";
  const countQueries = [];
  const usageOrganisationIds = [];
  let failUsage = false;
  let failRecords = false;
  let currentPlatformRoles = [];
  const rows = {
    profiles: [{ id: userId, active: true }],
    organisation_memberships: [
      { user_id: userId, organisation_id: "org-a", role: "client_user", active: true },
      { user_id: "user-b", organisation_id: "org-b", role: "client_user", active: true },
      { user_id: userId, organisation_id: "org-c", role: "client_user", active: false },
    ],
    organisations: [
      { id: "org-a", name: "Compimento Incorporated", status: "active", workspace_type: "company" },
      { id: "org-b", name: "Unrelated Workspace", status: "active", workspace_type: "company" },
      { id: "org-c", name: "Inactive Assignment", status: "active", workspace_type: "company" },
    ],
    organisation_client_records: [
      { organisation_id: "org-a", record_id: "record-1" },
      { organisation_id: "org-a", record_id: "record-2" },
      { organisation_id: "org-b", record_id: "foreign-record" },
    ],
  };
  const supabase = {
    auth: {
      async getUser() {
        return { data: { user: { id: userId } }, error: null };
      },
    },
    from(table) {
      const filters = {};
      let selectOptions;
      const query = {
        select(_columns, options) {
          selectOptions = options;
          return query;
        },
        eq(column, value) {
          filters[column] = value;
          return query;
        },
        in(column, values) {
          filters[column] = { values };
          return query;
        },
        filteredRows() {
          return (rows[table] || []).filter((row) =>
            Object.entries(filters).every(([column, expected]) =>
              expected && typeof expected === "object" && "values" in expected
                ? expected.values.includes(row[column])
                : row[column] === expected,
            ),
          );
        },
        maybeSingle() {
          return Promise.resolve({ data: query.filteredRows()[0] || null, error: null });
        },
        then(resolve, reject) {
          if (table === "organisation_client_records") {
            countQueries.push({
              organisationId: filters.organisation_id,
              options: selectOptions,
            });
            if (failRecords) {
              return Promise.resolve({
                data: null,
                count: null,
                error: { message: "private database error" },
              }).then(resolve, reject);
            }
            return Promise.resolve({
              data: null,
              count: query.filteredRows().length,
              error: null,
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: query.filteredRows(), error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(functionName, args) {
      if (functionName === "get_current_platform_roles") {
        return { data: currentPlatformRoles, error: null };
      }
      if (functionName === "get_workspace_usage") {
        usageOrganisationIds.push(args.target_organisation_id);
        return failUsage
          ? { data: null, error: { message: "private database error" } }
          : { data: { activeUsers: 4 }, error: null };
      }
      return { data: null, error: { message: "unexpected RPC" } };
    },
  };

  Module._load = function (request, parent, isMain) {
    if (request === "@/lib/supabase/server") {
      return { createClient: async () => supabase };
    }
    if (request === "@/lib/admin/authorization") {
      return { safeBackendFailure: () => new Response(null, { status: 503 }) };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[routePath];
    const { GET } = require(routePath);
    const response = await GET(
      new Request("http://localhost/api/workspaces?organisationId=org-b"),
    );
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(
      body.workspaces.map(({
        id,
        name,
        workspaceType,
        workspaceTypeLabel,
        roleLabel,
        statusLabel,
        canOpen,
        summary,
      }) => ({
        id,
        name,
        workspaceType,
        workspaceTypeLabel,
        roleLabel,
        statusLabel,
        canOpen,
        summary,
      })),
      [{
        id: "org-a",
        name: "Compimento Incorporated",
        workspaceType: "company",
        workspaceTypeLabel: "Company",
        roleLabel: "Workspace Member",
        statusLabel: "Active",
        canOpen: true,
        summary: { activeUsers: 4, monitoredRecords: 2 },
      }],
    );
    assert.deepEqual(usageOrganisationIds, ["org-a"]);
    assert.deepEqual(countQueries, [{
      organisationId: "org-a",
      options: { count: "exact", head: true },
    }]);
    assert.deepEqual(Object.keys(body.workspaces[0]).sort(), [
      "canOpen",
      "id",
      "name",
      "role",
      "roleLabel",
      "statusLabel",
      "summary",
      "workspaceType",
      "workspaceTypeLabel",
    ]);
    assert.deepEqual(Object.keys(body.workspaces[0].summary).sort(), [
      "activeUsers",
      "monitoredRecords",
    ]);
    assert.deepEqual(
      searchOperationalWorkspaces(body.workspaces, "Unrelated Workspace"),
      { workspaces: [], emptyState: "no-search-results" },
    );

    failUsage = true;
    failRecords = true;
    const failedCountsResponse = await GET(
      new Request("http://localhost/api/workspaces"),
    );
    const failedCountsBody = await failedCountsResponse.json();
    assert.equal(failedCountsResponse.status, 200);
    assert.deepEqual(failedCountsBody.workspaces[0].summary, {
      activeUsers: null,
      monitoredRecords: null,
    });

    const countQueryTotal = countQueries.length;
    const usageQueryTotal = usageOrganisationIds.length;
    rows.organisation_memberships[0].active = false;
    currentPlatformRoles = ["administrator"];
    failUsage = false;
    failRecords = false;
    const inactiveMembershipResponse = await GET(
      new Request("http://localhost/api/workspaces"),
    );
    const inactiveMembershipBody = await inactiveMembershipResponse.json();
    assert.equal(inactiveMembershipResponse.status, 200);
    assert.deepEqual(inactiveMembershipBody.workspaces, []);
    assert.equal(countQueries.length, countQueryTotal);
    assert.equal(usageOrganisationIds.length, usageQueryTotal);

    rows.organisation_memberships[0].active = true;
    rows.profiles[0].active = false;
    const inactiveProfileResponse = await GET(
      new Request("http://localhost/api/workspaces"),
    );
    assert.equal(inactiveProfileResponse.status, 403);
    assert.equal(countQueries.length, countQueryTotal);
    assert.equal(usageOrganisationIds.length, usageQueryTotal);
  } finally {
    Module._load = originalLoad;
    delete require.cache[routePath];
  }
});

test("all approved Workspace types map to their display labels", () => {
  const expected = {
    company: "Company",
    department: "Department",
    project: "Project",
    property: "Property",
    fleet: "Fleet",
    personal: "Personal",
    other: "Other",
  };

  for (const [value, label] of Object.entries(expected)) {
    assert.equal(isWorkspaceType(value), true);
    assert.equal(getWorkspaceTypeLabel(value), label);
  }
});

test("only Company Workspaces pass the payroll classification guard", () => {
  assert.equal(isCompanyWorkspaceType("company"), true);
  for (const value of [
    "department",
    "client",
    "project",
    "property",
    "fleet",
    "personal",
    "other",
  ]) {
    assert.equal(isCompanyWorkspaceType(value), false, value);
  }
  assert.equal(isCompanyWorkspaceType(null), false);
  assert.equal(isCompanyWorkspaceType("Company"), false);
});

test("existing organisations backfilled as Company expose the Company type", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "../../supabase/migrations/20261124211200_workspace_type.sql",
    ),
    "utf8",
  );
  assert.match(migration, /UPDATE public\.organisations\s+SET workspace_type = 'company'/i);
  assert.match(migration, /ALTER COLUMN workspace_type SET DEFAULT 'company'/i);
  const allowedTypes = migration.match(
    /CHECK\s*\(\s*workspace_type IN\s*\(([\s\S]*?)\)\s*\)/i,
  );
  assert.ok(allowedTypes);
  assert.deepEqual(
    [...allowedTypes[1].matchAll(/'([a-z]+)'/g)].map(([, value]) => value),
    ["company", "department", "project", "property", "fleet", "personal", "other"],
  );

  const workspaces = buildOperationalWorkspaces({
    userId: "user-a",
    profileActive: true,
    memberships: [
      { user_id: "user-a", organisation_id: "org-a", role: "client_user", active: true },
    ],
    organisations: [{
      id: "org-a",
      name: "Legacy Company",
      status: "active",
      workspace_type: "company",
    }],
    platformAuthority: false,
  });

  assert.equal(workspaces[0].workspaceType, "company");
  assert.equal(workspaces[0].workspaceTypeLabel, "Company");
});

test("Client is supported as a Workspace type", () => {
  assert.equal(isWorkspaceType("client"), true);
  assert.equal(getWorkspaceTypeLabel("client"), "Client");

  const workspaces = buildOperationalWorkspaces({
    userId: "user-a",
    profileActive: true,
    memberships: [
      {
        user_id: "user-a",
        organisation_id: "org-a",
        role: "client_user",
        active: true,
      },
    ],
    organisations: [
      {
        id: "org-a",
        name: "Client Workspace",
        status: "active",
        workspace_type: "client",
      },
    ],
    platformAuthority: false,
  });

  assert.equal(workspaces.length, 1);
  assert.equal(workspaces[0].id, "org-a");
  assert.equal(workspaces[0].name, "Client Workspace");
  assert.equal(workspaces[0].workspaceType, "client");
  assert.equal(workspaces[0].workspaceTypeLabel, "Client");
  assert.equal(workspaces[0].role, "client_user");
  assert.equal(workspaces[0].canOpen, true);
});

test("Workspace search matches trimmed, case-insensitive partial names and type labels", () => {
  const workspaces = [
    { id: "company", name: "Compimento Incorporated", workspaceTypeLabel: "Company" },
    { id: "project", name: "North Site", workspaceTypeLabel: "Project" },
    { id: "department", name: "Finance", workspaceTypeLabel: "Department" },
  ];

  assert.deepEqual(
    searchOperationalWorkspaces(workspaces, "  COMPIM  ").workspaces.map(({ id }) => id),
    ["company"],
  );
  assert.deepEqual(
    searchOperationalWorkspaces(workspaces, "ject").workspaces.map(({ id }) => id),
    ["project"],
  );
  assert.deepEqual(
    searchOperationalWorkspaces(workspaces, "  DEPART ").workspaces.map(({ id }) => id),
    ["department"],
  );

  const clearedSearch = searchOperationalWorkspaces(workspaces, "   ");
  assert.strictEqual(clearedSearch.workspaces, workspaces);
  assert.equal(clearedSearch.emptyState, null);
});

test("Workspace search keeps no-authorised-workspaces and no-search-results distinct", () => {
  const workspaces = [
    { id: "company", name: "Compimento Incorporated", workspaceTypeLabel: "Company" },
  ];

  assert.deepEqual(searchOperationalWorkspaces([], ""), {
    workspaces: [],
    emptyState: "no-authorised-workspaces",
  });
  assert.deepEqual(searchOperationalWorkspaces(workspaces, "unrelated"), {
    workspaces: [],
    emptyState: "no-search-results",
  });
  assert.deepEqual(
    searchOperationalWorkspaces(workspaces, "company").workspaces,
    workspaces,
  );
});

test("Workspace card preserves selected Workspace context and renders the mapped type label", () => {
  const page = fs.readFileSync(
    path.resolve(__dirname, "../app/workspaces/page.tsx"),
    "utf8",
  );

  assert.match(
    page,
    /href={`\/client\/dashboard\?workspace=\${encodeURIComponent\(workspace\.id\)}`}/,
  );

  assert.match(
    page,
    /href={`\/monitored-records\?workspace=\${encodeURIComponent\(workspace\.id\)}`}/,
  );

  assert.match(
    page,
    /workspace\.role === "assistant_consultant"/,
  );

  assert.match(
    page,
    /\{workspace\.workspaceTypeLabel\}/,
  );
});
