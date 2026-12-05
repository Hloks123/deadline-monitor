/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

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
    module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText, filename);
  };
}
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "next/link") return { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) };
  return originalLoad.call(this, request, parent, isMain);
};

const { globalDashboardSummary, globalCalendarActivities, isGlobalOperations } = require("./globalOperationsSelectors.ts");
const GlobalDashboard = require("../components/global/GlobalDashboard.tsx").default;
const CalendarWeekView = require("../components/client/calendar/CalendarWeekView.tsx").default;
const CalendarAgendaView = require("../components/client/calendar/CalendarAgendaView.tsx").default;

function item(workspaceId, itemType, itemId, date, status, assignedToCurrentUser) {
  return {
    identity: `${workspaceId}:${itemType}:${itemId}`, itemId, itemType,
    title: `${workspaceId} ${itemId}`, date, status, workspaceId,
    workspaceName: workspaceId.toUpperCase(),
    href: `/client/${itemType === "record" ? "records" : "tasks"}?workspace=${workspaceId}`,
    ...(itemType === "task" ? { assignedToCurrentUser } : {}),
  };
}

const items = [
  item("a", "record", "overdue", "2026-03-09", "Current"),
  item("b", "record", "soon", "2026-03-24", "Current"),
  item("a", "record", "later", "2026-03-25", "Current"),
  item("a", "record", "paused", "2026-03-09", "Paused"),
  item("b", "task", "assigned", "2026-03-12", "pending_acceptance", true),
  item("a", "task", "undated", null, "accepted", true),
  item("a", "task", "creator-only", "2026-03-11", "accepted", false),
  item("b", "task", "rejected", "2026-03-11", "rejected", true),
  item("b", "task", "completed", "2026-03-12", "completed", true),
];

test("Dashboard counts and lists use business dates and only outstanding tasks assigned to the viewer", () => {
  const summary = globalDashboardSummary(items, "2026-03-10");
  assert.equal(summary.records, 4);
  assert.equal(summary.overdue, 1);
  assert.equal(summary.expiring, 1);
  assert.equal(summary.tasks, 2);
  assert.deepEqual(summary.outstandingTasks.map((task) => task.itemId), ["assigned", "undated"]);
  assert.deepEqual(summary.upcoming.map((entry) => entry.itemId), ["assigned", "soon", "later"]);
});

test("calendar includes server records and assigned task dates, filters by exact Workspace and keeps links", () => {
  const events = globalCalendarActivities(items, "2026-03-10", "b");
  assert.deepEqual(events.map((event) => event.sourceEntityId), ["soon", "assigned", "completed"]);
  assert.equal(events.find((event) => event.sourceEntityId === "assigned").status, "awaiting_confirmation");
  assert.ok(events.every((event) => event.organisationName === "B" && event.route.endsWith("workspace=b")));
  const all = globalCalendarActivities(items, "2026-03-10");
  assert.ok(!all.some((event) => ["creator-only", "undated", "rejected"].includes(event.sourceEntityId)));
});

test("partial results retain failures and reject unrelated, failed or malformed items", () => {
  const data = {
    complete: false,
    workspaces: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
    items: [items[0]],
    failedWorkspaces: [{ workspaceId: "b", workspaceName: "B", status: "unavailable" }],
  };
  assert.equal(isGlobalOperations(data), true);
  assert.equal(isGlobalOperations({ ...data, complete: true }), false);
  assert.equal(isGlobalOperations({ ...data, items: [items[1]] }), false);
  assert.equal(isGlobalOperations({ ...data, items: [item("other", "record", "x", null, "Current")] }), false);
  assert.equal(isGlobalOperations({ ...data, items: [{ ...items[0], href: "/client/records?workspace=other" }] }), false);
  const html = renderToStaticMarkup(React.createElement(GlobalDashboard, { data }));
  assert.match(html, /Loaded monitored records/);
  assert.match(html, /B<\/span><span class="text-amber-800">Data unavailable/);
  assert.match(html, /Upcoming deadlines \(loaded Workspaces\)/);
});

test("calendar week and agenda visibly label Workspace and link to its exact ID", () => {
  const activities = globalCalendarActivities(items, "2026-03-10", "b");
  const week = renderToStaticMarkup(React.createElement(CalendarWeekView, { activities, today: "2026-03-10", days: ["2026-03-12", "2026-03-24"] }));
  const agenda = renderToStaticMarkup(React.createElement(CalendarAgendaView, { activities, today: "2026-03-10", month: "2026-03" }));
  for (const html of [week, agenda]) {
    assert.match(html, /Workspace: B/);
    assert.match(html, /href="\/client\/tasks\?workspace=b"/);
    assert.match(html, /href="\/client\/records\?workspace=b"/);
  }
});
