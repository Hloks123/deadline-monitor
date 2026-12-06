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

const originalLoad = Module._load;
let stateValues;
let stateIndex;
let documentUpdates = [];
Module._load = function (request, parent, isMain) {
  if (request === "next/image") return { __esModule: true, default: () => null };
  if (request === "./DocumentMonitoring") return {
    __esModule: true, default: () => null, DocumentEditor: () => null,
  };
  if (request === "./DocumentUpload") return {
    __esModule: true, default: () => null, loadDocumentOptions: async () => ({ team: [], records: [] }),
  };
  if (request === "@/lib/documents/clientData") return {
    isDocumentObject: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    loadDocumentList: async () => [],
    updateWorkspaceDocument: async (workspace, operation) => { documentUpdates.push({ workspace, ...operation }); },
  };
  if (request === "react" && parent.filename.endsWith("DocumentsExplorer.tsx")) {
    return {
      ...React,
      useState: (initialValue) => {
        const index = stateIndex++;
        return [index < stateValues.length ? stateValues[index] : initialValue, (value) => {
          stateValues[index] = typeof value === "function" ? value(stateValues[index]) : value;
        }];
      },
      useEffect: () => {},
      useCallback: (callback) => callback,
      useMemo: (callback) => callback(),
      useRef: (value) => ({ current: value }),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const DocumentsExplorer = require("./DocumentsExplorer.tsx").default;
Module._load = originalLoad;

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const folder = { id: "folder-a", parent_id: null, name: "Fictional records", template_key: null, archived_at: null };
const document = {
  id: "document-a", folder_id: null, display_name: "Fictional certificate", category: "Testing",
  issue_date: null, expiry_date: null, responsible_user_id: null, archived_at: null, renewal_status: "none",
};
const version = {
  id: "version-a", document_id: document.id, version_number: 1, original_filename: "fictional.txt",
  checksum: "fictional-checksum", content_type: "text/plain", size_bytes: 12, uploaded_by: "fictional-user",
  created_at: "2026-10-12T10:30:00Z",
};

function render({ menuTarget, lists = null, search = "", folders = [folder], currentFolder = null, preferences = null, folderToDelete = null, showRecycle = false }) {
  const selected = menuTarget ? [`${menuTarget.kind}:${menuTarget.id}`] : [];
  stateValues = [
    lists, "", false, currentFolder, [null], 0, selected, null, null, false, search, "", "", false,
    showRecycle, null, null, [], menuTarget ? { x: 100, y: 80, target: menuTarget } : null,
    preferences, null, null, [], false, folderToDelete,
  ];
  stateIndex = 0;
  return renderToStaticMarkup(React.createElement(DocumentsExplorer, {
    workspace, folders, createFolder: async () => "new-folder",
    updateFolder: async () => {}, refreshFolders: async () => {},
  }));
}

test("Explorer renders one folder context menu and compact module toolbar", () => {
  const html = render({ menuTarget: { kind: "folder", id: folder.id } });
  assert.equal((html.match(/role="menu"/g) ?? []).length, 1);
  for (const action of ["Create Folder", "Folder Library", "Recycle Bin", "Settings", "Open", "Rename", "Move", "Copy", "Cut", "Delete", "Properties"]) {
    assert.ok(html.includes(action), `expected rendered Explorer action: ${action}`);
  }
  assert.ok(html.includes("Fictional records"));
});

test("file context menu exposes download, Workspace links, versions and reversible delete", () => {
  const html = render({
    menuTarget: { kind: "document", id: document.id },
    lists: {
      documents: [document], versions: [version], links: [],
      options: { team: [], records: [] },
    },
  });
  assert.equal((html.match(/role="menu"/g) ?? []).length, 1);
  assert.ok(html.includes("Download"));
  assert.ok(html.includes(`workspace=${workspace}`));
  assert.ok(html.includes("Link to Monitored Record"));
  assert.ok(html.includes("Version History"));
  assert.ok(html.includes("Document Monitoring"));
  assert.ok(html.includes(">Delete</button>"));
  assert.ok(!html.includes("Archive"));
});

test("Explorer search returns matching files from other Workspace folders with their location", () => {
  const child = { ...folder, id: "folder-child", parent_id: folder.id, name: "Permits" };
  const searchedDocument = { ...document, id: "document-search", folder_id: child.id, display_name: "Permit renewal" };
  const searchedVersion = { ...version, id: "version-search", document_id: searchedDocument.id, original_filename: "fictional-permit.txt" };
  const html = render({
    search: "permit",
    folders: [folder, child],
    lists: { documents: [searchedDocument], versions: [searchedVersion], links: [], options: { team: [], records: [] } },
  });
  assert.ok(html.includes("Permit renewal"));
  assert.ok(html.includes("Fictional records / Permits"));
});

test("sidebar lists only main folders and keeps the main folder selected in its subfolder", () => {
  const child = { ...folder, id: "folder-child", parent_id: folder.id, name: "Permits" };
  const rootDocument = { ...document, id: "document-root", folder_id: folder.id, display_name: "Main folder file" };
  const childDocument = { ...document, id: "document-child", folder_id: child.id, display_name: "Subfolder file" };
  const rootVersion = { ...version, id: "version-root", document_id: rootDocument.id };
  const childVersion = { ...version, id: "version-child", document_id: childDocument.id };
  const lists = {
    documents: [rootDocument, childDocument], versions: [rootVersion, childVersion],
    links: [], options: { team: [], records: [] },
  };
  const folders = [folder, child];
  const rootHtml = render({ folders, currentFolder: folder.id, lists });
  const rootSidebar = rootHtml.match(/<aside class="dm-explorer-sidebar"[\s\S]*?<\/aside>/)?.[0] ?? "";
  assert.ok(rootSidebar.includes("Fictional records"));
  assert.ok(!rootSidebar.includes("Permits"));
  assert.ok(rootHtml.includes("Permits"));
  assert.ok(rootHtml.includes("Main folder file"));
  assert.ok(!rootHtml.includes("Subfolder file"));

  const childHtml = render({ folders, currentFolder: child.id, lists });
  const childSidebar = childHtml.match(/<aside class="dm-explorer-sidebar"[\s\S]*?<\/aside>/)?.[0] ?? "";
  assert.match(childSidebar, /class="dm-tree-item is-active" aria-current="page"/);
  assert.ok(childSidebar.includes("Fictional records"));
  assert.ok(!childSidebar.includes("Permits"));
  assert.ok(childHtml.includes("Subfolder file"));
  assert.ok(!childHtml.includes("Main folder file"));
});

test("previously hidden folder preference cannot hide immediate subfolders", () => {
  const child = { ...folder, id: "folder-child", parent_id: folder.id, name: "Permits" };
  const grandchild = { ...folder, id: "folder-grandchild", parent_id: child.id, name: "Renewals" };
  const folders = [folder, child, grandchild];
  const preferences = {
    workspace,
    value: { view: "list", sort: "name", showFolders: false, showMonitoring: true, useOriginalNames: true },
  };
  const lists = { documents: [], versions: [], links: [], options: { team: [], records: [] } };

  const mainHtml = render({ folders, currentFolder: folder.id, lists, preferences });
  const mainContent = mainHtml.match(/<main class="dm-explorer-content"[\s\S]*?<\/main>/)?.[0] ?? "";
  assert.ok(mainContent.includes("Permits"));
  assert.ok(!mainContent.includes("Renewals"));
  assert.ok(!mainContent.includes("This folder is empty"));

  const childHtml = render({ folders, currentFolder: child.id, lists, preferences });
  const childContent = childHtml.match(/<main class="dm-explorer-content"[\s\S]*?<\/main>/)?.[0] ?? "";
  const childSidebar = childHtml.match(/<aside class="dm-explorer-sidebar"[\s\S]*?<\/aside>/)?.[0] ?? "";
  assert.ok(childContent.includes("Renewals"));
  assert.ok(!childContent.includes("This folder is empty"));
  assert.ok(!childSidebar.includes("Permits"));
  assert.match(childSidebar, /class="dm-tree-item is-active" aria-current="page"/);
});

test("list view puts folders and files under the same aligned headings", () => {
  const lists = {
    documents: [document], versions: [version], links: [],
    options: { team: [], records: [] },
  };
  const html = render({ lists });
  const table = html.match(/<table class="dm-file-list">[\s\S]*?<\/table>/)?.[0] ?? "";
  const header = table.match(/<thead>[\s\S]*?<\/thead>/)?.[0] ?? "";
  const headings = [...header.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((match) => match[1]);
  assert.deepEqual(headings.slice(0, 7), [
    "Name", "Type", "Documents", "Status", "Date Uploaded", "Expiry Date", "Responsible Person",
  ]);
  const rows = [...table.matchAll(/<tr\b[^>]*data-explorer-item[^>]*>([\s\S]*?)<\/tr>/g)].map((match) => match[1]);
  assert.equal(rows.length, 2);
  const cells = rows.map((row) => [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((match) => match[1]));
  assert.equal(cells[0].length, headings.length);
  assert.equal(cells[1].length, headings.length);
  assert.ok(cells[0][0].includes("Fictional records"));
  assert.equal(cells[0][1], "Folder");
  assert.deepEqual(cells[0].slice(2, 7), ["0", "", "", "", ""]);
  assert.ok(cells[1][0].includes("Fictional certificate"));
  assert.equal(cells[1][1], "Testing");
  assert.equal(cells[1][4], "2026-10-12");
});

test("list rows stay aligned when monitoring columns are hidden and search shows locations", () => {
  const preferences = {
    workspace,
    value: { view: "list", sort: "name", showMonitoring: false, useOriginalNames: true },
  };
  const html = render({
    search: "Fictional", preferences,
    lists: { documents: [document], versions: [version], links: [], options: { team: [], records: [] } },
  });
  const table = html.match(/<table class="dm-file-list">[\s\S]*?<\/table>/)?.[0] ?? "";
  const header = table.match(/<thead>[\s\S]*?<\/thead>/)?.[0] ?? "";
  const headings = [...header.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((match) => match[1]);
  assert.deepEqual(headings.slice(0, 6), ["Name", "Type", "Documents", "Date Uploaded", "Responsible Person", "Location"]);
  const rows = [...table.matchAll(/<tr\b[^>]*data-explorer-item[^>]*>([\s\S]*?)<\/tr>/g)];
  assert.equal(rows.length, 2);
  for (const row of rows) assert.equal([...row[1].matchAll(/<td\b/g)].length, headings.length);
});

test("folder counts include nested active documents once, not deleted files or versions", () => {
  const child = { ...folder, id: "child", parent_id: folder.id, name: "Child" };
  const nested = { ...folder, id: "nested", parent_id: child.id, name: "Nested" };
  const lists = {
    documents: [
      { ...document, id: "first", folder_id: folder.id },
      { ...document, id: "second", folder_id: nested.id },
      { ...document, id: "deleted", folder_id: child.id, archived_at: "2026-10-12" },
    ],
    versions: [version, { ...version, id: "version-b" }],
    links: [], options: { team: [], records: [] },
  };
  const html = render({ folders: [folder, child, nested], lists });
  const row = html.match(/<tr\b[^>]*data-explorer-item[^>]*>[\s\S]*?<\/tr>/)?.[0] ?? "";
  const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((match) => match[1]);
  assert.equal(cells[2], "2");
  const childHtml = render({ folders: [folder, child, nested], lists, currentFolder: folder.id });
  const childRow = childHtml.match(/<tr\b[^>]*data-explorer-item[^>]*>[\s\S]*?<\/tr>/)?.[0] ?? "";
  const childCells = [...childRow.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((match) => match[1]);
  assert.equal(childCells[2], "1");
  const updated = {
    ...lists,
    documents: [
      { ...document, id: "first", folder_id: null },
      { ...document, id: "second", folder_id: nested.id },
      { ...document, id: "deleted", folder_id: child.id, archived_at: null },
      { ...document, id: "uploaded", folder_id: child.id },
    ],
  };
  const updatedHtml = render({ folders: [folder, child, nested], lists: updated });
  const updatedRow = updatedHtml.match(/<tr\b[^>]*data-explorer-item[^>]*>[\s\S]*?<\/tr>/)?.[0] ?? "";
  const updatedCells = [...updatedRow.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((match) => match[1]);
  assert.equal(updatedCells[2], "3");
});

test("folder deletion confirmation counts active nested documents, not versions or deleted documents", () => {
  const child = { ...folder, id: "child", parent_id: folder.id, name: "Child" };
  const html = render({
    folders: [folder, child],
    folderToDelete: { kind: "folder", id: folder.id },
    lists: {
      documents: [
        { ...document, folder_id: child.id },
        { ...document, id: "deleted", folder_id: child.id, archived_at: "2026-10-12" },
      ],
      versions: [version, { ...version, id: "version-b" }],
      links: [], options: { team: [], records: [] },
    },
  });
  assert.match(html, /aria-label="Delete folder"/);
  assert.ok(html.includes("Delete Fictional records and its contents?"));
  assert.ok(html.includes("1 active document,"));
  assert.ok(html.includes(">Cancel</button>"));
});

test("Recycle Bin shows deleted folders and their restore action in list and grid views", () => {
  const deletedFolder = { ...folder, archived_at: "2026-10-12" };
  const nestedFolder = { ...deletedFolder, id: "child", parent_id: folder.id, name: "Nested" };
  const deletedDocument = { ...document, folder_id: nestedFolder.id, archived_at: "2026-10-12" };
  const lists = { documents: [deletedDocument], versions: [version], links: [], options: { team: [], records: [] } };

  for (const view of ["list", "grid"]) {
    const preferences = { workspace, value: { view, sort: "name", showMonitoring: true, useOriginalNames: true } };
    const html = render({ showRecycle: true, folders: [deletedFolder, nestedFolder], lists, preferences,
      menuTarget: { kind: "folder", id: folder.id } });
    const content = html.match(/<main class="dm-explorer-content"[\s\S]*?<\/main>/)?.[0] ?? "";
    assert.ok(content.includes("Fictional records · Deleted"));
    assert.ok(content.includes("Nested · Deleted"));
    assert.ok(content.includes("Fictional certificate · Deleted"));
    assert.ok(html.includes(">Restore</button>"));
  }
});

for (const [action, includeParent] of ["cut/paste", "Move here"].flatMap((action) => [[action, true], [action, false]])) {
  test(`${action} preserves search-result descendants with ${includeParent ? "parent and child" : "child only"} selected`, async () => {
    const child = { ...folder, id: "child", parent_id: folder.id, name: "Match child" };
    const nested = { ...folder, id: "nested", parent_id: child.id, name: "Other folder" };
    const separate = { ...folder, id: "separate", name: "Match separate" };
    const destination = { ...folder, id: "destination", name: "Destination" };
    const nestedDocument = { ...document, id: "nested-document", folder_id: nested.id, display_name: "Match nested file" };
    const directDocument = { ...document, id: "direct-document", folder_id: folder.id, display_name: "Match direct file" };
    const independentDocument = { ...document, id: "independent-document", folder_id: null, display_name: "Match independent file" };
    const folders = [{ ...folder, name: "Match parent" }, child, nested, separate, destination];
    const lists = {
      documents: [nestedDocument, directDocument, independentDocument], versions: [],
      links: [{ document_id: independentDocument.id, record_id: "record" }], options: { team: [], records: [] },
    };
    const folderUpdates = [];
    documentUpdates = [];
    stateValues = [
      lists, "", false, action === "cut/paste" ? null : destination.id, [null], 0, [], null, null, false, "Match", "", "", false,
      false, null, null, [], null, null, null, null, [], false, null,
    ];
    const props = {
      workspace, folders, createFolder: async () => "new-folder",
      updateFolder: async (...args) => { folderUpdates.push(args); }, refreshFolders: async () => {},
    };
    function tree() {
      stateIndex = 0;
      return DocumentsExplorer(props);
    }
    function find(node, predicate) {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const childNode of node) {
          const found = find(childNode, predicate);
          if (found) return found;
        }
        return null;
      }
      if (predicate(node)) return node;
      return find(node.props?.children, predicate);
    }
    function text(node) {
      if (node == null || typeof node === "boolean") return "";
      if (typeof node !== "object") return String(node);
      if (Array.isArray(node)) return node.map(text).join("");
      return text(node.props?.children);
    }
    function button(label, className) {
      const result = find(tree(), (node) => node.type === "button" &&
        text(node) === label && (!className || node.props.className === className));
      assert.ok(result, `button not found: ${label}`);
      return result;
    }
    const labels = ["📁Match child", "📄Match nested file", ...(includeParent ? ["📁Match parent"] : []),
      "📄Match direct file", "📁Match separate", "📄Match independent file"];
    for (const label of labels) {
      button(label, "dm-file-name").props.onClick({ ctrlKey: true });
    }
    if (action === "cut/paste") {
      button("Cut").props.onClick();
      button("▸ Destination").props.onClick();
      const content = find(tree(), (node) => node.type === "main");
      const previousWindow = global.window;
      global.window = { innerWidth: 1200, innerHeight: 800 };
      try {
        content.props.onContextMenu({
          target: { closest: () => null }, preventDefault() {}, stopPropagation() {}, clientX: 100, clientY: 100,
        });
      } finally {
        global.window = previousWindow;
      }
      button("Paste").props.onClick();
    } else {
      button("Move here").props.onClick();
    }
    for (let attempt = 0; stateValues[2] && attempt < 20; attempt++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(stateValues[2], false, "move completed");
    assert.equal(stateValues[1], "");
    assert.deepEqual(folderUpdates, [
      [includeParent ? folder.id : child.id, "move", null, destination.id],
      [separate.id, "move", null, destination.id],
    ]);
    assert.deepEqual(documentUpdates.map((entry) => [entry.metadata.documentId, entry.metadata.folderId, entry.metadata.recordIds]), [
      ...(includeParent ? [] : [[directDocument.id, destination.id, []]]),
      [independentDocument.id, destination.id, ["record"]],
    ]);
  });
}
