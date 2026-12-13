/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    const base = path.resolve(__dirname, "..", request.slice(2));
    request = fs.existsSync(`${base}.tsx`) ? `${base}.tsx` : `${base}.ts`;
  }
  return resolveFilename.call(this, request, parent, isMain, options);
};
for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    const source = fs.readFileSync(filename, "utf8");
    const ts = require("typescript");
    const output = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
    module._compile(output, filename);
  };
}

const {
  getWorkspaceNavigationItems,
  getWorkspaceNavigationLabels,
  isWorkspaceNavigationItemActive,
  isWorkspaceNavigationLabel,
} = require("./workspaceNavigation.ts");
const {
  getGlobalNavigationItems,
} = require("./globalNavigation.ts");

test("Workspace navigation labels include the approved client route order", () => {
  const labels = getWorkspaceNavigationLabels();
  assert.deepEqual(Array.from(labels), [
    "Overview",
    "Monitored Records",
    "Work / Tasks",
    "Workspace Objectives",
    "Documents",
    "Reports",
    "Audit History",
  ]);
  assert.equal(labels.length, 7);
});

test("Manager client Workspace sees all seven items with correct routes", () => {
  const items = getWorkspaceNavigationItems("manager");
  assert.equal(items.length, 7);
  assert.deepEqual(items.map((i) => i.label), [
    "Overview",
    "Monitored Records",
    "Work / Tasks",
    "Workspace Objectives",
    "Documents",
    "Reports",
    "Audit History",
  ]);
  assert.equal(items[0].href, "/client/dashboard");
  assert.equal(items[1].href, "/client/records");
  assert.equal(items[2].href, "/client/work");
  assert.equal(items[3].href, "/client/workspace-objectives");
  assert.equal(items[4].href, null);
  assert.equal(items[5].href, "/client/reports");
  assert.equal(items[6].href, "/client/audit-history");
});

test("Member client Workspace sees same seven items", () => {
  const items = getWorkspaceNavigationItems("member");
  assert.equal(items.length, 7);
  assert.deepEqual(items.map((i) => i.label), [
    "Overview",
    "Monitored Records",
    "Work / Tasks",
    "Workspace Objectives",
    "Documents",
    "Reports",
    "Audit History",
  ]);
  assert.equal(items[0].href, "/client/dashboard");
  assert.equal(items[1].href, "/client/records");
  assert.equal(items[2].href, "/client/work");
  assert.equal(items[3].href, "/client/workspace-objectives");
  assert.equal(items[4].href, null);
  assert.equal(items[5].href, "/client/reports");
  assert.equal(items[6].href, "/client/audit-history");
});

test("Consultant Workspace sees all six items with existing routes", () => {
  const items = getWorkspaceNavigationItems("consultant");
  assert.equal(items.length, 6);
  assert.deepEqual(items.map((i) => i.label), [
    "Overview",
    "Monitored Records",
    "Work / Tasks",
    "Documents",
    "Reports",
    "Audit History",
  ]);
  assert.equal(items[0].href, "/dashboard");
  assert.equal(items[1].href, "/monitored-records");
  assert.equal(items[2].href, "/work");
  assert.equal(items[3].href, null);
  assert.equal(items[4].href, "/reports");
  assert.equal(items[5].href, "/audit-history");
});

test("Team Performance is global and is not placed inside Workspace navigation", () => {
  const workspaceId = "65648708-cf21-4de2-855f-814256f58e88";
  for (const workspaceType of ["company", "department", "project", "property", "fleet", "personal", "other", "client"]) {
    const items = getWorkspaceNavigationItems("manager", workspaceId, workspaceType);
    assert.equal(items.some((item) => item.label === "Team Performance"), false, workspaceType);
  }
});

test("Workspace Objectives appears between Work / Tasks and Documents for every client Workspace", () => {
  const workspaceId = "65648708-cf21-4de2-855f-814256f58e88";
  const workspaceTypes = ["company", "department", "project", "property", "fleet", "personal", "other", "client"];
  for (const role of ["manager", "member"]) {
    for (const workspaceType of workspaceTypes) {
      const items = getWorkspaceNavigationItems(role, workspaceId, workspaceType);
      assert.deepEqual(items.map((item) => item.label).slice(2, 5), [
        "Work / Tasks",
        "Workspace Objectives",
        "Documents",
      ]);
      const objectives = items.find((item) => item.label === "Workspace Objectives");
      assert.ok(objectives);
      assert.equal(objectives.href, `/client/workspace-objectives?workspace=${workspaceId}`);
    }
  }
  const withoutSelection = getWorkspaceNavigationItems("member").find(
    (item) => item.label === "Workspace Objectives",
  );
  assert.equal(withoutSelection?.href, "/client/workspace-objectives");
});

test("Documents requires a selected Workspace for client roles and stays disabled for other roles", () => {
  const workspaceId = "65648708-cf21-4de2-855f-814256f58e88";
  for (const role of ["manager", "member"]) {
    const itemsWithoutWorkspace = getWorkspaceNavigationItems(role);
    const disabled = itemsWithoutWorkspace.find((i) => i.label === "Documents");
    assert.ok(disabled, `Documents item exists for role: ${role}`);
    assert.equal(disabled.href, null, `Documents has no href without Workspace for role: ${role}`);

    const items = getWorkspaceNavigationItems(role, workspaceId);
    const documents = items.find((i) => i.label === "Documents");
    const objectives = items.find((i) => i.label === "Workspace Objectives");
    assert.ok(documents, `Documents item exists for role: ${role}`);
    assert.equal(documents.href, `/client/documents?workspace=${workspaceId}`, `Documents preserves Workspace for role: ${role}`);
    assert.ok(objectives, `Workspace Objectives item exists for role: ${role}`);
    assert.equal(objectives.href, `/client/workspace-objectives?workspace=${workspaceId}`, `Workspace Objectives preserves Workspace for role: ${role}`);
  }
  for (const role of ["consultant", "admin"]) {
    const items = getWorkspaceNavigationItems(role, workspaceId);
    const documents = items.find((i) => i.label === "Documents");
    assert.ok(documents, `Documents item exists for role: ${role}`);
    assert.equal(documents.href, null, `Documents remains disabled for role: ${role}`);
  }
});

test("Client Audit History uses the Workspace route", () => {
  for (const role of ["manager", "member"]) {
    const items = getWorkspaceNavigationItems(role);
    const auditHistory = items.find((i) => i.label === "Audit History");
    assert.ok(auditHistory, `Audit History item exists for role: ${role}`);
    assert.equal(auditHistory.href, "/client/audit-history", `Audit History uses the client route for role: ${role}`);
  }
});

test("Workspace-scoped Reports and Audit History preserve the selected Workspace", () => {
  for (const role of ["manager", "member"]) {
    const items = getWorkspaceNavigationItems(role, "org-a");

    const reports = items.find(
      (item) => item.label === "Reports",
    );

    const auditHistory = items.find(
      (item) => item.label === "Audit History",
    );

    assert.ok(reports);
    assert.ok(auditHistory);

    assert.equal(
      reports.href,
      "/client/reports?workspace=org-a",
    );

    assert.equal(
      auditHistory.href,
      "/client/audit-history?workspace=org-a",
    );
  }
});
test("Consultant Audit History uses existing authorised route", () => {
  const items = getWorkspaceNavigationItems("consultant");
  const auditHistory = items.find((i) => i.label === "Audit History");
  assert.ok(auditHistory);
  assert.equal(auditHistory.href, "/audit-history");
});

test("disabled items have no href", () => {
  const managerItems = getWorkspaceNavigationItems("manager");
  const disabledItems = managerItems.filter((i) => !i.href);
  assert.ok(disabledItems.length > 0);
  assert.ok(disabledItems.some((i) => i.label === "Documents"));
  for (const item of disabledItems) {
    assert.equal(item.href, null);
  }
});

test("active-route matching returns false for disabled items", () => {
  const active1 = isWorkspaceNavigationItemActive("/client/dashboard", null);
  const active2 = isWorkspaceNavigationItemActive("/audit-history", null);
  assert.equal(active1, false);
  assert.equal(active2, false);
});

test("active-route matching correctly identifies active routes", () => {
  assert.ok(isWorkspaceNavigationItemActive("/client/dashboard", "/client/dashboard"));
  assert.ok(isWorkspaceNavigationItemActive("/client/dashboard/subpage", "/client/dashboard"));
  assert.ok(isWorkspaceNavigationItemActive("/client/records", "/client/records"));
  assert.ok(isWorkspaceNavigationItemActive("/client/records/123", "/client/records"));
  assert.ok(!isWorkspaceNavigationItemActive("/client/work", "/client/records"));
});

test("isWorkspaceNavigationLabel validates labels", () => {
  assert.ok(isWorkspaceNavigationLabel("Overview"));
  assert.ok(isWorkspaceNavigationLabel("Monitored Records"));
  assert.ok(isWorkspaceNavigationLabel("Work / Tasks"));
  assert.ok(isWorkspaceNavigationLabel("Workspace Objectives"));
  assert.ok(isWorkspaceNavigationLabel("Documents"));
  assert.ok(isWorkspaceNavigationLabel("Reports"));
  assert.ok(isWorkspaceNavigationLabel("Audit History"));
  assert.ok(!isWorkspaceNavigationLabel("Settings"));
  assert.ok(!isWorkspaceNavigationLabel("Account"));
  assert.ok(!isWorkspaceNavigationLabel("Invalid"));
});

test("Workspace navigation labels are not included in GlobalNavigation", () => {
  const globalAccess = {
    platformRoles: ["main_consultant"],
    memberships: [{ role: "assistant_consultant" }],
  };
  const globalItems = getGlobalNavigationItems(globalAccess);
  const globalLabels = globalItems.map((i) => i.label);
  const workspaceLabels = getWorkspaceNavigationLabels();

  for (const label of workspaceLabels) {
    assert.ok(!globalLabels.includes(label), `Workspace label "${label}" should not be in GlobalNavigation`);
  }
});

test("GlobalNavigation remains unchanged from Phase 3.3", () => {
  const access = {
    platformRoles: ["main_consultant"],
    memberships: [{ role: "assistant_consultant" }],
  };
  const items = getGlobalNavigationItems(access);
  assert.equal(items.length, 6);
  assert.deepEqual(items.map((i) => i.label), [
    "Dashboard",
    "Workspaces",
    "Calendar",
    "Reminders",
    "Settings",
    "Account",
  ]);
});

test("GlobalNavigation contains no Workspace-scoped identity", () => {
  const access = {
    platformRoles: [],
    memberships: [{ role: "client_user" }],
  };
  const items = getGlobalNavigationItems(access);
  const json = JSON.stringify(items);
  assert.ok(!json.includes("Test Company"));
  assert.ok(!json.includes("Sample Logistics"));
  assert.ok(!json.includes("Organisation"));
});

test("Manager and Member have identical Workspace navigation items", () => {
  const managerItems = getWorkspaceNavigationItems("manager");
  const memberItems = getWorkspaceNavigationItems("member");
  assert.deepEqual(managerItems, memberItems);
});

test("Admin role uses consultant Workspace navigation", () => {
  const adminItems = getWorkspaceNavigationItems("admin");
  const consultantItems = getWorkspaceNavigationItems("consultant");
  assert.deepEqual(adminItems, consultantItems);
});

test("all items have labels matching getWorkspaceNavigationLabels", () => {
  const labels = new Set(getWorkspaceNavigationLabels());
  for (const role of ["manager", "member", "consultant", "admin"]) {
    const items = getWorkspaceNavigationItems(role);
    for (const item of items) {
      assert.ok(labels.has(item.label), `Item label "${item.label}" not in canonical labels`);
    }
  }
});

test("no Workspace name is included in navigation item labels", () => {
  const fixtureNames = ["Test Company", "Sample Logistics", "Demo Construction"];
  for (const role of ["manager", "member", "consultant", "admin"]) {
    const items = getWorkspaceNavigationItems(role);
    const json = JSON.stringify(items);
    for (const name of fixtureNames) {
      assert.ok(!json.includes(name), `Fixture name "${name}" found in ${role} navigation`);
    }
  }
});
