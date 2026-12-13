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
    const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
    module._compile(output, filename);
  };
}

let currentSearch = "";
let currentPathname = "/client/records";
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "next/link") {
    return { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) };
  }
  if (request === "next/image") return { __esModule: true, default: () => null };
  if (request === "next/navigation") {
    return {
      usePathname: () => currentPathname,
      useRouter: () => ({ replace() {}, push() {} }),
      useSearchParams: () => new URLSearchParams(currentSearch),
    };
  }
  if (request === "@/components/auth/SignOutButton") {
    return { __esModule: true, default: () => React.createElement("button", null, "Sign out") };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const ClientWorkspaceShell = require("../components/client/ClientWorkspaceShell.tsx").default;
const ClientSidebar = require("../components/client/ClientSidebar.tsx").default;
const { getWorkspaceNavigationItems, withWorkspaceQuery } = require("./workspaceNavigation.ts");

const WORKSPACE_A = "65648708-cf21-4de2-855f-814256f58e88";
const WORKSPACE_B = "0b8d2f4e-1111-4222-8333-944455556666";
const MODULES = [
  ["Overview", "/client/dashboard"],
  ["Monitored Records", "/client/records"],
  ["Work / Tasks", "/client/work"],
  ["Workspace Objectives", "/client/workspace-objectives"],
  ["Documents", "/client/documents"],
  ["Reports", "/client/reports"],
  ["Audit History", "/client/audit-history"],
];

function renderShell(search, pathname = "/client/records") {
  currentSearch = search;
  currentPathname = pathname;
  return renderToStaticMarkup(
    React.createElement(ClientWorkspaceShell, { title: "Test" }, "content"),
  );
}

function workspaceNavHrefs(html) {
  const nav = html.match(/<nav aria-label="Client workspace navigation">.*?<\/nav>/s)[0];
  const hrefs = {};
  for (const [label] of MODULES) {
    const match = nav.match(new RegExp(`<a[^>]*href="([^"]+)"[^>]*>(?:(?!</a>).)*?${label.replace("/", "\\/")}`, "s"));
    hrefs[label] = match ? match[1].replace(/&amp;/g, "&") : null;
  }
  return hrefs;
}

test("rendered Workspace shell sidebar preserves the exact Workspace ID on every module link", () => {
  const html = renderShell(`workspace=${WORKSPACE_A}`);
  const hrefs = workspaceNavHrefs(html);
  for (const [label, base] of MODULES) {
    assert.equal(hrefs[label], `${base}?workspace=${WORKSPACE_A}`, label);
  }
  assert.ok(html.includes(`href="/client/dashboard?workspace=${WORKSPACE_A}"`));
});

test("Documents remains unavailable without a selected Workspace", () => {
  const html = renderShell("");
  const hrefs = workspaceNavHrefs(html);
  assert.equal(hrefs.Documents, null);
  assert.match(html, /Documents.*?Unavailable/s);
});

test("every module keeps the Workspace ID regardless of the active page", () => {
  for (const [, base] of MODULES) {
    const hrefs = workspaceNavHrefs(renderShell(`workspace=${WORKSPACE_A}`, base));
    for (const [label, moduleBase] of MODULES) {
      assert.equal(hrefs[label], `${moduleBase}?workspace=${WORKSPACE_A}`, `${label} from ${base}`);
    }
  }
});

test("switching Workspace replaces every link and leaves no previous Workspace ID", () => {
  const first = renderShell(`workspace=${WORKSPACE_A}`);
  const second = renderShell(`workspace=${WORKSPACE_B}`);
  assert.ok(first.includes(WORKSPACE_A));
  assert.ok(!second.includes(WORKSPACE_A));
  const hrefs = workspaceNavHrefs(second);
  for (const [label, base] of MODULES) {
    assert.equal(hrefs[label], `${base}?workspace=${WORKSPACE_B}`, label);
  }
});

test("a missing Workspace ID fails closed: links never gain an arbitrary Workspace", () => {
  for (const search of ["", "workspace=", "workspace=%20%20", "filter=expired"]) {
    const html = renderShell(search);
    assert.ok(!html.includes("workspace="), search);
    const hrefs = workspaceNavHrefs(html);
    for (const [label, base] of MODULES) {
      assert.equal(hrefs[label], label === "Documents" ? null : base, label);
    }
  }
});

test("Workspace ID is encoded verbatim and never reinterpreted", () => {
  const hostile = "a&workspace=other id";
  const html = renderShell(`workspace=${encodeURIComponent(hostile)}`);
  assert.ok(html.includes(`workspace=${encodeURIComponent(hostile)}`));
  assert.equal(withWorkspaceQuery("/client/records?filter=expired", WORKSPACE_A),
    `/client/records?filter=expired&workspace=${WORKSPACE_A}`);
  assert.equal(withWorkspaceQuery("/client/records", ""), "/client/records");
  assert.equal(withWorkspaceQuery("/client/records", undefined), "/client/records");
});

test("Manager and Member sidebars both preserve the Workspace ID; Team stays Manager-only", () => {
  currentPathname = "/client/work";
  for (const isSeniorManager of [true, false]) {
    const html = renderToStaticMarkup(React.createElement(ClientSidebar, {
      userName: "Fixture", organisationName: "Org", jobTitle: "", isSeniorManager, workspaceId: WORKSPACE_A,
    }));
    const hrefs = workspaceNavHrefs(html);
    for (const [label, base] of MODULES) {
      assert.equal(hrefs[label], `${base}?workspace=${WORKSPACE_A}`, `${label} manager=${isSeniorManager}`);
    }
    assert.equal(html.includes(`href="/client/team?workspace=${WORKSPACE_A}"`), isSeniorManager);
    assert.ok(html.includes(`href="/client/notifications?workspace=${WORKSPACE_A}"`));
  }
  for (const role of ["manager", "member"]) {
    for (const item of getWorkspaceNavigationItems(role, WORKSPACE_A)) {
      if (item.href) assert.ok(item.href.endsWith(`?workspace=${WORKSPACE_A}`), `${role} ${item.label}`);
    }
  }
});
