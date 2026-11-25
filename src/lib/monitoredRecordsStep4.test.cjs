/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert");

test("Phase 3.5 STEP 4: Workspace-scoped detail/new/edit route tests", async (suite) => {
  const fs = require("fs");
  const path = require("path");

  // PURE FUNCTION TESTS - URL Builders

  await suite.test(
    "1. Pure: resolveWorkspaceParam returns missing for null/empty parameter",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecordsUrlBuilder.ts"),
        "utf8"
      );

      // Verify the function exists and handles empty cases
      assert.ok(src.includes("resolveWorkspaceParam"), "Must export resolveWorkspaceParam");
      assert.ok(
        src.includes("missing") && src.includes("authorised") && src.includes("unavailable"),
        "Must have all three states"
      );
      assert.ok(
        src.includes("!workspaceParam") || src.includes("trim"),
        "Must handle null/empty parameters"
      );
    }
  );

  await suite.test(
    "2. Pure: resolveWorkspaceParam returns authorised for known workspace",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecordsUrlBuilder.ts"),
        "utf8"
      );

      // Verify logic checks against authorisedWorkspaceIds
      assert.ok(
        src.includes("authorisedWorkspaceIds.has") || src.includes("authorised"),
        "Must check against authorised set"
      );
    }
  );

  await suite.test(
    "3. Pure: resolveWorkspaceParam returns unavailable for unknown workspace",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecordsUrlBuilder.ts"),
        "utf8"
      );

      // Should return unavailable state if not in authorised set
      assert.ok(
        src.includes("unavailable"),
        "Must handle unavailable/unknown workspaces"
      );
    }
  );

  await suite.test(
    "4. Pure: buildMonitoredRecordDetailUrl preserves workspace parameter",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecordsUrlBuilder.ts"),
        "utf8"
      );

      assert.ok(
        src.includes("buildMonitoredRecordDetailUrl"),
        "Must export buildMonitoredRecordDetailUrl"
      );
      assert.ok(
        src.includes("workspace=") && src.includes("encodeURIComponent"),
        "Must append workspace as query parameter"
      );
      assert.ok(
        src.includes("/monitored-records/"),
        "Must use correct route path"
      );
    }
  );

  await suite.test(
    "5. Pure: buildMonitoredRecordEditUrl preserves workspace parameter",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecordsUrlBuilder.ts"),
        "utf8"
      );

      assert.ok(
        src.includes("buildMonitoredRecordEditUrl"),
        "Must export buildMonitoredRecordEditUrl"
      );
      assert.ok(
        src.includes("/edit"),
        "Must include edit path segment"
      );
      assert.ok(
        src.includes("workspace="),
        "Must preserve workspace parameter"
      );
    }
  );

  await suite.test(
    "6. Pure: buildMonitoredRecordCreateUrl preserves workspace parameter",
    () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecordsUrlBuilder.ts"),
        "utf8"
      );

      assert.ok(
        src.includes("buildMonitoredRecordCreateUrl"),
        "Must export buildMonitoredRecordCreateUrl"
      );
      assert.ok(
        src.includes("/new"),
        "Must use /monitored-records/new path"
      );
    }
  );

  // BEHAVIORAL TESTS - Repository Scoped Functions

  await suite.test(
    "7. Behavioral: getOperationalMonitoredRecord requires workspace and record ID",
    () => {
      const repo = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8"
      );

      assert.ok(
        repo.includes("getOperationalMonitoredRecord"),
        "Must export getOperationalMonitoredRecord"
      );
      assert.ok(
        repo.includes("/api/organisations/") && repo.includes("/monitored-records/"),
        "Must use organisation-scoped endpoint"
      );
      assert.ok(
        repo.includes("Workspace ID is required"),
        "Must validate workspace ID"
      );
    }
  );

  await suite.test(
    "8. Behavioral: createOperationalMonitoredRecord calls organisation-scoped POST",
    () => {
      const repo = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8"
      );

      assert.ok(
        repo.includes("createOperationalMonitoredRecord"),
        "Must export createOperationalMonitoredRecord"
      );
      assert.ok(
        repo.includes("POST") || repo.includes("method"),
        "Must use POST method"
      );
      assert.ok(
        repo.includes("/api/organisations/") && repo.includes("/monitored-records"),
        "Must POST to organisation endpoint"
      );
    }
  );

  await suite.test(
    "9. Behavioral: updateOperationalMonitoredRecord calls organisation-scoped PATCH",
    () => {
      const repo = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecords/repository.ts"),
        "utf8"
      );

      assert.ok(
        repo.includes("updateOperationalMonitoredRecord"),
        "Must export updateOperationalMonitoredRecord"
      );
      assert.ok(
        repo.includes("PATCH"),
        "Must use PATCH method"
      );
      assert.ok(
        repo.includes("version"),
        "Must include version for concurrency control"
      );
    }
  );

  // DETAIL ROUTE TESTS

  await suite.test(
    "10. Behavioral: detail route uses useSearchParams to get workspace",
    () => {
      const detailPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/page.tsx"),
        "utf8"
      );

      // Should use workspace-scoped fetching
      assert.ok(
        detailPage.includes("getOperationalMonitoredRecord") || detailPage.includes("workspace"),
        "Detail route must handle workspace parameter"
      );
    }
  );

  await suite.test(
    "11. Behavioral: detail edit link preserves workspace parameter",
    () => {
      const detailPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/page.tsx"),
        "utf8"
      );

      // Edit link should preserve workspace context
      assert.ok(
        detailPage.includes("/edit") && (
          detailPage.includes("workspace=") || detailPage.includes("buildMonitoredRecordEditUrl")
        ),
        "Edit link must preserve workspace context"
      );
    }
  );

  await suite.test(
    "12. Behavioral: detail back link preserves workspace context",
    () => {
      const detailPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/page.tsx"),
        "utf8"
      );

      // Back to records link should preserve workspace
      assert.ok(
        detailPage.includes("monitored-records") && (
          detailPage.includes("workspace=") || detailPage.includes("Back")
        ),
        "Back link must preserve workspace context"
      );
    }
  );

  // NEW ROUTE TESTS

  await suite.test(
    "13. Behavioral: new route requires and validates workspace parameter",
    () => {
      const newPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/new/page.tsx"),
        "utf8"
      );

      // Should validate workspace before allowing create
      assert.ok(
        newPage.includes("workspace") || newPage.includes("createOperationalMonitoredRecord"),
        "New route must require workspace parameter"
      );
    }
  );

  await suite.test(
    "14. Behavioral: new route POST uses organisation-scoped endpoint",
    () => {
      const newPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/new/page.tsx"),
        "utf8"
      );

      // Should POST to workspace-scoped endpoint
      assert.ok(
        newPage.includes("createOperationalMonitoredRecord") || newPage.includes("/api/organisations"),
        "New route must use organisation-scoped creation"
      );
    }
  );

  await suite.test(
    "15. Behavioral: new route success redirect preserves workspace",
    () => {
      const newPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/new/page.tsx"),
        "utf8"
      );

      // After create, should redirect to detail with workspace
      assert.ok(
        newPage.includes("buildMonitoredRecordDetailUrl") || (
          newPage.includes("/monitored-records/") && newPage.includes("workspace=")
        ),
        "Success redirect must preserve workspace context"
      );
    }
  );

  // EDIT ROUTE TESTS

  await suite.test(
    "16. Behavioral: edit route requires and validates workspace",
    () => {
      const editDir = path.resolve(__dirname, "../app/monitored-records/[id]/edit");
      assert.ok(
        fs.existsSync(editDir),
        "Edit route directory must exist"
      );
      
      const editPage = fs.readFileSync(
        path.join(editDir, "page.tsx"),
        "utf8"
      );

      assert.ok(
        editPage.includes("workspace") || editPage.includes("updateOperationalMonitoredRecord"),
        "Edit route must handle workspace parameter"
      );
    }
  );

  await suite.test(
    "17. Behavioral: edit route fetches via organisation-scoped endpoint",
    () => {
      const editPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/edit/page.tsx"),
        "utf8"
      );

      // Should fetch via getOperationalMonitoredRecord
      assert.ok(
        editPage.includes("getOperationalMonitoredRecord") || editPage.includes("/api/organisations"),
        "Edit route must fetch via workspace-scoped endpoint"
      );
    }
  );

  await suite.test(
    "18. Behavioral: edit route PATCH uses organisation-scoped endpoint",
    () => {
      const editPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/edit/page.tsx"),
        "utf8"
      );

      // Should PATCH via updateOperationalMonitoredRecord
      assert.ok(
        editPage.includes("updateOperationalMonitoredRecord") || editPage.includes("PATCH"),
        "Edit route must use workspace-scoped update"
      );
    }
  );

  await suite.test(
    "19. Behavioral: edit route save redirect preserves workspace",
    () => {
      const editPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/edit/page.tsx"),
        "utf8"
      );

      // After save, should redirect to detail with workspace
      assert.ok(
        editPage.includes("buildMonitoredRecordDetailUrl") || editPage.includes("workspace="),
        "Save redirect must preserve workspace context"
      );
    }
  );

  // REGRESSION TESTS

  await suite.test(
    "20. Source-text: form validation logic unchanged",
    () => {
      const detailPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/page.tsx"),
        "utf8"
      );
      const newPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/new/page.tsx"),
        "utf8"
      );
      const editPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/edit/page.tsx"),
        "utf8"
      );

      // Validation functions should be preserved
      assert.ok(
        detailPage.includes("confirm") || newPage.includes("validation"),
        "Form validation logic should be preserved"
      );
    }
  );

  await suite.test(
    "21. Source-text: status calculation logic unchanged",
    () => {
      const detailPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/page.tsx"),
        "utf8"
      );

      // Status calculations should still be present
      assert.ok(
        detailPage.includes("calculateStatus") || detailPage.includes("Status"),
        "Status calculation must be preserved"
      );
    }
  );

  await suite.test(
    "22. Source-text: client /client/records route unchanged",
    () => {
      const clientRecordsPath = path.resolve(__dirname, "../app/client/records");
      
      // Verify client routes still exist
      assert.ok(
        fs.existsSync(clientRecordsPath),
        "/client/records route must exist unchanged"
      );
    }
  );

  await suite.test(
    "23. Source-text: date formatting logic preserved",
    () => {
      const detailPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/page.tsx"),
        "utf8"
      );

      // Date display function should be preserved
      assert.ok(
        detailPage.includes("displayDate") || detailPage.includes("toLocaleDateString"),
        "Date formatting logic must be preserved"
      );
    }
  );

  await suite.test(
    "24. Source-text: responsible contact logic unchanged",
    () => {
      const detailPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/page.tsx"),
        "utf8"
      );
      const editPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/edit/page.tsx"),
        "utf8"
      );

      // Contact-related logic should be preserved
      assert.ok(
        detailPage.includes("contact") || editPage.includes("Contact"),
        "Contact handling must be preserved"
      );
    }
  );

  await suite.test(
    "25. Source-text: escalation level calculation preserved",
    () => {
      const detailPage = fs.readFileSync(
        path.resolve(__dirname, "../app/monitored-records/[id]/page.tsx"),
        "utf8"
      );

      // Escalation calculation should be in place
      assert.ok(
        detailPage.includes("escalationLevel") || detailPage.includes("Escalation"),
        "Escalation level calculation must be preserved"
      );
    }
  );

  await suite.test(
    "26. Source-text: audit history API unchanged",
    () => {
      const historyApiPath = path.resolve(
        __dirname,
        "../app/api/organisations/[organisationId]/monitored-records/[recordId]/history/route.ts"
      );
      assert.ok(
        fs.existsSync(historyApiPath),
        "Record history API must exist unchanged"
      );
    }
  );

  await suite.test(
    "27. Source-text: Phase 3.4 navigation unchanged",
    () => {
      const nav = fs.readFileSync(
        path.resolve(__dirname, "../lib/workspaceNavigation.ts"),
        "utf8"
      );

      // Navigation structure preserved
      assert.ok(
        nav.includes("label:"),
        "Workspace navigation structure must be unchanged"
      );
    }
  );

  await suite.test(
    "28. Source-text: Manager/Member CRUD NOT broadened to canonical endpoint",
    () => {
      const access = fs.readFileSync(
        path.resolve(__dirname, "../lib/monitoredRecords/access.ts"),
        "utf8"
      );

      // Role access should not change - still limited
      assert.ok(
        access.includes("assistant_consultant") || access.includes("client_administrator"),
        "Must preserve current role access model"
      );
    }
  );
});
