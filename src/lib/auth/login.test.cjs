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
    const base = path.resolve(__dirname, "..", "..", request.slice(2));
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
Module._load = function (request, parent, isMain) {
  if (request === "next/image") {
    return function MockImage(props) {
      return React.createElement("img", { src: props.src, alt: props.alt });
    };
  }
  if (request === "next/link") {
    return function MockLink({ href, children, ...rest }) {
      return React.createElement("a", { href, ...rest }, children);
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LoginForm = require("@/app/login/LoginForm").default;
const { handleLoginPost } = require("@/lib/auth/login");
const { getWorkspacePath } = require("@/lib/auth/workspace");

function buildFormRequest(fields) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) params.set(key, value);
  }
  return new Request("http://localhost:3101/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
}

test("LoginForm renders a POST form targeting /api/auth/login and never GET", () => {
  const html = renderToStaticMarkup(React.createElement(LoginForm, {}));
  assert.match(html, /<form[^>]*action="\/api\/auth\/login"[^>]*method="post"/i);
  assert.doesNotMatch(html, /<form[^>]*method="get"/i);
  assert.match(html, /name="email"/);
  assert.match(html, /name="password"/);
});

test("POST /api/auth/login redirects safely on missing credentials without calling Supabase", async () => {
  let clientCreated = false;
  const response = await handleLoginPost(
    buildFormRequest({ email: "   ", password: "" }),
    {
      createClient: async () => {
        clientCreated = true;
        throw new Error("Should not be called");
      },
      getWorkspaceAccess: async () => ({ status: "unauthenticated" }),
      getWorkspacePath,
    },
  );
  assert.equal(clientCreated, false);
  assert.equal(response.status, 303);
  assert.equal(
    response.headers.get("location"),
    "http://localhost:3101/login?error=missing-credentials",
  );
});

test("POST /api/auth/login calls signInWithPassword and redirects invalid credentials without exposing password", async (t) => {
  const secret = "SuperSecret!Password123";
  const signInCalls = [];
  const log = t.mock.method(console, "log", () => {});
  const error = t.mock.method(console, "error", () => {});

  const response = await handleLoginPost(
    buildFormRequest({ email: " dm-manager@example.test ", password: secret }),
    {
      createClient: async () => ({
        auth: {
          signInWithPassword: async (creds) => {
            signInCalls.push(creds);
            return { error: { code: "invalid_credentials" } };
          },
          signOut: async () => ({ error: null }),
        },
      }),
      getWorkspaceAccess: async () => ({ status: "unauthenticated" }),
      getWorkspacePath,
    },
  );

  assert.deepEqual(signInCalls, [
    { email: "dm-manager@example.test", password: secret },
  ]);
  assert.equal(response.status, 303);
  const location = response.headers.get("location");
  assert.equal(location, "http://localhost:3101/login?error=invalid-credentials");
  assert.ok(!location.includes(secret));
  assert.equal(log.mock.callCount(), 0);
  assert.equal(error.mock.callCount(), 0);
});

test("POST /api/auth/login routes authorised users to their expected workspace destination", async () => {
  const cases = [
    {
      name: "single-workspace manager -> /client/dashboard",
      access: {
        status: "authorized",
        userId: "u-mgr",
        displayName: "Manager",
        platformRoles: [],
        memberships: [
          {
            organisationId: "org-1",
            role: "client_administrator",
            isPrimary: true,
            jobTitle: "Manager",
          },
        ],
        defaultWorkspace: "client",
      },
      expectedLocation: "http://localhost:3101/client/dashboard",
    },
    {
      name: "multi-workspace client -> /workspaces",
      access: {
        status: "authorized",
        userId: "u-multi",
        displayName: "Multi",
        platformRoles: [],
        memberships: [
          {
            organisationId: "org-1",
            role: "client_administrator",
            isPrimary: true,
            jobTitle: "Manager",
          },
          {
            organisationId: "org-2",
            role: "client_user",
            isPrimary: false,
            jobTitle: "Member",
          },
        ],
        defaultWorkspace: "client",
      },
      expectedLocation: "http://localhost:3101/workspaces",
    },
    {
      name: "administrator without membership -> /dashboard",
      access: {
        status: "authorized",
        userId: "u-admin",
        displayName: "Admin",
        platformRoles: ["administrator"],
        memberships: [],
        defaultWorkspace: "consultant",
      },
      expectedLocation: "http://localhost:3101/dashboard",
    },
    {
      name: "main_consultant without assistant membership -> /settings",
      access: {
        status: "authorized",
        userId: "u-mc",
        displayName: "Main Consultant",
        platformRoles: ["main_consultant"],
        memberships: [],
        defaultWorkspace: "consultant",
      },
      expectedLocation: "http://localhost:3101/settings",
    },
  ];

  for (const testCase of cases) {
    const secret = "ManagerPass!2026";
    const response = await handleLoginPost(
      buildFormRequest({ email: "user@example.test", password: secret }),
      {
        createClient: async () => ({
          auth: {
            signInWithPassword: async () => ({ error: null }),
            signOut: async () => ({ error: null }),
          },
        }),
        getWorkspaceAccess: async () => testCase.access,
        getWorkspacePath,
      },
    );
    assert.equal(response.status, 303, testCase.name);
    assert.equal(
      response.headers.get("location"),
      testCase.expectedLocation,
      testCase.name,
    );
    assert.ok(!response.headers.get("location").includes(secret));
  }
});

test("POST /api/auth/login signs out when workspace access is not authorized", async () => {
  const scenarios = [
    { status: "profile_inactive", expectedError: "inactive" },
    { status: "profile_missing", expectedError: "no-access" },
    { status: "no_membership", expectedError: "no-access" },
    { status: "unavailable", expectedError: "auth-unavailable" },
  ];

  for (const scenario of scenarios) {
    let signedOut = 0;
    const response = await handleLoginPost(
      buildFormRequest({ email: "user@example.test", password: "ValidPassword!123" }),
      {
        createClient: async () => ({
          auth: {
            signInWithPassword: async () => ({ error: null }),
            signOut: async () => {
              signedOut += 1;
              return { error: null };
            },
          },
        }),
        getWorkspaceAccess: async () => ({ status: scenario.status }),
        getWorkspacePath,
      },
    );
    assert.equal(signedOut, 1);
    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get("location"),
      `http://localhost:3101/login?error=${scenario.expectedError}`,
    );
  }
});

test("local Supabase redirects use port 3000 while acceptance reads the site URL", () => {
  const repoRoot = path.resolve(__dirname, "..", "..", "..");
  const acceptance = fs.readFileSync(
    path.join(repoRoot, "scripts", "test-phase-3-2-workspace-acceptance.mjs"),
    "utf8",
  );
  const configToml = fs.readFileSync(
    path.join(repoRoot, "supabase", "config.toml"),
    "utf8",
  );
  assert.doesNotMatch(acceptance, /:3000|port:\s*3000/);
  assert.match(acceptance, /process\.env\.NEXT_PUBLIC_SITE_URL/);
  assert.match(configToml, /^\s*site_url = "http:\/\/localhost:3000"/m);
  assert.match(configToml, /"http:\/\/localhost:3000\/\*\*"/);
  assert.doesNotMatch(configToml, /(?:localhost|127\.0\.0\.1):3101/);
});
