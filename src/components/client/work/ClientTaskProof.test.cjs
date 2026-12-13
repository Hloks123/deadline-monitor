/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;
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
const ClientTaskProof = require(path.join(__dirname, "ClientTaskProof.tsx")).default;
Module._load = originalLoad;

test("Members can submit multiple supported evidence files for accepted tasks", () => {
  const html = renderToStaticMarkup(React.createElement(ClientTaskProof, {
    taskId: "task-id",
    taskStatus: "accepted",
    workspaceId: "workspace-id",
    manager: false,
  }));
  assert.match(html, /Submit for review/);
  assert.match(html, /multiple/);
  assert.match(html, /\.pdf/);
  assert.match(html, /10 MB each/);
});

test("Managers see a review-only proof panel, not the Member upload form", () => {
  const html = renderToStaticMarkup(React.createElement(ClientTaskProof, {
    taskId: "task-id",
    taskStatus: "accepted",
    workspaceId: "workspace-id",
    manager: true,
  }));
  assert.match(html, /Proof of completion/);
  assert.doesNotMatch(html, /Submit for review|type="file"/);
});
