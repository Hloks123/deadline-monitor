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
const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const documentId = "e6000000-0000-4000-8000-000000000001";
const versionId = "e7000000-0000-4000-8000-000000000001";
let stateValues;
let stateIndex;
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "./DocumentUpload") return { __esModule: true, default: () => null };
  if (request === "react" && parent.filename.endsWith("DocumentMonitoring.tsx")) {
    return {
      ...React,
      useState: () => [stateValues[stateIndex++], () => {}],
      useEffect: () => {},
      useCallback: (callback) => callback,
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const DocumentMonitoring = require("./DocumentMonitoring.tsx").default;
Module._load = originalLoad;

function render(lists) {
  stateValues = [lists, "", false, "", "", "", false, "", "", "", "", "", "", "", ""];
  stateIndex = 0;
  return renderToStaticMarkup(React.createElement(DocumentMonitoring, {
    workspace, folders: [], createFolder: async () => "", refreshFolders: async () => {},
  }));
}
test("monitoring renders expired documents and Workspace-scoped private version links", () => {
  const html = render({
    documents: [{ id: documentId, folder_id: null, display_name: "Fictional certificate", category: "Tax",
      issue_date: null, expiry_date: "2000-01-01", responsible_user_id: null, renewal_status: "pending", archived_at: null }],
    versions: [{ id: versionId, document_id: documentId, version_number: 1, original_filename: "fictional.txt", checksum: "abc", content_type: "text/plain", uploaded_by: "actor" }],
    requirements: [{ id: "required", name: "Required certificate", document_id: documentId },
      { id: "missing", name: "Missing certificate", document_id: null }],
    links: [], uploadResults: [], options: { team: [], records: [] },
    audit: [{ id: "audit", actor_id: "actor", entity_type: "document", entity_id: documentId,
      action: "uploaded", created_at: "2026-01-01" },
    { id: "deleted", actor_id: "actor", entity_type: "folder", entity_id: "folder",
      action: "archive", created_at: "2026-01-02" },
    { id: "restored", actor_id: "actor", entity_type: "folder", entity_id: "folder",
      action: "restore", created_at: "2026-01-03" }],
  });
  assert.match(html, /Fictional certificate/);
  assert.match(html, /expired/);
  assert.match(html, /Renewal pending/);
  assert.match(html, /Missing certificate.*?Missing/);
  assert.ok(html.includes(`/api/client/documents/download?workspace=${workspace}&amp;version=${versionId}`));
  assert.match(html, /uploaded.*?Actor actor/);
  assert.match(html, /folder folder · Deleted · Actor actor/);
  assert.match(html, /folder folder · Restored · Actor actor/);
});
