/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const test = require("node:test");
const ts = require("typescript");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    const modulePath = path.resolve(__dirname, "..", "..", request.slice(2));
    request = [".ts", ".tsx"].map((extension) => `${modulePath}${extension}`).find((candidate) => fs.existsSync(candidate)) ?? `${modulePath}.ts`;
  }
  return originalResolve.call(this, request, parent, isMain, options);
};
for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, filename);
}
let states = [];
let index = 0;
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "react" && /[\\/]client[\\/](reports|audit-history)[\\/]page\.tsx$/.test(parent.filename)) {
    return { ...React, useState: (initial) => [index < states.length ? states[index++] : (index++, initial), () => {}],
      useEffect: () => {}, useCallback: (fn) => fn, useMemo: (fn) => fn(), useRef: () => ({ current: null }),
      useSyncExternalStore: () => "[]" };
  }
  if (request === "@/components/client/ClientWorkspaceShell") return { __esModule: true, default: ({ children }) => children };
  if (request === "@/components/client/useSelectedWorkspace") return { __esModule: true, default: () => ({ workspaceId: "workspace-a" }) };
  if (request === "@/components/client/ClientCalendarReports") return { __esModule: true, default: () => null };
  if (request === "@/components/client/useClientWorkspaceData") return { __esModule: true, default: () => ({
    ready: true, assignedTasksReady: true, records: [], tasks: [], assignedTasks: [], occurrences: [], notifications: [],
    authOrganisationId: "workspace-a", userId: "user", team: [], workspaceState: { organisationId: "workspace-a", people: [], items: [], trackers: [] },
  }) };
  return originalLoad.call(this, request, parent, isMain);
};
const AuditPage = require("./audit-history/page.tsx").default;
const ReportsPage = require("./reports/page.tsx").default;
Module._load = originalLoad;

function render(Component, values) {
  states = values; index = 0;
  return renderToStaticMarkup(React.createElement(Component));
}

test("reports render the available count, category filter, favourites and matching rows", () => {
  const all = render(ReportsPage, []);
  assert.match(all, /Reports \(24 Available\)/);
  assert.match(all, /Favourites/);
  assert.match(all, /Today&#x27;s Task Schedule/);
  const searched = render(ReportsPage, [0, "expired", "Records & Expiry", false, false, [], "default", ""]);
  assert.match(searched, /Showing 1 of 24 reports/);
  assert.match(searched, /Expired Records/);
  assert.doesNotMatch(searched, /Monthly Calendar/);
});

test("the supplied Work Tracker template and additive migration remain Development references", () => {
  const template = path.resolve(__dirname, "../../../docs/Deadline_Monitor_Enhanced_Work_Tracker_Template.xlsx");
  const migration = path.resolve(__dirname, "../../../supabase/migrations/20261209170000_work_tracker.sql");
  assert.equal(fs.existsSync(template), true);
  assert.match(fs.readFileSync(migration, "utf8"), /organisation_work_tracker_assignments/);
  assert.match(fs.readFileSync(migration, "utf8"), /UNIQUE \(organisation_id, action_id, assigned_user_id\)/);
});

test("My Work navigation exposes Work Tracker once and omits the My Checklists menu", () => {
  const workPage = fs.readFileSync(path.resolve(__dirname, "../client/work/page.tsx"), "utf8");
  const workTrackerPage = fs.readFileSync(path.resolve(__dirname, "../client/work-tracker/page.tsx"), "utf8");
  assert.equal((workPage.match(/▸ Work Tracker/g) || []).length, 1);
  assert.doesNotMatch(workPage, /label: "My Checklists"/);
  assert.doesNotMatch(workPage, /setActiveTab\("checklists"\)/);
  assert.match(workPage, /workspaceHref\("\/client\/work-tracker"\)/);
  assert.match(workTrackerPage, /← Back to My Work/);
  assert.match(workTrackerPage, /workspaceHref\("\/client\/work"\)/);
});

test("Create Task uses the My Documents explorer dialog and supports multiple assignees", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../components/client/work/ClientAssignedTasks.tsx"), "utf8");
  assert.match(source, /aria-label="Create task"/);
  assert.match(source, /dm-explorer-dialog/);
  assert.match(source, /choose at least one active employee|Choose one or more active employees/i);
  assert.match(source, /Task title/);
  assert.match(source, /Due date/);
  assert.match(source, /Priority/);
});

test("Work Tracker exposes multi-person assignment and template-derived action fields", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../client/work-tracker/page.tsx"), "utf8");
  assert.match(source, /Deadline Monitor Enhanced Work Tracker/);
  assert.match(source, /Responsible persons/);
  assert.match(source, /responsiblePersonIds/);
  assert.match(source, /Average progress/);
  assert.match(source, /Linked task ID/);
  assert.match(source, /Document folder \/ link/);
  assert.match(source, /Dependencies \/ notes/);
});

test("audit register displays server event counts, filters, details and explicit failures", () => {
  const event = { id: "document:a", date: "2026-01-02T10:00:00Z", user: "Member", action: "Uploaded",
    item: "Fictional file", details: "document ID: a" };
  const other = { ...event, id: "document:b", action: "Deleted", item: "Other file" };
  const result = { events: [event, other], localEvents: [], error: "" };
  const html = render(AuditPage, [result, 0, "fictional", "all", "all", "all", "", "", event]);
  assert.match(html, /Audit History \(2 Events\)/);
  assert.match(html, /Showing 1 of 2 events/);
  assert.match(html, /Fictional file/);
  assert.match(html, /document ID: a/);
  assert.doesNotMatch(html, /Other file/);
  const failure = render(AuditPage, [{ events: [], localEvents: [], error: "Could not load." }]);
  assert.match(failure, /Could not load\./);
  assert.doesNotMatch(failure, /No activity has been recorded/);
});
