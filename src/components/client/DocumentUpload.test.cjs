/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const test = require("node:test");
const ts = require("typescript");

const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) request = `${path.resolve(__dirname, "..", "..", request.slice(2))}.ts`;
  return resolveFilename.call(this, request, parent, isMain, options);
};
for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
    }).outputText, filename);
  };
}
let stateValues;
let stateIndex;
const updates = [];
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "react" && parent.filename.endsWith("DocumentUpload.tsx")) {
    return {
      ...React,
      useCallback: (callback) => callback,
      useState: () => { const index = stateIndex++; return [stateValues[index], (value) => { updates[index] = value; }]; },
      useEffect: () => {},
      useRef: (initialValue) => ({ current: initialValue }),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const DocumentUpload = require("./DocumentUpload.tsx").default;
Module._load = originalLoad;

function find(element, predicate) {
  if (!React.isValidElement(element)) return undefined;
  if (predicate(element)) return element;
  for (const child of React.Children.toArray(element.props.children)) {
    const result = find(child, predicate);
    if (result) return result;
  }
  return undefined;
}
test("duplicate review blocks upload until the user chooses a decision", () => {
  const file = new File(["fictional"], "VAT201.txt", { type: "text/plain" });
  const entry = {
    id: "65648708-cf21-4de2-855f-814256f58e88", file, checksum: "abc", displayName: "VAT201.txt",
    category: "", folderId: "", issueDate: "", expiryDate: "", responsibleId: "", recordIds: [],
    decision: "choose", documentId: "", state: "pending", progress: 0, error: "", versionId: "",
  };
  stateValues = [[entry], "", false, [], "", "", ""];
  stateIndex = 0;
  updates.length = 0;
  const tree = DocumentUpload({
    workspace: "39c6786d-9b20-438f-8e64-a079682a0648", folders: [],
    versions: [{ document_id: "document", original_filename: "VAT201.txt", checksum: "abc" }],
    options: { team: [], records: [] }, createFolder: async () => "", refresh: async () => {},
  });
  const html = renderToStaticMarkup(tree);
  assert.match(html, /Possible duplicate/);
  assert.match(html, /SARS and Tax \/ VAT/);
  const button = find(tree, (element) => element.type === "button" && element.props.children === "Confirm upload / retry failed");
  assert.ok(button);
  button.props.onClick();
  assert.equal(updates[1], "Choose how to handle each possible duplicate before upload.");
});
