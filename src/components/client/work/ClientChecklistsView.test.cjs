/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/clientWorkspaceStore") {
    return {
      getClientWorkspaceStateResult: () => ({ state }),
      addResponsiblePerson() {},
      carryForwardChecklistItem() {},
      deleteDraftChecklistItem() {},
      duplicateTrackerForPeriod() {},
      getClientWorkspaceState: () => state,
      saveChecklistItem() {},
      saveWorkTracker() {},
      updateChecklistItem() {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

require.extensions[".tsx"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText,
  filename,
);

const state = {
  organisationId: "fictional-workspace",
  people: [],
  trackers: [{
    id: "fictional-checklist",
    organisationId: "fictional-workspace",
    name: "Fictional checklist",
    periodType: "Weekly tracker",
    startDate: "2026-01-01",
    endDate: "2026-01-07",
    ownerId: "",
    reminderPreference: "In-app only",
    status: "Active",
  }],
  items: [],
  reminderPreference: {
    delivery: "In-app only",
    summaryFrequency: "Weekly on Monday",
    time: "09:00",
    dailySummary: "morning",
    monthlyRule: "last-working-day",
    categories: [],
    timeZone: "Africa/Johannesburg",
  },
};

const ClientChecklistsView = require("./ClientChecklistsView.tsx").default;
Module._load = originalLoad;

test("the rendered checklist view exposes the creation action and compact checklist table", () => {
  const html = renderToStaticMarkup(React.createElement(ClientChecklistsView, {
    workspaceKey: "fictional-workspace:fictional-user",
  }));
  assert.match(html, /\+ New Checklist/);
  assert.match(html, /No checklists yet/);
  assert.match(html, /Frequency/);
  assert.match(html, /Owner/);
  assert.match(html, /Next Due/);
  assert.match(html, /Actions/);
  assert.doesNotMatch(html, /Save checklist/);
});

test("checklist creation is an accessible dialog containing the existing optional fields", () => {
  const source = fs.readFileSync(path.join(__dirname, "ClientChecklistsView.tsx"), "utf8");
  assert.match(source, /onClick=\{\(\) => openTrackerEditor\(\)\}/);
  const dialogStart = source.indexOf("<dialog", source.indexOf("aria-label=\"Checklists\""));
  const dialogEnd = source.indexOf("</dialog>", dialogStart);
  assert.ok(dialogStart >= 0);
  assert.ok(dialogEnd > dialogStart);
  const dialog = source.slice(dialogStart, dialogEnd);
  assert.match(dialog, /aria-labelledby="checklist-dialog-title"/);
  assert.match(dialog, /onCancel=/);
  assert.match(dialog, /New Checklist/);
  assert.match(dialog, /Checklist name/);
  assert.match(dialog, /value=\{\s*trackerValues\.name\s*\}/);
  assert.match(dialog, /Owner/);
  assert.match(dialog, /Start date/);
  assert.match(dialog, /End date/);
  assert.match(dialog, /Reminder preference/);
  assert.match(dialog, />\s*Cancel\s*</);
  assert.match(dialog, />\s*Save checklist\s*</);
  assert.match(source, /if \(!result\.success\) \{\s*showResult\(result, ""\);\s*return;\s*\}/);
  assert.match(source, /setSelectedTracker\(result\.tracker\.id\);\s*setShowTrackerForm\(false\)/);
});

test("checklist work exposes multi-person assignment controls and a required target date", () => {
  const source = fs.readFileSync(path.join(__dirname, "ClientChecklistsView.tsx"), "utf8");
  assert.match(source, /Responsible persons/);
  assert.match(source, /responsiblePersonIds/);
  assert.match(source, /type="date"/);
  assert.match(source, /Target date/);
});
