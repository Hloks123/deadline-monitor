/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const validation = require(path.join(__dirname, "taskChecklistPackages.ts"));
Module._load = originalLoad;

const validMember = "8b951a50-342c-4bd0-8c55-3b202f72ea93";

test("checklist package and step fields enforce their lengths, dates, and status values", () => {
  assert.equal(validation.isChecklistPackageTitle("  Payroll close  "), true);
  assert.equal(validation.isChecklistPackageTitle("  "), false);
  assert.equal(validation.isChecklistPackageTitle("x".repeat(201)), false);
  assert.equal(validation.isChecklistStepTitle("Submit returns"), true);
  assert.equal(validation.isChecklistStepTitle("x".repeat(501)), false);
  assert.equal(validation.isChecklistPackageDescription("x".repeat(2000)), true);
  assert.equal(validation.isChecklistPackageDescription("x".repeat(2001)), false);
  assert.equal(validation.isChecklistPackageDate("2026-02-28"), true);
  assert.equal(validation.isChecklistPackageDate("2026-02-30"), false);
  assert.equal(validation.isChecklistPackageDate("0000-01-01"), false);
  assert.equal(validation.isChecklistPackageStatus("Reopened"), true);
  assert.equal(validation.isChecklistPackageStatus("Deleted"), false);
});

test("responsible members must be unique valid Workspace user IDs", () => {
  assert.equal(validation.isChecklistResponsibleMemberList([validMember]), true);
  assert.equal(validation.isChecklistResponsibleMemberList([]), true);
  assert.equal(validation.isChecklistResponsibleMemberList([validMember, validMember]), false);
  assert.equal(validation.isChecklistResponsibleMemberList(["not-a-user"]), false);
});

test("the workspace keeps checklist packages behind an explicit flag and retains its exports", () => {
  const component = fs.readFileSync(
    path.join(__dirname, "../components/client/work/ClientTaskWorkspace.tsx"),
    "utf8",
  );
  assert.match(component, /NEXT_PUBLIC_PHASE5_TASK_CHECKLIST_PACKAGES_ENABLED === "true"/);
  assert.match(component, /if \(checklistPackagesEnabled\)/);
  assert.match(component, /type="date" required value=\{packageTargetDate\}/);
  assert.match(component, /Required step deadline/);
  assert.match(component, /Completion and reopen history/);
  assert.match(component, /Task checklist package/);
  for (const format of ["xlsx", "docx", "pdf"]) {
    assert.match(component, new RegExp(`exportChecklist\\("${format}"\\)`));
  }
  assert.match(component, /window\.print\(\)/);
});

test("package routes validate live membership and private attachment content", () => {
  const base = path.join(__dirname, "../app/api/client/tasks/[taskId]/workspace/checklists/packages");
  const createRoute = fs.readFileSync(path.join(base, "route.ts"), "utf8");
  const commentRoute = fs.readFileSync(path.join(base, "[checklistId]/comments/route.ts"), "utf8");
  const updateRoute = fs.readFileSync(path.join(base, "[checklistId]/route.ts"), "utf8");
  const attachmentRoute = fs.readFileSync(path.join(base, "[checklistId]/attachments/route.ts"), "utf8");
  assert.match(createRoute, /await areActiveTaskWorkspaceMembers\(context, responsiblePersonIds\)/);
  assert.match(updateRoute, /await areActiveTaskWorkspaceMembers\(context, body\.responsiblePersonIds\)/);
  assert.match(createRoute, /checklistPackagesEnabled\(\)/);
  assert.match(commentRoute, /body\.stepId/);
  assert.match(commentRoute, /\.eq\("checklist_id", checklistId\)/);
  assert.match(commentRoute, /step_id: stepId/);
  assert.match(commentRoute, /await context\.admin[\s\S]*\.eq\("checklist_id", checklistId\)[\s\S]*\.eq\("id", stepId\)/);
  assert.match(commentRoute, /Checklist step not found/);
  const component = fs.readFileSync(
    path.join(__dirname, "../components/client/work/ClientTaskWorkspace.tsx"),
    "utf8",
  );
  assert.match(component, /Step comments/);
  assert.match(component, /entry\.step_id === step\.id/);
  assert.match(attachmentRoute, /validateTaskEvidenceFile\(file\.name, file\.type, bytes\)/);
  assert.match(attachmentRoute, /storage\.from\(bucket\)\.upload\(path, bytes/);
  assert.match(attachmentRoute, /storage\.from\(bucket\)\.remove\(\[path\]\)/);
});

test("package schema is additive and records status transitions under private task storage", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "../../supabase/migrations/20261209180000_task_checklist_packages.sql"),
    "utf8",
  );
  assert.match(migration, /CREATE TABLE public\.organisation_task_workspace_checklists/);
  assert.match(migration, /target_date date NOT NULL/);
  assert.match(migration, /deadline date NOT NULL/);
  assert.match(migration, /record_task_checklist_package_status_change/);
  assert.match(migration, /organisation_task_workspace_checklist_package_history/);
  assert.match(migration, /public = false/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.%I FROM PUBLIC, anon, authenticated/);
  assert.doesNotMatch(migration, /DROP TABLE|TRUNCATE|DELETE FROM public\.organisation_task_workspace_checklist_items/i);
  const stepCommentMigration = fs.readFileSync(
    path.join(__dirname, "../../supabase/migrations/20261209181000_work_tracker_atomic_creation_and_checklist_step_comments.sql"),
    "utf8",
  );
  assert.match(stepCommentMigration, /ADD COLUMN step_id uuid/);
  assert.match(stepCommentMigration, /checklist_package_steps/);
  assert.match(stepCommentMigration, /REVOKE ALL ON FUNCTION public\.create_enhanced_work_tracker/);
  assert.match(stepCommentMigration, /GRANT DELETE ON public\.organisation_work_tracker_actions/);
  assert.match(stepCommentMigration, /create_enhanced_work_tracker/);
});
