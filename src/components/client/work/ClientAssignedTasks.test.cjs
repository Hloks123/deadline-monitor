/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const test = require("node:test");
const ts = require("typescript");

let data;
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/components/client/work/ClientTaskProof") {
    return original.call(this, "./ClientTaskProof.tsx", parent, isMain);
  }
  if (request === "@/components/client/work/ClientTaskAssignmentOptions") {
    return original.call(this, "./ClientTaskAssignmentOptions.tsx", parent, isMain);
  }
  if (request === "@/components/client/useClientWorkspaceData") return {
    __esModule: true, default: () => data, isClientAssignedTask: () => true,
    CLIENT_ASSIGNED_TASKS_UPDATED_EVENT: "updated",
  };
  if (request === "@/components/client/useWorkspaceHref") return {
    __esModule: true, default: () => (path) => path,
  };
  return original.call(this, request, parent, isMain);
};
require.extensions[".tsx"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename);
const ClientAssignedTasks = require("./ClientAssignedTasks.tsx").default;
Module._load = original;

const task = { id: "one", title: "Fictional pending", created_by: "manager", assigned_to: "member", due_date: null, priority: "medium", status: "pending_acceptance", description: null, response_note: null, updated_at: "2026-01-01" };
function render(role, userId, mode) {
  data = { ready: true, role, userId, authOrganisationId: "workspace", team: [], assignedTasks: [
    task, { ...task, id: "two", title: "Someone else's task", assigned_to: "other" },
    { ...task, id: "three", title: "Accepted task", status: "accepted", requires_completion_evidence: true },
  ] };
  return renderToStaticMarkup(React.createElement(ClientAssignedTasks, { mode }));
}

test("company assignments are available only to Workspace Managers", () => {
  assert.match(render("client_user", "member", "manager"), /Workspace Managers only/);
  const managerView = render("client_administrator", "manager", "manager");
  assert.match(managerView, /Create Task/);
  assert.match(managerView, /Edit task details/);
  assert.doesNotMatch(render("client_user", "member", "inbox"), /Edit task details/);
});

test("My Work inbox keeps accepted assignments available for proof submission", () => {
  const previous = process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "true";
  try {
    const html = render("client_user", "member", "inbox");
    assert.match(html, /Fictional pending/);
    assert.doesNotMatch(html, /Someone else&#x27;s task|Assign Task/);
    assert.match(html, /Accepted task/);
    assert.match(html, /Accept/);
    assert.match(html, /Reject/);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
    else process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = previous;
  }
});

test("assigned task explorer exposes accessible selection and opening controls", () => {
  const html = render("client_user", "member", "inbox");
  assert.match(html, /aria-label="Task toolbar"/);
  assert.match(html, /aria-label="Search tasks"/);
  assert.match(html, /Tasks assigned to you/);
  assert.match(html, /tabindex="0" aria-selected="false"/);
  assert.match(html, /data-task-select/);
  assert.match(html, /Open Task/);
  assert.doesNotMatch(html, /Assign\/Reassign|>Edit Task</);
});
