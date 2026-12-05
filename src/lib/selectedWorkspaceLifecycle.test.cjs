/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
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

// Minimal hook runtime + router so the real useSelectedWorkspace hook can run without a DOM.
let hookState;
let location = { pathname: "/client/records", search: "" };
const replaced = [];
const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => void store.set(key, String(value)),
    removeItem: (key) => void store.delete(key),
  },
};

const reactMock = {
  useState(initial) {
    const slot = hookState.index++;
    if (!(slot in hookState.slots)) hookState.slots[slot] = typeof initial === "function" ? initial() : initial;
    return [hookState.slots[slot], (value) => {
      const next = typeof value === "function" ? value(hookState.slots[slot]) : value;
      if (!Object.is(next, hookState.slots[slot])) { hookState.slots[slot] = next; hookState.dirty = true; }
    }];
  },
  useSyncExternalStore(_subscribe, getSnapshot) {
    return getSnapshot();
  },
  useRef(initial) {
    const slot = hookState.index++;
    if (!(slot in hookState.slots)) hookState.slots[slot] = { current: initial };
    return hookState.slots[slot];
  },
  useCallback(fn, deps) {
    const slot = hookState.index++;
    const previous = hookState.slots[slot];
    if (previous && previous.deps.every((dep, i) => Object.is(dep, deps[i]))) return previous.fn;
    hookState.slots[slot] = { fn, deps };
    return fn;
  },
  useEffect(fn, deps) {
    const slot = hookState.index++;
    const previous = hookState.slots[slot];
    if (!previous || !deps || !previous.deps.every((dep, i) => Object.is(dep, deps[i]))) {
      hookState.slots[slot] = { deps };
      hookState.effects.push(fn);
    }
  },
};
const navigationMock = {
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(location.search),
  useRouter: () => ({
    replace(url) {
      replaced.push(url);
      const [pathname, search = ""] = url.split("?");
      location = { pathname, search };
    },
  }),
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "react" && parent && /useSelectedWorkspace\.ts$/.test(parent.filename)) return reactMock;
  if (request === "next/navigation") return navigationMock;
  return originalLoad.call(this, request, parent, isMain);
};

const useSelectedWorkspace = require("../components/client/useSelectedWorkspace.ts").default;
const useWorkspaceHref = require("../components/client/useWorkspaceHref.ts").default;
const {
  SELECTED_WORKSPACE_STORAGE_KEY,
  clearRejectedWorkspaceId,
  readRememberedWorkspaceId,
  rememberWorkspaceId,
  resolveSelectedWorkspaceId,
} = require("./selectedWorkspace.ts");

function mount(hook, url) {
  const [pathname, search = ""] = url.split("?");
  location = { pathname, search };
  replaced.length = 0;
  hookState = { slots: {}, index: 0, effects: [], dirty: false };
  const state = hookState;
  function render() {
    hookState = state;
    for (let pass = 0; pass < 10; pass++) {
      state.index = 0;
      state.dirty = false;
      state.result = hook();
      const effects = state.effects.splice(0);
      effects.forEach((effect) => effect());
      if (!state.dirty && effects.length === 0) break;
    }
    return state.result;
  }
  render();
  return { get: () => render() };
}

const A = "65648708-cf21-4de2-855f-814256f58e88";
const B = "0b8d2f4e-1111-4222-8333-944455556666";

test.beforeEach(() => store.clear());

test("1. initial selection: URL Workspace is used and only remembered once the server confirms it", () => {
  const view = mount(useSelectedWorkspace, `/client/dashboard?workspace=${A}`);
  assert.equal(view.get().ready, true);
  assert.equal(view.get().workspaceId, A);
  assert.equal(readRememberedWorkspaceId(), "");
  view.get().confirm(A);
  assert.equal(readRememberedWorkspaceId(), A);
  assert.deepEqual(replaced, []);
});

test("2/3. refresh and reopen without ?workspace restore the confirmed Workspace and canonicalise the URL", () => {
  rememberWorkspaceId(A);
  for (const route of ["/client/dashboard", "/client/records", "/client/work", "/client/reports", "/client/audit-history", "/client/notifications"]) {
    const view = mount(useSelectedWorkspace, route);
    assert.equal(view.get().ready, true, route);
    assert.equal(view.get().workspaceId, A, route);
    // The hint is not written to the URL until the server confirms it.
    assert.deepEqual(replaced, [], route);
    view.get().confirm(A);
    assert.deepEqual(replaced, [`${route}?workspace=${A}`], route);
  }
});

test("canonicalising keeps other query parameters", () => {
  rememberWorkspaceId(A);
  const view = mount(useSelectedWorkspace, "/client/records?filter=expired");
  view.get().confirm(A);
  assert.deepEqual(replaced, [`/client/records?filter=expired&workspace=${A}`]);
});

test("nothing is chosen while the remembered value is unread or absent", () => {
  const view = mount(useSelectedWorkspace, "/client/records");
  assert.equal(view.get().ready, true);
  assert.equal(view.get().workspaceId, "");
});

test("4. switching A -> B replaces the remembered Workspace and no link keeps A", () => {
  rememberWorkspaceId(A);
  const view = mount(useSelectedWorkspace, `/client/dashboard?workspace=${B}`);
  assert.equal(view.get().workspaceId, B);
  view.get().confirm(B);
  assert.equal(readRememberedWorkspaceId(), B);
  const hrefs = mount(useWorkspaceHref, `/client/records?workspace=${B}`).get();
  for (const base of ["/client/dashboard", "/client/records", "/client/records/rec-1", "/client/work", "/client/reports", "/client/audit-history", "/client/notifications"]) {
    const href = hrefs(base);
    assert.equal(href, `${base}?workspace=${B}`);
    assert.ok(!href.includes(A));
  }
});

test("5/6. a stale or unauthorised remembered Workspace is cleared and never reused", () => {
  rememberWorkspaceId(A);
  const view = mount(useSelectedWorkspace, "/client/records");
  assert.equal(view.get().workspaceId, A);
  view.get().reject(A);
  assert.equal(readRememberedWorkspaceId(), "");
  assert.equal(view.get().workspaceId, "");
  assert.deepEqual(replaced, []);
});

test("an unauthorised URL Workspace does not erase a different remembered Workspace", () => {
  rememberWorkspaceId(A);
  const view = mount(useSelectedWorkspace, `/client/records?workspace=${B}`);
  view.get().reject(B);
  assert.equal(readRememberedWorkspaceId(), A);
  assert.equal(clearRejectedWorkspaceId(B), false);
  assert.equal(view.get().workspaceId, B);
});

test("malformed remembered values are ignored and the URL always wins", () => {
  store.set(SELECTED_WORKSPACE_STORAGE_KEY, "not-a-workspace-id");
  assert.equal(readRememberedWorkspaceId(), "");
  store.set(SELECTED_WORKSPACE_STORAGE_KEY, A);
  assert.equal(resolveSelectedWorkspaceId(B, A), B);
  assert.equal(resolveSelectedWorkspaceId("  ", A), A);
  assert.equal(resolveSelectedWorkspaceId("", ""), "");
  rememberWorkspaceId("<script>");
  assert.equal(store.get(SELECTED_WORKSPACE_STORAGE_KEY), A);
});

test("12/13. every Workspace module and record link resolves from the remembered Workspace", () => {
  rememberWorkspaceId(A);
  const href = mount(useWorkspaceHref, "/client/records/rec-1").get();
  for (const base of ["/client/records", "/client/records/rec-1", "/client/work", "/client/reports", "/client/audit-history"]) {
    assert.equal(href(base), `${base}?workspace=${A}`);
  }
  store.clear();
  assert.equal(mount(useWorkspaceHref, "/client/records").get()("/client/records"), "/client/records");
});

test("source: pages and shell use the shared selection instead of ad-hoc URL parsing", () => {
  const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
  for (const file of ["components/client/ClientWorkspaceShell.tsx", "components/client/useClientWorkspaceData.ts", "app/client/audit-history/page.tsx"]) {
    const source = read(file);
    assert.match(source, /useSelectedWorkspace/, file);
    assert.doesNotMatch(source, /searchParams\.get\("workspace"\)/, file);
  }
  const detail = read("app/client/records/[id]/page.tsx");
  assert.doesNotMatch(detail, /href="\/client\/records"/);
  assert.match(read("components/auth/SignOutButton.tsx"), /clearRememberedWorkspaceId/);
});

// ---- Server authorisation is unchanged and independent of any remembered hint ----

function routeFixture({ memberships }) {
  const userId = "user-1";
  const access = {
    status: "authorized",
    userId,
    displayName: "Fixture",
    platformRoles: [],
    memberships,
  };
  const organisations = [
    { id: A, name: "Workspace A" },
    { id: B, name: "Workspace B" },
  ];
  const queried = [];
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: userId, email: "u@example.com" } }, error: null }) },
    from(table) {
      const filters = {};
      const query = {
        select: () => query,
        eq(column, value) { filters[column] = value; return query; },
        order: () => query,
        maybeSingle: async () => {
          queried.push({ table, filters: { ...filters } });
          return { data: organisations.find((org) => org.id === filters.id) || null, error: null };
        },
        then(resolve, reject) {
          queried.push({ table, filters: { ...filters } });
          return Promise.resolve({ data: [{ payload: { id: `rec-${filters.organisation_id}` } }], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const admin = {
    from() {
      const query = {
        select: () => query, eq: () => query, in: () => query,
        then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      };
      return query;
    },
  };
  return { access, supabase, admin, queried };
}

async function callRoute(fixture, url) {
  const routePath = path.resolve(__dirname, "../app/api/client/workspace/route.ts");
  const load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "@/lib/supabase/server") return { createClient: async () => fixture.supabase };
    if (request === "@/lib/supabase/admin") return { createAdminClient: () => fixture.admin };
    if (request === "@/lib/auth/workspace") return { getWorkspaceAccess: async () => fixture.access };
    if (request === "@/lib/admin/authorization") {
      return { adminServiceUnavailable: () => new Response(null, { status: 503 }), safeBackendFailure: () => new Response(null, { status: 503 }) };
    }
    if (request === "next/server") return { NextResponse: { json: (body, init) => Response.json(body, init) } };
    return load.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[routePath];
    const { GET } = require(routePath);
    const response = await GET(new Request(url));
    return { status: response.status, body: await response.json() };
  } finally {
    Module._load = load;
    delete require.cache[routePath];
  }
}

const membership = (organisationId, role, isPrimary) => ({ organisationId, role, isPrimary, jobTitle: "Job" });

test("7. single-Workspace user resolves their one Workspace without ?workspace, server-verified", async () => {
  for (const [role, primary] of [["client_administrator", true], ["client_user", false]]) {
    const fixture = routeFixture({ memberships: [membership(A, role, primary)] });
    const result = await callRoute(fixture, "http://localhost/api/client/workspace");
    assert.equal(result.status, 200, role);
    assert.equal(result.body.organisation.id, A);
    assert.equal(result.body.organisation.role, role);
    assert.equal(result.body.organisation.isSeniorManager, primary);
  }
});

test("multi-Workspace user without a selection fails closed; with a selection gets only that Workspace", async () => {
  const fixture = routeFixture({ memberships: [membership(A, "client_user", false), membership(B, "client_user", false)] });
  const none = await callRoute(fixture, "http://localhost/api/client/workspace");
  assert.equal(none.status, 400);
  assert.equal(none.body.status, "workspace_required");
  assert.equal(none.body.records, undefined);
  const selected = await callRoute(fixture, `http://localhost/api/client/workspace?workspace=${B}`);
  assert.equal(selected.status, 200);
  assert.equal(selected.body.organisation.id, B);
  assert.deepEqual(selected.body.records, [{ id: `rec-${B}` }]);
  assert.ok(!JSON.stringify(selected.body).includes(A));
});

test("6/10. an unauthorised or stale Workspace ID is rejected without any data query", async () => {
  const fixture = routeFixture({ memberships: [membership(A, "client_user", false)] });
  const result = await callRoute(fixture, `http://localhost/api/client/workspace?workspace=${B}`);
  assert.equal(result.status, 403);
  assert.equal(result.body.status, "no_membership");
  assert.deepEqual(fixture.queried, []);
  const single = await callRoute(fixture, "http://localhost/api/client/workspace");
  assert.equal(single.body.organisation.id, A);
});

test("8. zero authorised Workspaces fail closed", async () => {
  const fixture = routeFixture({ memberships: [] });
  for (const url of ["http://localhost/api/client/workspace", `http://localhost/api/client/workspace?workspace=${A}`]) {
    const result = await callRoute(fixture, url);
    assert.equal(result.status, 403);
    assert.equal(result.body.status, "no_membership");
  }
  const consultantOnly = routeFixture({ memberships: [membership(A, "assistant_consultant", false)] });
  assert.equal((await callRoute(consultantOnly, "http://localhost/api/client/workspace")).status, 403);
});
