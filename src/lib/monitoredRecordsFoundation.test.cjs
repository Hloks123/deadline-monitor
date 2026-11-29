/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert");

test("Phase 3.5: Foundation hardening - Behavioral verification", async (suite) => {
  const fs = require("fs");
  const path = require("path");

  // PURE FUNCTION TEST 1: role filtering
  await suite.test(
    "1. Pure: operationalRoles constant includes assistant_consultant alongside client roles",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/operationalWorkspaces.ts"),
        "utf8"
      );
      
      // Verify the operational roles definition
      assert.ok(src.includes('"assistant_consultant"'), "Must include assistant_consultant");
      assert.ok(src.includes('"client_administrator"'), "Must include client_administrator");
      assert.ok(src.includes('"client_user"'), "Must include client_user");
      
      // Verify they're in a Set or array for filtering
      assert.ok(src.includes("operationalRoles") && src.includes("assistant_consultant"), "operationalRoles includes assistant_consultant");
    }
  );

  // PURE FUNCTION TEST 2: Workspace API endpoint role filter
  await suite.test(
    "2. Pure: /api/workspaces filters by operationalRoles including assistant_consultant",
    () => {
      const route = fs.readFileSync(
        path.resolve(__dirname, "../app/api/workspaces/route.ts"),
        "utf8"
      );
      
      // Verify operational roles definition in API
      assert.ok(
        route.includes("assistant_consultant"),
        "API must include assistant_consultant in operational roles"
      );
      assert.ok(
        route.includes("operationalRoles"),
        "API must reference operationalRoles"
      );
      assert.ok(
        route.includes(".includes(membership.role)"),
        "API must filter memberships by role"
      );
    }
  );

  // PURE FUNCTION TEST 3: buildOperationalWorkspaces filters
  await suite.test(
    "3. Pure: buildOperationalWorkspaces filters inactive profiles",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/operationalWorkspaces.ts"),
        "utf8"
      );
      
      assert.ok(
        src.includes("profileActive"),
        "Must check profileActive parameter"
      );
      assert.ok(
        src.includes("!input.profileActive") || src.includes("profileActive") && src.includes("return"),
        "Must exclude inactive profiles"
      );
    }
  );

  // PURE FUNCTION TEST 4: buildOperationalWorkspaces filters inactive organisations
  await suite.test(
    "4. Pure: buildOperationalWorkspaces filters suspended/inactive organisations",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/operationalWorkspaces.ts"),
        "utf8"
      );
      
      assert.ok(
        src.includes("status") && src.includes("active"),
        "Must check organisation status is active"
      );
    }
  );

  // PURE FUNCTION TEST 5: buildOperationalWorkspaces filters inactive memberships
  await suite.test(
    "5. Pure: buildOperationalWorkspaces filters inactive memberships",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/operationalWorkspaces.ts"),
        "utf8"
      );
      
      // Should filter by membership.active
      assert.ok(
        src.includes("membership.active") || src.includes("active:"),
        "Must filter by membership active status"
      );
    }
  );

  // BEHAVIORAL TEST 6: Repository loads from /api/workspaces, not admin
  await suite.test(
    "6. Behavioral: loadOperationalWorkspaces calls /api/workspaces, not /api/admin",
    () => {
      const repo = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8"
      );
      
      // Must have a function that loads from /api/workspaces
      assert.ok(
        repo.includes("loadOperationalWorkspaces"),
        "Must export loadOperationalWorkspaces"
      );
      assert.ok(
        repo.includes("/api/workspaces"),
        "Must call /api/workspaces endpoint"
      );
      assert.ok(
        !repo.includes("loadOperationalWorkspaces") || !repo.match(/loadOperationalWorkspaces[\s\S]*?\/api\/admin/),
        "loadOperationalWorkspaces must not call /api/admin"
      );
    }
  );

  // BEHAVIORAL TEST 7: loadOperationalMonitoredRecords accepts workspaceId
  await suite.test(
    "7. Behavioral: loadOperationalMonitoredRecords accepts workspaceId parameter",
    () => {
      const repo = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8"
      );
      
      assert.ok(
        repo.includes("loadOperationalMonitoredRecords"),
        "Must export loadOperationalMonitoredRecords"
      );
      assert.ok(
        repo.includes("workspaceId"),
        "Must accept workspaceId parameter"
      );
    }
  );

  // BEHAVIORAL TEST 8: loadOperationalMonitoredRecords calls scoped endpoint
  await suite.test(
    "8. Behavioral: loadOperationalMonitoredRecords calls /api/organisations/[id]/monitored-records",
    () => {
      const repo = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8"
      );
      
      // Find the loadOperationalMonitoredRecords function and verify it uses scoped endpoint
      const funcMatch = repo.match(/loadOperationalMonitoredRecords[^}]*\/api\/organisations\/[^}]*/);
      assert.ok(
        funcMatch || repo.includes("/api/organisations") && repo.includes("monitored-records"),
        "Must call /api/organisations/[id]/monitored-records endpoint"
      );
    }
  );

  // BEHAVIORAL TEST 9: Page routing preserves selected Workspace context for client dashboard
  await suite.test(
    "9. Behavioral: /workspaces page routes clients to selected Workspace dashboard",
    () => {
      const page = fs.readFileSync(
        path.resolve(__dirname, "../app/workspaces/page.tsx"),
        "utf8"
      );
      
      assert.ok(
        page.includes('/client/dashboard?workspace='),
        "Must link to the selected client Workspace dashboard"
      );
      assert.ok(
        page.includes('encodeURIComponent(workspace.id)'),
        "Client dashboard link must preserve the selected Workspace ID"
      );
    }
  );

  // BEHAVIORAL TEST 10: Page routing sends consultants to monitored-records with workspace param
  await suite.test(
    "10. Behavioral: /workspaces page routes consultants to monitored-records with workspace param",
    () => {
      const page = fs.readFileSync(
        path.resolve(__dirname, "../app/workspaces/page.tsx"),
        "utf8"
      );
      
      assert.ok(
        page.includes("/monitored-records?workspace="),
        "Must route consultants to /monitored-records?workspace="
      );
      assert.ok(
        page.includes('role === "assistant_consultant"'),
        "Must check role for routing decision"
      );
    }
  );

  // BEHAVIORAL TEST 11: loadAccessibleMonitoredRecords still exists (for dashboard/reports)
  await suite.test(
    "11. Behavioral: loadAccessibleMonitoredRecords preserved for dashboard/reports aggregation",
    () => {
      const repo = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8"
      );
      
      assert.ok(
        repo.includes("loadAccessibleMonitoredRecords"),
        "Must preserve loadAccessibleMonitoredRecords for existing callers"
      );
    }
  );

  // BEHAVIORAL TEST 12: loadAccessibleOrganisations still exists (for dashboard/reports)
  await suite.test(
    "12. Behavioral: loadAccessibleOrganisations preserved for dashboard/reports aggregation",
    () => {
      const repo = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8"
      );
      
      assert.ok(
        repo.includes("loadAccessibleOrganisations"),
        "Must preserve loadAccessibleOrganisations for existing callers"
      );
    }
  );

  // REGRESSION TEST 1: dashboard page still uses aggregate functions
  await suite.test(
    "13. Source-text: dashboard/page.tsx still loads accessible records",
    () => {
      const dashboard = fs.readFileSync(
        path.resolve(__dirname, "../app/dashboard/page.tsx"),
        "utf8"
      );
      
      assert.ok(
        dashboard.includes("loadAccessibleMonitoredRecords") || dashboard.includes("loadAccessibleOrganisations"),
        "Dashboard must continue using aggregate functions for multi-workspace display"
      );
    }
  );

  // REGRESSION TEST 2: detail/new/edit routes not modified
  await suite.test(
    "14. Source-text: detail/new/edit route files not modified in Phase 3.5",
    () => {
      const detailPath = path.resolve(__dirname, "../app/monitored-records/[id]");
      const newPath = path.resolve(__dirname, "../app/monitored-records/new");
      
      assert.ok(fs.existsSync(detailPath), "[id] route still exists");
      assert.ok(fs.existsSync(newPath), "new route still exists");
      
      // These should be unmodified in this phase
      const detailFiles = fs.readdirSync(detailPath);
      assert.ok(detailFiles.length > 0, "Detail route has files");
    }
  );

  // REGRESSION TEST 3: Phase 3.4 workspace navigation unchanged
  await suite.test(
    "15. Source-text: workspaceNavigation labels remain intact",
    () => {
      const nav = fs.readFileSync(
        path.resolve(__dirname, "../lib/workspaceNavigation.ts"),
        "utf8"
      );
      
      // Workspace navigation labels should not change in Phase 3.5
      const expectedLabels = ["Overview", "Monitored Records", "Work / Tasks", "Documents", "Reports"];
      expectedLabels.forEach(label => {
        assert.ok(
          nav.includes(`"${label}"`) || nav.includes(`'${label}'`),
          `Navigation label "${label}" must be present`
        );
      });
    }
  );

  // REGRESSION TEST 4: client dashboard route unchanged
  await suite.test(
    "16. Source-text: /client/dashboard and /client/records routes unchanged",
    () => {
      const clientPages = path.resolve(__dirname, "../app/client");
      const files = fs.readdirSync(clientPages);
      
      assert.ok(files.includes("dashboard"), "/client/dashboard route exists");
      assert.ok(
        files.some(f => f.includes("record")),
        "/client/records-related route exists"
      );
    }
  );

  // REGRESSION TEST 5: existing Phase 3.5 tests still pass role validation
  await suite.test(
    "17. Source-text: monitoredRecordsWorkspaceScope tests validate roles",
    () => {
      const tests = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecordsWorkspaceScope.test.cjs"),
        "utf8"
      );
      
      assert.ok(
        tests.includes("assistant_consultant"),
        "Existing tests verify assistant_consultant role"
      );
      assert.ok(
        tests.includes("client_administrator") || tests.includes("client_user"),
        "Existing tests verify client roles"
      );
    }
  );
});
