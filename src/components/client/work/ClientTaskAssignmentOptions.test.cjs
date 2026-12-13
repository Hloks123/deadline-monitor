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
const Options = require(path.join(__dirname, "ClientTaskAssignmentOptions.tsx")).default;
Module._load = originalLoad;

const defaults = {
  requiresCompletionEvidence: false,
  onEvidenceChange() {},
  voiceRecording: false,
  voiceNote: null,
  voiceError: "",
  voicePreview: { current: null },
  busy: false,
  onStartRecording() {},
  onStopRecording() {},
  onDeleteRecording() {},
};

test("Assign Task proof checkbox defaults unchecked and voice recording is opt-in", () => {
  const html = renderToStaticMarkup(React.createElement(Options, defaults));
  assert.match(html, /Attach proof of completion/);
  assert.match(html, /Record voice note/);
  assert.doesNotMatch(html, /<input[^>]*checked/);
  assert.doesNotMatch(html, /getUserMedia/);
});

test("recorded audio can be previewed, deleted, and rerecorded before submission", () => {
  const html = renderToStaticMarkup(React.createElement(Options, {
    ...defaults,
    voiceNote: new Blob([new Uint8Array([1, 2, 3])], { type: "audio/webm" }),
  }));
  assert.match(html, /Preview voice note/);
  assert.match(html, /Delete and rerecord/);
});
