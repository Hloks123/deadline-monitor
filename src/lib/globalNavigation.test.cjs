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
  getSingleWorkspaceId,
  isGlobalNavigationItemActive,
  parseGlobalNavigationAccess,
} = require("./globalNavigation.ts");
const { canAccessConsultantRoute, canAccessWorkspace } = require("./auth/workspace.ts");
const { GlobalNavigationLinks, SingleWorkspaceNavigationLinks } = require("../components/navigation/GlobalNavigation.tsx");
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
process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "true";
process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = "true";

function destinations(access) {
  return Object.fromEntries(getGlobalNavigationItems(access).map(({ label, href }) => [label, href]));
}

test("global navigation exposes authorised Global workspaces without showing Workspace names", () => {
  const parsed = parseGlobalNavigationAccess({
    status: "authorized",
    platformRoles: [],
    memberships: [{ role: "client_user", name: "Private Company" }],
  });
  const items = getGlobalNavigationItems(parsed);
  assert.deepEqual(items.map(({ label }) => label), [
    "Dashboard", "Workspaces", "Team Performance", "Accounts", "Notifications", "Calendar", "Settings",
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
  assert.deepEqual(destinations(manager), {
    Dashboard: "/client/global-dashboard", Workspaces: "/workspaces", "Team Performance": "/team-performance",
    Accounts: "/global-accounts", Notifications: "/global-notifications", Calendar: "/client/global-calendar",
    Settings: "/global-settings",
  });
  assert.deepEqual(destinations(member), {
    Dashboard: "/client/global-dashboard", Workspaces: "/workspaces", "Team Performance": "/team-performance",
    Accounts: "/global-accounts", Notifications: "/global-notifications", Calendar: "/client/global-calendar", Settings: "/global-settings",
  });
  assert.deepEqual(destinations(assistant), {
    Dashboard: "/dashboard", Workspaces: "/workspaces", Calendar: "/calendar",
    Reminders: "/reminders", Settings: "/global-settings", Account: "/account",
  });
  assert.equal(Object.prototype.hasOwnProperty.call(destinations(administrator), "Team Performance"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(destinations(assistant), "Team Performance"), false);
  assert.equal(destinations(main).Reminders, "/reminders");
  assert.equal(destinations(withoutAssignment).Dashboard, null);
  assert.equal(destinations(withoutAssignment).Calendar, null);
  assert.equal(destinations(withoutAssignment).Settings, "/settings");
  assert.equal(destinations(null).Workspaces, "/workspaces");
});

test("global notifications stay unavailable when task capabilities are gated", () => {
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "false";
  assert.equal(destinations(member).Notifications, null);
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "true";
  process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = "false";
  assert.equal(destinations(member).Notifications, null);
  process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = "true";
  assert.equal(destinations(member).Notifications, "/global-notifications");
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
      const allowed = href === "/global-settings"
        ? true
        : href === "/global-accounts"
          ? source.memberships.some(({ role }) => role === "client_administrator" || role === "client_user")
        : href === "/global-reminders" || href === "/global-notifications"
            ? canAccessWorkspace(access, "client")
          : href === "/team-performance"
            ? canAccessWorkspace(access, "client")
          : href.startsWith("/client/")
            ? canAccessWorkspace(access, "client")
            : canAccessConsultantRoute(access, href);
      assert.equal(allowed, true, href);
      assert.notEqual(href, "/client/notifications");
    }
  }
});

test("unavailable items are non-interactive and active links expose aria-current", () => {
  const html = renderToStaticMarkup(React.createElement(GlobalNavigationLinks, {
    access: member, pathname: "/client/global-calendar",
  }));
  assert.match(html, /href="\/client\/global-calendar"[^>]*aria-current="page"/);
  assert.match(html, /href="\/team-performance"/);
  assert.match(html, /href="\/global-notifications"/);
  assert.match(html, /href="\/global-settings"/);
  assert.doesNotMatch(html, /href="\/settings"|href="\/client\/notifications"|>3</);
  assert.equal(isGlobalNavigationItemActive("/workspaces", "/workspaces"), true);
  assert.equal(isGlobalNavigationItemActive("/workspaces-other", "/workspaces"), false);
  assert.equal(isGlobalNavigationItemActive("/client/calendar/day", "/client/calendar"), true);
});

test("single Workspace links use the server-confirmed ID and respect roles", () => {
  const id = "65648708-cf21-4de2-855f-814256f58e88";
  for (const role of ["client_administrator", "client_user"]) {
    const access = { platformRoles: [], memberships: [{ role, organisationId: id }] };
    const html = renderToStaticMarkup(React.createElement(SingleWorkspaceNavigationLinks, { access, workspaceId: id }));
    for (const route of ["dashboard", "records", "work", "reports", "audit-history", "calendar"]) {
      assert.ok(html.includes(`href="/client/${route}?workspace=${id}"`), route);
    }
    assert.equal(html.includes(`href="/client/team?workspace=${id}"`), role === "client_administrator");
    assert.equal(renderToStaticMarkup(React.createElement(SingleWorkspaceNavigationLinks, { access, workspaceId: null })), "");
    assert.equal(renderToStaticMarkup(React.createElement(SingleWorkspaceNavigationLinks, { access, workspaceId: "unrelated" })), "");
  }
  const consultant = { platformRoles: ["main_consultant"], memberships: [{ role: "client_user", organisationId: id }] };
  assert.equal(renderToStaticMarkup(React.createElement(SingleWorkspaceNavigationLinks, { access: consultant, workspaceId: id })), "");
});

test("single Workspace mode changes when the server roster changes", () => {
  const access = { platformRoles: [], memberships: [
    { role: "client_user", organisationId: "a" },
    { role: "client_user", organisationId: "b" },
  ] };
  const one = { complete: true, workspaces: [{ id: "a", name: "A" }], items: [], failedWorkspaces: [] };
  assert.equal(getSingleWorkspaceId(access, one), "a");
  assert.equal(getSingleWorkspaceId(access, { ...one, workspaces: [...one.workspaces, { id: "b", name: "B" }] }), null);
  assert.equal(getSingleWorkspaceId(access, { ...one, complete: false }), null);
  assert.equal(getSingleWorkspaceId(access, { ...one, workspaces: [{ id: "unrelated", name: "Other" }] }), null);
  assert.equal(getSingleWorkspaceId({ ...access, memberships: [] }, one), null);
});

test("existing consultant and client workspace links remain separate and reachable", () => {
  const consultant = renderToStaticMarkup(React.createElement(WorkspaceSidebar, { canManageSettings: true, showOperationalNavigation: true }));
  for (const href of ["/clients", "/monitored-records", "/work", "/reports", "/audit-history"]) {
    assert.ok(consultant.includes(`href="${href}"`), href);
  }
  const client = renderToStaticMarkup(React.createElement(ClientSidebar, {
    userName: "Fixture", jobTitle: "", isSeniorManager: true,
  }));
  for (const href of ["/client/dashboard", "/client/records", "/client/work", "/client/team", "/client/reports", "/client/notifications"]) {
    assert.ok(client.includes(`href="${href}"`), href);
  }
  assert.ok(!client.includes('href="/client/account"'));
  assert.match(client, /aria-label="Global navigation"/);
  assert.match(client, /aria-label="Client workspace navigation"/);
  const memberHtml = renderToStaticMarkup(React.createElement(ClientSidebar, {
    userName: "Fixture", jobTitle: "", isSeniorManager: false,
  }));
  assert.ok(!memberHtml.includes('href="/client/team"'));
});

test("Administrator sidebar exposes platform destinations without consultant operations", () => {
  const html = renderToStaticMarkup(React.createElement(WorkspaceSidebar, {
    canManageSettings: true, isAdministrator: true, showOperationalNavigation: false,
    displayName: "Administrator profile",
  }));
  assert.match(html, /Platform administration/);
  assert.match(html, /Administrator profile/);
  for (const href of ["/settings", "/account", "/admin/workspaces"]) assert.ok(html.includes(`href="${href}"`), href);
  for (const href of ["/clients", "/monitored-records", "/work", "/reports", "/audit-history"]) {
    assert.ok(!html.includes(`href="${href}"`), href);
  }
  const global = renderToStaticMarkup(React.createElement(GlobalNavigationLinks, {
    access: administrator, pathname: "/dashboard",
  }));
  for (const href of ["/dashboard", "/workspaces", "/settings", "/account"]) {
    assert.ok(global.includes(`href="${href}"`), href);
  }
});

test("Manager and Member client sidebars render their authenticated profile names", () => {
  for (const [userName, isSeniorManager] of [
    ["Manager profile", true],
    ["Member profile", false],
  ]) {
    const html = renderToStaticMarkup(React.createElement(ClientSidebar, {
      userName,
      organisationName: "Test Workspace",
      jobTitle: "",
      isSeniorManager,
    }));
    assert.ok(html.includes(userName));
  }
});

test("authenticated Workspace access response includes the profile display name", async () => {
  const load = Module._load;
  const apiPath = path.resolve(__dirname, "../app/api/auth/workspace/route.ts");
  Module._load = function (request, parent, isMain) {
    if (request === "next/server") {
      return { NextResponse: { json: (body, init) => Response.json(body, init) } };
    }
    if (request === "@/lib/auth/workspace") {
      return {
        getWorkspaceAccess: async () => ({
          status: "authorized",
          userId: "administrator-user",
          displayName: "Administrator profile",
          platformRoles: ["administrator"],
          memberships: [],
        }),
        getWorkspacePath: () => "/settings",
      };
    }
    if (request === "@/lib/supabase/server") {
      return { createClient: async () => ({}) };
    }
    return load.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[apiPath];
    const response = await require(apiPath).GET();
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.userId, "administrator-user");
    assert.equal(body.displayName, "Administrator profile");
  } finally {
    Module._load = load;
    delete require.cache[apiPath];
  }
});

test("Administrator user-list API exposes Administrator assignment capability", async () => {
  const load = Module._load;
  const apiPath = path.resolve(__dirname, "../app/api/admin/users/route.ts");
  Module._load = function (request, parent, isMain) {
    if (request === "server-only") return {};
    if (request === "next/server") return { NextResponse: { json: (body, init) => Response.json(body, init) } };
    if (request === "@/lib/admin/authorization") return {
      requirePlatformRole: async () => ({ access: { userId: "admin", platformRoles: ["administrator"] } }),
      isAdministrator: (access) => access.platformRoles.includes("administrator"),
      isMainConsultant: (access) => access.platformRoles.includes("main_consultant"),
    };
    if (request === "@/lib/supabase/admin") return {
      createAdminClient: () => ({
        from() {
          const query = {
            select: () => query, order: () => query,
            then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
          };
          return query;
        },
      }),
    };
    if (request === "@/lib/admin/audit") return {};
    return load.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[apiPath];
    const response = await require(apiPath).GET();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).capabilities.canAssignAdministrator, true);
  } finally {
    Module._load = load;
    delete require.cache[apiPath];
  }
});

test("Administrator Workspace directory reads usage with the authenticated client", async () => {
  const load = Module._load;
  const apiPath = path.resolve(__dirname, "../app/api/admin/organisations/route.ts");
  let usageCalls = 0;
  Module._load = function (request, parent, isMain) {
    if (request === "server-only") return {};
    if (request === "next/server") return { NextResponse: { json: (body, init) => Response.json(body, init) } };
    if (request === "@/lib/auth/workspace") return {
      getWorkspaceAccess: async () => ({ status: "authorized", platformRoles: ["administrator"], memberships: [] }),
    };
    if (request === "@/lib/supabase/server") return {
      createClient: async () => ({
        rpc: async (_name, args) => {
          usageCalls++;
          assert.equal(args.target_organisation_id, "workspace");
          return { data: { activeUsers: 2, limit: 5, unlimited: false, remaining: 3, overLimit: false }, error: null };
        },
      }),
    };
    if (request === "@/lib/supabase/admin") return {
      createAdminClient: () => ({
        rpc() { throw new Error("Usage must not use service-role identity"); },
        from(table) {
          const query = {
            select: () => query, order: () => query, in: () => query, eq: () => query,
            then: (resolve, reject) => Promise.resolve({
              data: table === "organisations" ? [{ id: "workspace", name: "Workspace" }] : [],
              error: null,
            }).then(resolve, reject),
          };
          return query;
        },
      }),
    };
    if (request === "@/lib/admin/authorization" || request === "@/lib/admin/audit") return {};
    return load.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[apiPath];
    const response = await require(apiPath).GET(new Request("http://localhost/api/admin/organisations?includeInactive=true"));
    assert.equal(response.status, 200);
    assert.equal(usageCalls, 1);
    assert.equal((await response.json()).organisations[0].usage.activeUsers, 2);
  } finally {
    Module._load = load;
    delete require.cache[apiPath];
  }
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
