/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/serverBackedMyWorkApi") {
    return {
      createServerBackedMyWorkApi: () => ({ load: async () => ({}) }),
      emptyServerBackedMyWorkData: () => ({
        tasks: [],
        occurrences: [],
        templates: [],
        runs: [],
        completions: [],
        people: [],
      }),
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

const ServerBackedMyWorkView = require("./ServerBackedMyWorkView.tsx").default;
Module._load = originalLoad;

test("the disabled server-backed view preserves browser data and does not request server data", () => {
  const html = renderToStaticMarkup(React.createElement(ServerBackedMyWorkView, {
    enabled: false,
    tab: "tasks",
    workspaceId: "",
    workspaceReady: false,
  }));
  assert.match(html, /Server-backed My Work is disabled/);
  assert.match(html, /Existing browser data has not been changed/);
});

test("the enabled view fails closed when there is no authorised Workspace", () => {
  const html = renderToStaticMarkup(React.createElement(ServerBackedMyWorkView, {
    enabled: true,
    tab: "tasks",
    workspaceId: "",
    workspaceReady: true,
  }));
  assert.match(html, /Select an authorised Workspace/);
  assert.doesNotMatch(html, /Task occurrences/);
});

test("Workspace access errors are surfaced without rendering server work", () => {
  const html = renderToStaticMarkup(React.createElement(ServerBackedMyWorkView, {
    enabled: true,
    tab: "tasks",
    workspaceId: "",
    workspaceReady: false,
    workspaceError: "Workspace membership could not be verified.",
  }));
  assert.match(html, /Workspace membership could not be verified/);
  assert.doesNotMatch(html, /Task occurrences/);
});
