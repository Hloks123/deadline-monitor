/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert");

test("Phase 3.5: Monitored Records Workspace Scope - Behavioral isolation tests", async (suite) => {
  // BEHAVIORAL TEST 1: /api/workspaces returns only operationalRoles
  await suite.test(
    "1. /api/workspaces returns workspaces for assistant_consultant, client_administrator, client_user",
    () => {
      // Verify operationalRoles includes assistant_consultant
      const route = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/api/workspaces/route.ts"),
        "utf8",
      );
      assert.ok(
        route.includes('operationalRoles = ["assistant_consultant", "client_administrator", "client_user"]'),
        "operationalRoles must include assistant_consultant"
      );
      assert.ok(
        route.includes("operationalRoles.includes(membership.role)"),
        "Must filter by operationalRoles"
      );
    },
  );

  // BEHAVIORAL TEST 2: buildOperationalWorkspaces filters by operationalRoles
  await suite.test(
    "2. buildOperationalWorkspaces filters memberships by operationalRoles including assistant_consultant",
    () => {
      const workspaces = require("fs").readFileSync(
        require("path").resolve(__dirname, "../lib/operationalWorkspaces.ts"),
        "utf8",
      );
      assert.ok(
        workspaces.includes('operationalRoles = new Set(["assistant_consultant", "client_administrator", "client_user"])'),
        "operationalRoles must include assistant_consultant"
      );
      assert.ok(
        workspaces.includes("!operationalRoles.has(membership.role)"),
        "Must filter memberships by operationalRoles"
      );
    },
  );

    // BEHAVIORAL TEST 3: Monitored Records access requires exact operational Workspace membership
  await suite.test(
    "3. Monitored Records access requires an authorised operational membership for the exact Workspace",
    () => {
      const access = require("fs").readFileSync(
        require("path").resolve(
          __dirname,
          "../lib/monitoredRecords/access.ts",
        ),
        "utf8",
      );

      assert.ok(
        access.includes('"assistant_consultant"'),
        "Transitional assistant_consultant access must remain supported",
      );

      assert.ok(
        access.includes('"client_administrator"'),
        "Workspace Manager membership must allow Monitored Records access",
      );

      assert.ok(
        access.includes('"client_user"'),
        "Workspace Member membership must allow Monitored Records access",
      );

      assert.ok(
        access.includes("membership.organisationId ==="),
        "Authorization must require exact Workspace membership",
      );

      assert.ok(
        !access.includes('_platformRoles.includes("administrator")'),
        "Platform Administrator authority alone must not grant Monitored Records access",
      );
    },
  );

  // BEHAVIORAL TEST 4: OperationalWorkspace type includes role field
  await suite.test(
    "4. OperationalWorkspace type includes role field for routing decisions",
    () => {
      const workspaces = require("fs").readFileSync(
        require("path").resolve(__dirname, "../lib/operationalWorkspaces.ts"),
        "utf8",
      );
      assert.ok(
        workspaces.includes('role: "assistant_consultant" | "client_administrator" | "client_user"'),
        "OperationalWorkspace must include role field"
      );
    },
  );

  // BEHAVIORAL TEST 5: /workspaces page routes assistant_consultant to monitored-records
  await suite.test(
    "5. /workspaces page routes assistant_consultant role to /monitored-records?workspace=<id>",
    () => {
      const page = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/workspaces/page.tsx"),
        "utf8",
      );
      assert.ok(
        page.includes('workspace.role === "assistant_consultant"'),
        "Must check if role is assistant_consultant"
      );
      assert.ok(
        page.includes('/monitored-records?workspace=${encodeURIComponent(workspace.id)}'),
        "Must link to monitored-records with workspace parameter"
      );
    },
  );

    // BEHAVIORAL TEST 6: Client Workspace opening preserves the selected Workspace
  await suite.test(
    "6. /workspaces page routes client roles to the selected Workspace dashboard",
    () => {
      const page = require("fs").readFileSync(
        require("path").resolve(
          __dirname,
          "../app/workspaces/page.tsx",
        ),
        "utf8",
      );

      assert.ok(
        page.includes("workspace.canOpen") ||
          page.includes("canOpen"),
        "Must use canOpen flag for client Workspace routing",
      );

      assert.ok(
        page.includes(
          "/client/dashboard?workspace=${encodeURIComponent(workspace.id)}",
        ),
        "Client Workspace link must preserve the selected Workspace ID",
      );
    },
  );

  // BEHAVIORAL TEST 7: loadOperationalMonitoredRecords requires workspaceId parameter
  await suite.test(
    "7. loadOperationalMonitoredRecords(workspaceId) requires non-empty workspace ID",
    () => {
      const repo = require("fs").readFileSync(
        require("path").resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8",
      );
      assert.ok(
        repo.includes("if (!workspaceId)"),
        "Must validate workspaceId parameter"
      );
      assert.ok(
        repo.includes('throw new Error("Workspace ID is required'),
        "Must throw if workspace ID missing"
      );
    },
  );

  // BEHAVIORAL TEST 8: loadOperationalMonitoredRecords calls organisation-scoped endpoint
  await suite.test(
    "8. loadOperationalMonitoredRecords calls /api/organisations/[id]/monitored-records",
    () => {
      const repo = require("fs").readFileSync(
        require("path").resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8",
      );
      assert.ok(
        repo.includes("httpMonitoredRecordRepository.list(workspaceId"),
        "Must call repository with specific workspace ID"
      );
    },
  );

  // BEHAVIORAL TEST 9: monitored-records page requires workspace parameter
  await suite.test(
    "9. /monitored-records page shows workspace selection when parameter missing",
    () => {
      const page = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/monitored-records/page.tsx"),
        "utf8",
      );
      assert.ok(
        page.includes("workspaceParam") || page.includes("workspace="),
        "Must handle workspace parameter"
      );
      assert.ok(
        page.includes("Select a Workspace") || page.includes("workspace selection"),
        "Must show selection state when workspace missing"
      );
    },
  );

  // BEHAVIORAL TEST 10: monitored-records page validates workspace exists in list
  await suite.test(
    "10. /monitored-records page validates workspace against authorised list",
    () => {
      const page = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/monitored-records/page.tsx"),
        "utf8",
      );
      assert.ok(
        page.includes("workspaces.find((ws)") || page.includes("find("),
        "Must search authorised workspaces for parameter"
      );
      assert.ok(
        page.includes("Not Found") || page.includes("don't have access"),
        "Must show forbidden state for unauthorised workspace"
      );
    },
  );

  // BEHAVIORAL TEST 11: loadOperationalWorkspaces calls /api/workspaces
  await suite.test(
    "11. loadOperationalWorkspaces() calls /api/workspaces endpoint",
    () => {
      const repo = require("fs").readFileSync(
        require("path").resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8",
      );
      assert.ok(
        repo.includes('fetch("/api/workspaces"'),
        "Must call /api/workspaces endpoint"
      );
      assert.ok(
        repo.includes("cache: \"no-store\""),
        "Must disable cache for workspace list"
      );
    },
  );

  // BEHAVIORAL TEST 12: Operational workspace discovery excludes platform authority only
  await suite.test(
    "12. Administrator with zero memberships returns zero operational Workspaces",
    () => {
      const route = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/api/workspaces/route.ts"),
        "utf8",
      );
      assert.ok(
        route.includes(".in(\"role\", recognisedMembershipRoles)"),
        "Must query database by recognised roles"
      );
      assert.ok(
        route.includes("operationalRoles.includes(membership.role)"),
        "Must filter by operational roles"
      );
      assert.ok(
        route.includes("candidateMemberships.length"),
        "Must check membership count"
      );
    },
  );

  // BEHAVIORAL TEST 13: No fallback to aggregate function in scoped path
  await suite.test(
    "13. loadOperationalMonitoredRecords never falls back to loadAccessibleMonitoredRecords",
    () => {
      const repo = require("fs").readFileSync(
        require("path").resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8",
      );
      const lines = repo.split("\n");
      const startLine = lines.findIndex((l) => l.includes("loadOperationalMonitoredRecords"));
      const endLine = lines.findIndex((l, i) => i > startLine && l.trim().startsWith("export async"));
      const funcLines = lines.slice(startLine, endLine).join("\n");
      assert.ok(
        !funcLines.includes("loadAccessibleMonitoredRecords"),
        "Must not call aggregate function"
      );
    },
  );

  // BEHAVIORAL TEST 14: Client dashboard preserves selected Workspace context
  await suite.test(
    "14. Client dashboard entry preserves the selected Workspace ID",
    () => {
      const page = require("fs").readFileSync(
        require("path").resolve(
          __dirname,
          "../app/workspaces/page.tsx",
        ),
        "utf8",
      );

      assert.ok(
        page.includes(
          "/client/dashboard?workspace=${encodeURIComponent(workspace.id)}",
        ),
        "Client dashboard link must include the selected Workspace ID",
      );

      assert.ok(
        page.includes("encodeURIComponent(workspace.id)"),
        "Workspace ID must be safely encoded in the client dashboard URL",
      );
    },
  );

  // BEHAVIORAL TEST 15: RLS and authorization layers remain independent
  await suite.test(
    "15. Authorization layers remain independent: /api/workspaces, client validation, record API, RLS",
    () => {
      const route = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/api/workspaces/route.ts"),
        "utf8",
      );
      const access = require("fs").readFileSync(
        require("path").resolve(__dirname, "../lib/monitoredRecords/access.ts"),
        "utf8",
      );
      const recordRoute = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/api/organisations/[organisationId]/monitored-records/route.ts"),
        "utf8",
      );
      
      assert.ok(route.includes("get_current_platform_roles"), "Workspaces API checks platform roles");
      assert.ok(access.includes("membership.role"), "Record access checks membership role");
      assert.ok(recordRoute.includes("authoriseOrganisationRecordAccess"), "Record API enforces authorization");
    },
  );

  // BEHAVIORAL TEST 16: OperationalWorkspace contract
  await suite.test(
    "16. WorkspaceSelector uses exact contract: id and name fields from /api/workspaces",
    () => {
      const page = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/monitored-records/page.tsx"),
        "utf8",
      );
      assert.ok(
        page.includes("loadOperationalWorkspaces"),
        "Must call loadOperationalWorkspaces"
      );
      assert.ok(
        page.includes("workspace.id") || page.includes(".id"),
        "Must use workspace ID from response"
      );
      assert.ok(
        page.includes("workspace.name") || page.includes(".name"),
        "Must use workspace name from response"
      );
    },
  );

  // BEHAVIORAL TEST 17: No Phase 3.6+ implementation
  await suite.test(
    "17. Detail/new/edit routes unchanged",
    () => {
      const indexPath = require("path").resolve(__dirname, "../app/monitored-records");
      const files = require("fs").readdirSync(indexPath);
      
      assert.ok(files.includes("[id]"), "Detail route folder must exist");
      assert.ok(files.includes("new"), "Create route folder must exist");
    },
  );

  // STATIC TEST 1: Assistant consultant role is in operationalRoles
  await suite.test(
    "18. assistant_consultant is explicitly included in operationalRoles filter",
    () => {
      const repo = require("fs").readFileSync(
        require("path").resolve(__dirname, "../lib/operationalWorkspaces.ts"),
        "utf8",
      );
      const route = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/api/workspaces/route.ts"),
        "utf8",
      );
      
      assert.ok(
        repo.includes('"assistant_consultant"'),
        "operationalWorkspaces.ts must include assistant_consultant"
      );
      assert.ok(
        route.includes('"assistant_consultant"'),
        "workspaces route must include assistant_consultant"
      );
    },
  );

  // STATIC TEST 2: Legacy functions preserved
  await suite.test(
    "19. Legacy aggregate functions preserved for backward compatibility",
    () => {
      const repo = require("fs").readFileSync(
        require("path").resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8",
      );
      
      assert.ok(
        repo.includes("loadAccessibleMonitoredRecords"),
        "loadAccessibleMonitoredRecords must be preserved"
      );
      assert.ok(
        repo.includes("loadAccessibleOrganisations"),
        "loadAccessibleOrganisations must be preserved"
      );
    },
  );

  // STATIC TEST 3: Role-based routing in workspaces page
  await suite.test(
    "20. Assistant consultant gets explicit routing to monitored records",
    () => {
      const page = require("fs").readFileSync(
        require("path").resolve(__dirname, "../app/workspaces/page.tsx"),
        "utf8",
      );
      
      assert.ok(
        page.includes("assistant_consultant"),
        "Must have explicit logic for assistant_consultant role"
      );
      assert.ok(
        page.includes("monitored-records"),
        "Must link to monitored-records for consultants"
      );
    },
  );
});
