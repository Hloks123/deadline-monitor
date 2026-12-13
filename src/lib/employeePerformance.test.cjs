/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("Team Performance migration remains additive and Workspace-scoped", () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/20261212140000_employee_performance.sql"),
    "utf8",
  );
  assert.match(migration, /CREATE TABLE public\.employee_departments/);
  assert.match(migration, /CREATE TABLE public\.employee_department_memberships/);
  assert.match(migration, /CREATE TABLE public\.employee_individual_targets/);
  assert.match(migration, /CREATE TABLE public\.employee_team_targets/);
  assert.match(migration, /CREATE TABLE public\.employee_attendance_records/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON/);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON/);
});

test("Workspace objective API stays guarded while the Global Team Performance page is available", () => {
  const route = fs.readFileSync(
    path.resolve(__dirname, "../app/api/client/employee-performance/route.ts"),
    "utf8",
  );
  const page = fs.readFileSync(
    path.resolve(__dirname, "../app/client/workspace-objectives/page.tsx"),
    "utf8",
  );
  assert.match(route, /authorizeClientWork/);
  assert.match(route, /row\.user_id === access\.userId/);
  assert.match(route, /Only the Workspace Manager can create departments/);
  assert.match(route, /You can submit progress only for your own targets/);
  assert.match(page, /Workspace Objectives/);
  const globalPage = fs.readFileSync(
    path.resolve(__dirname, "../app/team-performance/page.tsx"),
    "utf8",
  );
  assert.match(globalPage, /TeamPerformanceView/);
  assert.match(page, /Individual targets/);
  assert.match(page, /Attendance register/);
});

test("Workspace objectives fail closed before writes when schema or active Workspace membership is missing", () => {
  const route = fs.readFileSync(
    path.resolve(__dirname, "../app/api/client/employee-performance/route.ts"),
    "utf8",
  );
  const post = route.slice(route.indexOf("export async function POST"));
  const schemaCheck = post.indexOf("requireEmployeePerformanceSchema(admin, membership.organisationId)");
  const firstWrite = post.indexOf(".insert(");
  assert.ok(schemaCheck >= 0);
  assert.ok(firstWrite > schemaCheck);
  assert.match(route, /TEAM_PERFORMANCE_SCHEMA_UNAVAILABLE/);
  assert.match(route, /requireActiveWorkspaceUsers\(admin, membership\.organisationId, \[body\.assignedUserId\]\)/);
  assert.match(route, /Select active members of this Workspace only/);
});

test("Workspace creation copy removes Client and provides post-creation actions", () => {
  const page = fs.readFileSync(
    path.resolve(__dirname, "../app/workspaces/page.tsx"),
    "utf8",
  );
  assert.doesNotMatch(page, /<option value="client">/);
  assert.doesNotMatch(page, /Example: TNM Cargo/);
  assert.match(page, /placeholder="Enter Workspace name"/);
  assert.match(page, /Create a separate Workspace for your company, department, project or other work/);
  assert.match(page, /Workspace created successfully/);
  assert.match(page, /Add Members/);
  assert.match(page, /Go to Workspace/);
});

test("Team / Access includes existing-user assignment and pending invitation controls", () => {
  const teamRoute = fs.readFileSync(
    path.resolve(__dirname, "../app/api/client/team/route.ts"),
    "utf8",
  );
  const teamPage = fs.readFileSync(
    path.resolve(__dirname, "../app/client/team/page.tsx"),
    "utf8",
  );
  assert.match(teamRoute, /create_workspace_invitation/);
  assert.match(teamRoute, /cancel_workspace_invitation/);
  assert.match(teamRoute, /canManage/);
  assert.match(teamPage, /Add Existing User/);
  assert.match(teamPage, /Invite User/);
  assert.match(teamPage, /Pending invitations/);
  assert.match(teamPage, /Cancel invitation/);
});
