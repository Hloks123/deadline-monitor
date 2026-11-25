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
    const source = fs.readFileSync(filename, "utf8");
    const output = ts.transpileModule(source, {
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
const originalLoad = Module._load;
let mockDrawerHooks = false;
let drawerClose;
Module._load = function (request, parent, isMain) {
  if (request === "react" && mockDrawerHooks) {
    return {
      ...React,
      useState: () => [true, (value) => { drawerClose = value; }],
      useEffect: () => {},
      useRef: () => ({ current: false }),
    };
  }
  if (request === "next/link") {
    return { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) };
  }
  if (request === "next/image") {
    return { __esModule: true, default: () => null };
  }
  if (request === "next/navigation") return { usePathname: () => "/workspaces" };
  if (request === "@/components/auth/SignOutButton") {
    return { __esModule: true, default: () => React.createElement("button", null, "Sign out") };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const {
  getGlobalNavigationItems,
  isGlobalNavigationItemActive,
  parseGlobalNavigationAccess,
} = require("./globalNavigation.ts");
const { canAccessConsultantRoute, canAccessWorkspace } = require("./auth/workspace.ts");
const { GlobalNavigationLinks } = require("../components/navigation/GlobalNavigation.tsx");
const ClientSidebar = require("../components/client/ClientSidebar.tsx").default;
const WorkspaceSidebar = require("../components/workspace/WorkspaceSidebar.tsx").default;
mockDrawerHooks = true;
const WorkspacesNavigationShell = require("../components/navigation/WorkspacesNavigationShell.tsx").default;
mockDrawerHooks = false;

const administrator = { platformRoles: ["administrator"], memberships: [] };
const manager = { platformRoles: [], memberships: [{ role: "client_administrator" }] };
const member = { platformRoles: [], memberships: [{ role: "client_user" }] };
const assistant = { platformRoles: [], memberships: [{ role: "assistant_consultant" }] };
const main = { platformRoles: ["main_consultant"], memberships: [{ role: "assistant_consultant" }] };
const withoutAssignment = { platformRoles: ["main_consultant"], memberships: [] };

function destinations(access) {
  return Object.fromEntries(getGlobalNavigationItems(access).map(({ label, href }) => [label, href]));
}

test("global navigation contains exactly the six approved labels and no workspace names", () => {
  const parsed = parseGlobalNavigationAccess({
    status: "authorized",
    platformRoles: [],
    memberships: [{ role: "client_user", name: "Private Company" }],
  });
  const items = getGlobalNavigationItems(parsed);
  assert.deepEqual(items.map(({ label }) => label), [
    "Dashboard", "Workspaces", "Calendar", "Reminders", "Settings", "Account",
  ]);
  assert.ok(!JSON.stringify(items).includes("Private Company"));
  assert.equal(items[1].href, "/workspaces");
  assert.equal(parseGlobalNavigationAccess({ status: "authorized", platformRoles: [], memberships: [{}] }), null);
});

test("administrator and operational users receive only their existing safe destinations", () => {
  assert.deepEqual(destinations(administrator), {
    Dashboard: "/dashboard", Workspaces: "/workspaces", Calendar: null,
    Reminders: null, Settings: "/settings", Account: "/account",
  });
  for (const access of [manager, member]) {
    assert.deepEqual(destinations(access), {
      Dashboard: "/client/dashboard", Workspaces: "/workspaces", Calendar: "/client/calendar",
      Reminders: null, Settings: null, Account: "/client/account",
    });
  }
  assert.deepEqual(destinations(assistant), {
    Dashboard: "/dashboard", Workspaces: "/workspaces", Calendar: "/calendar",
    Reminders: "/reminders", Settings: null, Account: "/account",
  });
  assert.equal(destinations(main).Reminders, "/reminders");
  assert.equal(destinations(withoutAssignment).Dashboard, null);
  assert.equal(destinations(withoutAssignment).Calendar, null);
  assert.equal(destinations(withoutAssignment).Settings, "/settings");
  assert.equal(destinations(null).Workspaces, "/workspaces");
});

test("enabled role-specific destinations remain within existing route guards", () => {
  for (const source of [administrator, manager, member, assistant, main, withoutAssignment,
    { platformRoles: ["administrator"], memberships: [{ role: "assistant_consultant" }] },
    { platformRoles: ["administrator", "main_consultant"], memberships: [] }]) {
    const access = {
      ...source,
      status: "authorized",
      userId: "test",
      displayName: "test",
      defaultWorkspace: "consultant",
      memberships: source.memberships.map(({ role }) => ({
        role, organisationId: "test", isPrimary: false, jobTitle: "",
      })),
    };
    for (const { href } of getGlobalNavigationItems(source)) {
      if (!href || href === "/workspaces") continue;
      assert.equal(href.startsWith("/client/")
        ? canAccessWorkspace(access, "client")
        : canAccessConsultantRoute(access, href), true, href);
      assert.notEqual(href, "/client/notifications");
    }
  }
});

test("unavailable items are non-interactive and active links expose aria-current", () => {
  const html = renderToStaticMarkup(React.createElement(GlobalNavigationLinks, {
    access: member, pathname: "/client/calendar",
  }));
  assert.match(html, /href="\/client\/calendar"[^>]*aria-current="page"/);
  for (const label of ["Reminders", "Settings"]) {
    assert.match(html, new RegExp(`<span aria-disabled="true"[^>]*>.*?${label}.*?Unavailable</span></span>`));
  }
  assert.doesNotMatch(html, /href="\/settings"|href="\/client\/notifications"/);
  assert.equal(isGlobalNavigationItemActive("/workspaces", "/workspaces"), true);
  assert.equal(isGlobalNavigationItemActive("/workspaces-other", "/workspaces"), false);
  assert.equal(isGlobalNavigationItemActive("/client/calendar/day", "/client/calendar"), true);
});

test("existing consultant and client workspace links remain separate and reachable", () => {
  const consultant = renderToStaticMarkup(React.createElement(WorkspaceSidebar, { canManageSettings: true }));
  for (const href of ["/clients", "/monitored-records", "/work", "/reports", "/audit-history"]) {
    assert.ok(consultant.includes(`href="${href}"`), href);
  }
  const client = renderToStaticMarkup(React.createElement(ClientSidebar, {
    userName: "Fixture", jobTitle: "", isSeniorManager: true,
  }));
  for (const href of ["/client/dashboard", "/client/records", "/client/work", "/client/team", "/client/reports", "/client/notifications"]) {
    assert.ok(client.includes(`href="${href}"`), href);
  }
  assert.match(client, /aria-label="Global navigation"/);
  assert.match(client, /aria-label="Client workspace navigation"/);
  const memberHtml = renderToStaticMarkup(React.createElement(ClientSidebar, {
    userName: "Fixture", jobTitle: "", isSeniorManager: false,
  }));
  assert.ok(!memberHtml.includes('href="/client/team"'));
});

test("Workspaces mobile drawer traps focus, closes on Escape and makes content inert", () => {
  const shell = WorkspacesNavigationShell({ children: "Workspace cards" });
  const children = shell.props.children;
  const overlay = children[0];
  const sidebar = children[1];
  const content = children[2];
  assert.equal(sidebar.props.role, "dialog");
  assert.equal(sidebar.props["aria-modal"], "true");
  assert.equal(content.props.inert, true);

  const first = { focus() { global.document.activeElement = first; } };
  const last = { focus() { global.document.activeElement = last; } };
  const fakeSidebar = {
    querySelectorAll: () => [first, last],
    contains: (element) => element === first || element === last,
  };
  const previousDocument = global.document;
  global.document = {
    activeElement: first,
    getElementById: () => fakeSidebar,
  };
  try {
    let prevented = false;
    shell.props.onKeyDown({ key: "Tab", shiftKey: true, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(global.document.activeElement, last);
    prevented = false;
    shell.props.onKeyDown({ key: "Tab", shiftKey: false, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(global.document.activeElement, first);
    drawerClose = undefined;
    shell.props.onKeyDown({ key: "Escape" });
    assert.equal(drawerClose, false);
    drawerClose = undefined;
    overlay.props.onClick();
    assert.equal(drawerClose, false);
  } finally {
    global.document = previousDocument;
  }
});
