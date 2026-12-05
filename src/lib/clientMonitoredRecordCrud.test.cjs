/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    const base = path.resolve(__dirname, "..", request.slice(2));
    request = fs.existsSync(`${base}.tsx`) ? `${base}.tsx` : `${base}.ts`;
  }
  return originalResolve.call(this, request, parent, isMain, options);
};
for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    const result = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    module._compile(result.outputText, filename);
  };
}
const originalLoad = Module._load;
const A = "65648708-cf21-4de2-855f-814256f58e88";
const B = "0b8d2f4e-1111-4222-8333-944455556666";
let selected = A;
let data;
let pathname = "/client/records";
let detailRecord = null;
let detailStateIndex = 0;
Module._load = function (request, parent, isMain) {
  if (request === "react") return {
    ...React,
    useState(initial) {
      const state = React.useState(initial);
      if (!detailRecord) return state;
      const index = detailStateIndex++;
      return index === 0 ? [detailRecord, state[1]] : index === 1 ? [false, state[1]] : state;
    },
  };
  if (request === "next/link") {
    return { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) };
  }
  if (request === "next/navigation") return {
    useSearchParams: () => new URLSearchParams({ workspace: selected }),
    usePathname: () => pathname,
    useParams: () => ({ id: "record-a" }),
  };
  if (request === "@/components/client/MonitoredRecordShell") {
    return { __esModule: true, default: ({ children, actions }) => React.createElement("div", null, actions, children) };
  }
  if (request === "@/components/client/ClientWorkspaceShell") {
    return { __esModule: true, default: ({ children }) => children };
  }
  if (request === "@/components/client/useSelectedWorkspace") {
    return { __esModule: true, default: () => ({ workspaceId: selected }) };
  }
  if (request === "@/components/client/useWorkspaceHref") {
    return { __esModule: true, default: () => (href) => `${href}?workspace=${selected}` };
  }
  if (request === "@/components/client/useClientWorkspaceData") {
    return { __esModule: true, default: () => data };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const Page = require("../app/client/records/page.tsx").default;
const DetailPage = require("../app/client/records/[id]/page.tsx").default;
const {
  buildMonitoredRecordsListUrl,
  buildMonitoredRecordDetailUrl,
  buildMonitoredRecordCreateUrl,
  buildMonitoredRecordEditUrl,
  buildMonitoredRecordHistoryUrl,
} = require("./monitoredRecordsUrlBuilder.ts");
const { createOperationalMonitoredRecord } = require("./monitoredRecords/repository.ts");
const { parseMonitoredRecordWrite } = require("./monitoredRecords/validation.ts");
const WorkspaceBreadcrumbs = require("../components/workspace/WorkspaceBreadcrumbs.tsx").default;

test("the actual records page shows Add for verified Managers and Members in the selected Workspace", () => {
  selected = A;
  for (const [role, organisation, ready, visible] of [
    ["client_administrator", A, true, true],
    ["client_user", A, true, true],
    ["client_administrator", B, true, false],
    ["client_user", B, true, false],
    ["client_user", A, false, false],
    [undefined, A, true, false],
    ["client_administrator", A, false, false],
  ]) {
    data = { records: [], role, authOrganisationId: organisation, ready };
    const html = renderToStaticMarkup(React.createElement(Page));
    assert.equal(html.includes("+ Add monitored record"), visible, role);
    if (visible) assert.ok(html.includes(`href="/client/records/new?workspace=${A}"`));
  }
});

test("create, detail, edit, history and back links retain the exact selected Workspace", () => {
  for (const id of [A, B]) {
    const query = `?workspace=${id}`;
    assert.equal(buildMonitoredRecordsListUrl(id, true), `/client/records${query}`);
    assert.equal(buildMonitoredRecordCreateUrl(id, true), `/client/records/new${query}`);
    assert.equal(buildMonitoredRecordDetailUrl("rec", id, true), `/client/records/rec${query}`);
    assert.equal(buildMonitoredRecordEditUrl("rec", id, true), `/client/records/rec/edit${query}`);
    assert.equal(buildMonitoredRecordHistoryUrl(id, "rec", true), `/client/records/rec/history${query}`);
  }
});

test("rendered record breadcrumbs retain the verified Workspace", () => {
  pathname = "/client/records/record-a/edit";
  const html = renderToStaticMarkup(React.createElement(WorkspaceBreadcrumbs, {
    workspace: "Client Workspace", title: "Edit", workspaceId: A,
  }));
  for (const base of ["/client/dashboard", "/client/records", "/client/records/record-a"]) {
    assert.ok(html.includes(`href="${base}?workspace=${A}"`), base);
  }
});

test("the shared client detail renders edit, renewal and history for the selected Workspace only", () => {
  pathname = "/client/records/record-a";
  detailRecord = {
    id: "record-a", organisationId: A, organisation: "Workspace A", name: "Certificate",
    category: "COIDA", category2: "Certificate", issueDate: "2026-01-01",
    expiryDate: "2030-01-01", status: "Current", risk: "Low", escalationLevel: "Normal",
    contact: "", contactEmail: "", followUp: "", lastConfirmed: "", confirmedBy: "",
    confirmationMethod: "", dataSource: "", reminderDays: [7], version: 1,
  };
  try {
    selected = A;
    detailStateIndex = 0;
    const html = renderToStaticMarkup(React.createElement(DetailPage));
    assert.ok(html.includes(`href="/client/records/record-a/edit?workspace=${A}"`));
    assert.ok(html.includes(`href="/client/records/record-a/history?workspace=${A}"`));
    assert.ok(html.includes("Confirm replacement date"));
    selected = B;
    detailStateIndex = 0;
    const switched = renderToStaticMarkup(React.createElement(DetailPage));
    assert.ok(!switched.includes("Certificate"));
    assert.ok(!switched.includes(A));
  } finally {
    detailRecord = null;
  }
});

test("create request strips organisation display data and targets the selected Workspace", async () => {
  const previous = global.fetch;
  let request;
  global.fetch = async (url, options) => {
    request = { url, options };
    return Response.json({ record: { id: "created" } });
  };
  try {
    const result = await createOperationalMonitoredRecord(A, {
      name: "Record",
      organisationId: B,
      organisation: "Other",
      category: "COIDA",
      category2: "Certificate",
      expiryDate: "2030-01-01",
      status: "Current",
      risk: "Low",
      escalationLevel: "Normal",
      reminderDays: [7],
    });
    assert.equal(result.id, "created");
    assert.equal(request.url, `/api/organisations/${A}/monitored-records`);
    const body = JSON.parse(request.options.body);
    assert.equal(body.organisationId, undefined);
    assert.equal(body.organisation, undefined);
    assert.equal(body.name, "Record");
    assert.equal(parseMonitoredRecordWrite(body).ok, true);
  } finally {
    global.fetch = previous;
  }
});
