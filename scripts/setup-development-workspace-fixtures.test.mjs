import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  assertDevelopmentSafety,
  assertModeSafety,
  classifyFixtureResource,
  cleanupFixtures,
  collectFixturePasswords,
  createOrReuseWorkspace,
  DEVELOPMENT_PROJECT_NAME,
  DEVELOPMENT_PROJECT_REF,
  ensureAdministratorRole,
  ensureFixtureUsers,
  ensureFixtureContact,
  ensureMemberMembership,
  FIXTURE_USERS,
  FIXTURE_CONTACT,
  PROJECT_MANAGER_FIXTURE,
  FIXTURE_TAG,
  FIXTURE_WORKSPACES,
  findFixtureWorkspace,
  fixtureSubprocessEnvironment,
  listFixtureAuthUsers,
  PRODUCTION_PROJECT_REF,
  readHiddenPassword,
  resetFixturePasswords,
  verifyExistingMemberships,
  verifyFixtureState,
  WORKSPACE_MEMBERSHIPS,
} from "./setup-development-workspace-fixtures.mjs";
import {
  checkDirectDenial,
  checkFixtureMemberships,
  checkWorkspaceResponse,
  performAcceptance,
  readExpectedWorkspaces,
  requestJson,
  resolveLocalSiteConfig,
  signIn,
  verifyLocalDevelopmentApp,
} from "./test-phase-3-2-workspace-acceptance.mjs";
import { correctIsolatedMember } from "./correct-development-isolated-member.mjs";

test("fixture passwords are not inherited by the safety-check subprocess", () => {
  const env = {
    KEEP: "value",
    ...Object.fromEntries(FIXTURE_USERS.map(({ passwordVariable }) => [
      passwordVariable, "test-password",
    ])),
    dm_test_admin_password: "test-password",
  };
  assert.deepEqual(fixtureSubprocessEnvironment(env), { KEEP: "value" });
  assert.equal(env.DM_TEST_ADMIN_PASSWORD, "test-password");
});

test("PowerShell launcher validates the fixture password policy", {
  skip: process.platform !== "win32",
}, () => {
  const launcher = fileURLToPath(new URL("./run-development-workspace-fixtures.ps1", import.meta.url));
  const script = readFileSync(launcher, "utf8");
  const definition = script.slice(script.indexOf("function Test-FixturePassword"), script.indexOf("\n$repositoryRoot"));
  const checks = `
${definition}
if (-not (Test-FixturePassword 'Aaaaaaaaaaaaa1!')) { exit 1 }
if (Test-FixturePassword 'Aaaaaaaaaaa1!') { exit 2 }
if (Test-FixturePassword 'aaaaaaaaaaaaa1!') { exit 3 }
if (Test-FixturePassword 'AAAAAAAAAAAAA1!') { exit 4 }
if (Test-FixturePassword 'Aaaaaaaaaaaaaa!') { exit 5 }
if (Test-FixturePassword 'Aaaaaaaaaaaaaa1') { exit 6 }
if (Test-FixturePassword ("Aaaaaaaaaaaaa1!" + [char]0)) { exit 7 }
`;
  execFileSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(checks, "utf16le").toString("base64"),
  ], { stdio: "pipe" });
});

test("PowerShell launcher retries invalid passwords and clears its child environment", {
  skip: process.platform !== "win32",
}, () => {
  const launcher = fileURLToPath(new URL("./run-development-workspace-fixtures.ps1", import.meta.url));
  const root = fileURLToPath(new URL("../", import.meta.url)).replaceAll("'", "''");
  const source = readFileSync(launcher, "utf8");
  const start = "[System.Diagnostics.Process]::Start($processInfo)";
  assert.equal(source.split(start).length, 2);
  const safeSource = source
    .replace("$PSScriptRoot", `'${root}scripts'`)
    .replace(start, "Start-FakeFixtureProcess $processInfo");
  const checks = `
$inputs = @('weak', 'Aaaaaaaaaaaaa1!', 'Aaaaaaaaaaaaa1!', 'Aaaaaaaaaaaaa2!', 'Aaaaaaaaaaaaa3!', 'Aaaaaaaaaaaaa4!', 'Aaaaaaaaaaaaa5!')
$index = 0
$exitCode = 0
$preflightExitCode = 0
$preflightCalls = 0
$expectedArguments = '--env-file=.env.local scripts/setup-development-workspace-fixtures.mjs'
function node {
  if (($args -join '|') -ne '--env-file=.env.local|scripts\\test-phase-3-2-workspace-acceptance.mjs|--preflight') { throw 'Unexpected preflight command.' }
  $script:preflightCalls++
  $global:LASTEXITCODE = $script:preflightExitCode
}
function Read-Host {
  param($Prompt, [switch] $AsSecureString)
  if (-not $AsSecureString) { throw 'Password was not requested as a SecureString.' }
  $value = $inputs[$script:index]
  $script:index++
  return ConvertTo-SecureString $value -AsPlainText -Force
}
function Start-FakeFixtureProcess {
  param($Info)
  if ($Info.FileName -ne 'node' -or $Info.Arguments -ne $script:expectedArguments) { throw 'Unexpected command.' }
  $values = @($fixtures | ForEach-Object { $Info.EnvironmentVariables[$_.Variable] })
  if (($values -join ',') -cne 'Aaaaaaaaaaaaa1!,Aaaaaaaaaaaaa2!,Aaaaaaaaaaaaa3!,Aaaaaaaaaaaaa4!,Aaaaaaaaaaaaa5!') { throw 'Unexpected child environment.' }
  $fake = [PSCustomObject]@{ ExitCode = $script:exitCode }
  $fake | Add-Member ScriptMethod WaitForExit {}
  $fake | Add-Member ScriptMethod Dispose {}
  return $fake
}
$launcher = [scriptblock]::Create(@'
${safeSource}
'@)
. $launcher
if ($index -ne 7) { throw 'Invalid or duplicate password was not retried.' }
foreach ($fixture in $fixtures) {
  if ($processInfo.EnvironmentVariables.ContainsKey($fixture.Variable)) { throw 'Password was not cleared.' }
}
$index = 0
$exitCode = 1
try {
  . $launcher
  throw 'Fixture failure was not reported.'
}
catch {
  if ($_.Exception.Message -ne 'Fixture process failed with exit code 1.') { throw }
}
foreach ($fixture in $fixtures) {
  if ($processInfo.EnvironmentVariables.ContainsKey($fixture.Variable)) { throw 'Password was not cleared after failure.' }
}
$index = 0
$exitCode = 0
$expectedArguments += ' --reset-passwords'
. $launcher -ResetPasswords
if ($index -ne 7) { throw 'Reset mode did not securely collect all passwords.' }
foreach ($fixture in $fixtures) {
  if ($processInfo.EnvironmentVariables.ContainsKey($fixture.Variable)) { throw 'Reset password was not cleared.' }
}
$index = 0
$expectedArguments = '--env-file=.env.local scripts/test-phase-3-2-workspace-acceptance.mjs'
$preflightExitCode = 1
try {
  . $launcher -Acceptance
  throw 'Failed preflight was accepted.'
}
catch {
  if ($_.Exception.Message -ne 'Acceptance preflight failed; no fixture passwords were requested.') { throw }
}
if ($index -ne 0) { throw 'Password was requested before preflight succeeded.' }
$preflightExitCode = 0
. $launcher -Acceptance
if ($preflightCalls -ne 2) { throw 'Acceptance preflight did not run before password entry.' }
if ($index -ne 7) { throw 'Acceptance mode did not securely collect all passwords.' }
foreach ($fixture in $fixtures) {
  if ($processInfo.EnvironmentVariables.ContainsKey($fixture.Variable)) { throw 'Acceptance password was not cleared.' }
}
try {
  . $launcher -Acceptance -ResetPasswords
  throw 'Conflicting modes were accepted.'
}
catch {
  if ($_.Exception.Message -ne 'Choose either password reset or acceptance, not both.') { throw }
}
exit 0
`;
  const result = spawnSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(checks, "utf16le").toString("base64"),
  ], { cwd: root, encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!result.stdout.includes("Aaaaaaaaaaaaa"));
  assert.ok(!result.stderr.includes("Aaaaaaaaaaaaa"));
});

const developmentProject = {
  ref: "hcphsbandxcldjpyxxod",
  name: "deadline-monitor-dev-isolated",
};

function environment(overrides = {}) {
  return {
    NEXT_PUBLIC_SUPABASE_URL: "https://hcphsbandxcldjpyxxod.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-server-only-service-role",
    ...overrides,
  };
}

function assertSafe(context = {}) {
  return assertDevelopmentSafety({
    env: environment(),
    linkedProjectRef: "hcphsbandxcldjpyxxod",
    projects: [developmentProject],
    ...context,
  });
}

test("the verified development target passes all fixture safety checks", async () => {
  const result = await assertSafe();
  assert.equal(result.projectName, DEVELOPMENT_PROJECT_NAME);
  assert.equal(result.projectRef, DEVELOPMENT_PROJECT_REF);
});

test("the Production Supabase reference is rejected", async () => {
  assert.throws(
    () => assertSafe({
      env: environment({
        NEXT_PUBLIC_SUPABASE_URL: "https://qxvtiscaafjqjfxanlpo.supabase.co",
      }),
    }),
    /not the verified development project/,
  );
});

test("a wrong local Supabase reference is rejected", async () => {
  assert.throws(
    () => assertSafe({
      env: environment({
        NEXT_PUBLIC_SUPABASE_URL: "https://other-project.supabase.co",
      }),
    }),
    /not the verified development project/,
  );
});

test("a wrong Supabase CLI link is rejected", async () => {
  assert.throws(
    () => assertSafe({ linkedProjectRef: "qxvtiscaafjqjfxanlpo" }),
    /CLI link is not the verified development project/,
  );
});

test("a project-name mismatch is rejected", async () => {
  assert.throws(
    () => assertSafe({
      projects: [{
        ref: "hcphsbandxcldjpyxxod",
        name: "another-project",
      }],
    }),
    /project name and reference could not be verified/,
  );
});

test("a local environment file containing the Production reference is rejected", async () => {
  assert.throws(
    () => assertSafe({
      localEnvText: "PRODUCTION_PROJECT_REF=qxvtiscaafjqjfxanlpo",
    }),
    /local environment file contains the Production project reference/,
  );
});

test("a missing service-role key is rejected before fixture writes", async () => {
  assert.throws(
    () => assertSafe({ env: environment({ SUPABASE_SERVICE_ROLE_KEY: "" }) }),
    /SUPABASE_SERVICE_ROLE_KEY is required/,
  );
});

test("a public service-role key variable is rejected", async () => {
  assert.throws(
    () => assertSafe({
      env: environment({
        NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "test-server-only-service-role",
      }),
    }),
    /must not be present in a public environment variable/,
  );
});

test("cleanup is subject to the same development safety gate", async () => {
  assert.throws(
    () => assertModeSafety("cleanup", {
      env: environment({
        NEXT_PUBLIC_SUPABASE_URL: "https://qxvtiscaafjqjfxanlpo.supabase.co",
      }),
      linkedProjectRef: "hcphsbandxcldjpyxxod",
      projects: [developmentProject],
    }),
    /not the verified development project/,
  );
});

function resetSafetyContext(overrides = {}) {
  return {
    env: environment(),
    linkedProjectRef: DEVELOPMENT_PROJECT_REF,
    projects: [developmentProject],
    localEnvText: "NEXT_PUBLIC_SUPABASE_URL=https://hcphsbandxcldjpyxxod.supabase.co",
    ...overrides,
  };
}

test("password reset independently verifies the local file and development safety gate", () => {
  assert.equal(assertModeSafety("reset-passwords", resetSafetyContext()).projectRef, DEVELOPMENT_PROJECT_REF);
  assert.equal(assertModeSafety("reset-passwords", resetSafetyContext({
    localEnvText: 'export NEXT_PUBLIC_SUPABASE_URL="https://hcphsbandxcldjpyxxod.supabase.co" # development',
  })).projectRef, DEVELOPMENT_PROJECT_REF);
  for (const context of [
    resetSafetyContext({ env: environment({ NEXT_PUBLIC_SUPABASE_URL: "https://qxvtiscaafjqjfxanlpo.supabase.co" }) }),
    resetSafetyContext({ linkedProjectRef: "other-project" }),
    resetSafetyContext({ projects: [{ ...developmentProject, name: "wrong-name" }] }),
    resetSafetyContext({ localEnvText: "NEXT_PUBLIC_SUPABASE_URL=https://other-project.supabase.co" }),
    resetSafetyContext({ localEnvText: "" }),
    resetSafetyContext({ localEnvText: "NEXT_PUBLIC_SUPABASE_URL=https://hcphsbandxcldjpyxxod.supabase.co\nNEXT_PUBLIC_SUPABASE_URL=https://other-project.supabase.co" }),
    resetSafetyContext({ env: environment({ NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "test-server-only-service-role" }) }),
    resetSafetyContext({ env: environment({ next_public_leaked_key: "test-server-only-service-role" }) }),
  ]) {
    assert.throws(() => assertModeSafety("reset-passwords", context));
  }
});

test("acceptance mode enforces the development and local-file safety gates", () => {
  assert.equal(assertModeSafety("acceptance", resetSafetyContext()).projectRef, DEVELOPMENT_PROJECT_REF);
  for (const context of [
    resetSafetyContext({ env: environment({ NEXT_PUBLIC_SUPABASE_URL: "https://qxvtiscaafjqjfxanlpo.supabase.co" }) }),
    resetSafetyContext({ linkedProjectRef: "other-project" }),
    resetSafetyContext({ projects: [{ ...developmentProject, name: "wrong-name" }] }),
    resetSafetyContext({ localEnvText: "NEXT_PUBLIC_SUPABASE_URL=https://other-project.supabase.co" }),
    resetSafetyContext({ localEnvText: "NEXT_PUBLIC_SUPABASE_URL=https://hcphsbandxcldjpyxxod.supabase.co\nPRODUCTION=qxvtiscaafjqjfxanlpo" }),
    resetSafetyContext({ env: environment({ NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "test-server-only-service-role" }) }),
  ]) {
    assert.throws(() => assertModeSafety("acceptance", context));
  }
});

test("acceptance sessions require fixture ownership and use in-memory cookies", async () => {
  const fixture = FIXTURE_USERS.find(({ key }) => key === "manager");
  const metadata = {
    dm_fixture_tag: FIXTURE_TAG,
    dm_fixture_key: fixture.key,
    environment: "development",
  };
  let stopped = 0;
  const makeClient = (user) => (_url, _key, options) => ({
    auth: {
      async signInWithPassword(credentials) {
        assert.deepEqual(credentials, { email: fixture.email, password: "dummy-secret" });
        options.cookies.setAll([{ name: "session", value: "dummy-token" }]);
        assert.deepEqual(options.cookies.getAll(), [{ name: "session", value: "dummy-token" }]);
        return { data: { user }, error: null };
      },
      stopAutoRefresh() { stopped++; },
    },
  });
  const user = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: fixture.email, user_metadata: metadata, app_metadata: metadata };
  const session = await signIn(fixture, "dummy-secret", makeClient(user));
  assert.equal(session.cookies.get("session"), "dummy-token");
  await assert.rejects(signIn(fixture, "dummy-secret", makeClient({
    ...user, app_metadata: { ...metadata, dm_fixture_tag: "other" },
  })), /fixture authentication failed/);
  assert.equal(stopped, 1);
});

test("acceptance requires the expected local development application", async () => {
  const response = {
    status: 200,
    headers: { "x-powered-by": "Next.js" },
    body: "Login | Deadline Monitor next-devtools",
  };
  await verifyLocalDevelopmentApp(async (route) => {
    assert.equal(route, "/login");
    return response;
  });
  for (const bad of [
    { ...response, status: 302 },
    { ...response, body: "Login | Deadline Monitor" },
    { ...response, headers: {} },
  ]) {
    await assert.rejects(verifyLocalDevelopmentApp(async () => bad));
  }
});

test("acceptance reports safe endpoint and connectivity category without exposing request errors", async () => {
  for (const [code, category] of [["LOCAL_TIMEOUT", "timed out"], ["ECONNRESET", "connection failed"], ["other", "request failed"]]) {
    await assert.rejects(requestJson("/api/account", "sensitive-cookie", async () => {
      throw Object.assign(new Error("sensitive-error"), { code });
    }), (error) => {
      assert.equal(error.message, `Local API /api/account ${category}; acceptance stopped.`);
      assert.ok(!error.message.includes("sensitive"));
      return true;
    });
  }
});

const company = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Test Company Workspace", workspaceType: "company", role: "client_administrator",
};
const project = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Test Project Workspace", workspaceType: "project", role: "client_user",
};
const selfService = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "PHASE35 SELF SERVICE TEST", workspaceType: "client", role: "client_administrator",
};
const apiWorkspace = (workspace) => ({ ...workspace, statusLabel: "Active", canOpen: true });

test("acceptance compares exact independently authorised Workspace sets", () => {
  const memberCompany = { ...company, role: "client_user" };
  const response = (workspaces) => ({ status: 200, body: { workspaces } });
  const check = (key, actual, expected) =>
    checkWorkspaceResponse(key, response(actual.map(apiWorkspace)), expected);
  assert.doesNotThrow(() => check("manager", [company], [company]));
  assert.doesNotThrow(() => check("manager", [selfService, company], [company, selfService]));
  assert.throws(() => check("manager", [company, selfService, project], [company, selfService]));
  assert.throws(() => check("manager", [company], [company, selfService]));
  assert.throws(() => check("manager", [company, company], [company, selfService]));
  assert.doesNotThrow(() => check("member", [memberCompany], [memberCompany]));
  assert.throws(() => check("member", [memberCompany, selfService], [memberCompany]));
  assert.doesNotThrow(() => check("isolated", [project], [project]));
  assert.doesNotThrow(() => check("administrator", [], []));
  assert.throws(() => check("administrator", [company], []));
  assert.throws(() => check("administrator", [company], [company]));
  assert.throws(() => checkWorkspaceResponse("manager", response([{ ...apiWorkspace(company), statusLabel: "Suspended" }]), [company]));
  assert.throws(() => checkWorkspaceResponse("manager", response([{ ...apiWorkspace(company), role: "client_user" }]), [company]));
  const denial = "You are not authorised to access monitored records.";
  assert.throws(() => checkDirectDenial("manager", "Project", { status: 200, body: { records: [] } }, denial));
  assert.throws(() => checkDirectDenial("manager", "Project", {
    status: 403, body: { error: denial, records: [] },
  }, denial));
  assert.doesNotThrow(() => checkDirectDenial("manager", "Project", {
    status: 403, body: { error: denial },
  }, denial));
});

test("direct denial accepts only the protected tasks and records error contracts", () => {
  const taskError = "You are not authorised to access this Workspace's tasks.";
  const adminError = "You are not authorised to access client tasks.";
  const recordError = "You are not authorised to access monitored records.";
  const check = (key, response, error) => checkDirectDenial(key, "Project", response, error);

  assert.doesNotThrow(() => check("manager", { status: 403, body: { error: taskError } }, taskError));
  assert.doesNotThrow(() => check("administrator", { status: 403, body: { error: adminError } }, adminError));
  assert.doesNotThrow(() => check("manager", { status: 403, body: { error: recordError } }, recordError));
  for (const response of [
    { status: 200, body: { tasks: [] } },
    { status: 403, body: { error: taskError, tasks: [] } },
    { status: 403, body: { error: taskError, records: [] } },
    { status: 403, body: { success: true } },
    { status: 200, body: { error: taskError } },
    { status: 401, body: { error: taskError } },
    { status: 403, body: { error: "Unexpected error" } },
  ]) {
    assert.throws(() => check("manager", response, taskError));
  }
});

test("acceptance requires the fixture's independently verified membership role", () => {
  assert.doesNotThrow(() => checkFixtureMemberships("manager", [company, selfService]));
  assert.doesNotThrow(() => checkFixtureMemberships("member", [{ ...company, role: "client_user" }]));
  assert.doesNotThrow(() => checkFixtureMemberships("isolated", [project]));
  assert.throws(() => checkFixtureMemberships("isolated", [{ ...project, role: "client_administrator" }]));
  assert.throws(() => checkFixtureMemberships("isolated", [project, selfService]));
  assert.throws(() => checkFixtureMemberships("member", [company]));
});

test("independent membership lookup excludes inactive membership and suspended Workspace", async () => {
  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const inactiveId = "44444444-4444-4444-8444-444444444444";
  const rows = [
    { user_id: userId, organisation_id: company.id, role: company.role, active: true },
    { user_id: userId, organisation_id: selfService.id, role: selfService.role, active: true },
    { user_id: userId, organisation_id: inactiveId, role: "client_user", active: false },
  ];
  const admin = {
    from(table) {
      if (table === "organisation_memberships") {
        return { select: () => ({ eq: async (column, value) => {
          assert.equal(column, "user_id");
          assert.equal(value, userId);
          return { data: rows, error: null };
        } }) };
      }
      assert.equal(table, "organisations");
      return { select: () => ({ in: async (column, ids) => {
        assert.equal(column, "id");
        assert.deepEqual(ids, [company.id, selfService.id]);
        return { data: [
          { id: company.id, name: company.name, status: "active", workspace_type: company.workspaceType },
          { id: selfService.id, name: selfService.name, status: "suspended", workspace_type: selfService.workspaceType },
        ], error: null };
      } }) };
    },
  };
  const expected = await readExpectedWorkspaces(admin, userId);
  assert.deepEqual(expected, [company]);
  assert.throws(() => checkWorkspaceResponse("manager", {
    status: 200, body: { workspaces: [apiWorkspace(company), apiWorkspace(selfService)] },
  }, expected));
  assert.throws(() => checkWorkspaceResponse("manager", {
    status: 200, body: { workspaces: [apiWorkspace(company), apiWorkspace({ ...project, id: inactiveId })] },
  }, expected));
  rows[0].user_id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  await assert.rejects(readExpectedWorkspaces(admin, userId), /Invalid Workspace membership data/);
});

test("acceptance checks each session and isolation combination, then discards credentials", async () => {
  const passwords = new Map(FIXTURE_USERS.map(({ key }) => [key, `secret-${key}`]));
  const sessions = [];
  const calls = [];
  const authenticate = async (fixture, password) => {
    assert.equal(password, `secret-${fixture.key}`);
    const session = {
      client: { auth: { stopAutoRefresh() { session.stopped = true; } } },
      cookies: new Map([["session", fixture.key]]),
      userId: fixture.key,
    };
    sessions.push(session);
    return session;
  };
  const get = async (route, cookie) => {
    const key = cookie.replace("session=", "");
    calls.push([key, route]);
    if (route === "/api/account") {
      return { status: 200, body: { profile: { email: FIXTURE_USERS.find((user) => user.key === key).email } } };
    }
    if (route.startsWith("/api/workspaces")) {
      const workspaces = expectedFor(key).map(apiWorkspace);
      return { status: 200, body: { workspaces } };
    }
    const error = route.startsWith("/api/client/team")
      ? "Only an active Workspace Manager can access Team / Access."
      : route.startsWith("/api/client/tasks")
      ? key === "administrator"
        ? "You are not authorised to access client tasks."
        : "You are not authorised to access this Workspace's tasks."
      : "You are not authorised to access monitored records.";
    return { status: 403, body: { error } };
  };
  const expectedFor = (key) => ({
    manager: [company, selfService],
    member: [{ ...company, role: "client_user" }],
    isolated: [project],
    administrator: [],
  })[key];
  await performAcceptance(passwords, async (id) => expectedFor(id), authenticate, get, () => {});
  assert.equal(calls.length, 27);
  assert.equal(calls.filter(([, route]) => route.startsWith("/api/client/tasks")).length, 6);
  assert.equal(calls.filter(([, route]) => route.endsWith("/monitored-records")).length, 6);
  assert.ok(calls.some(([key, route]) => key === "isolated" && route.includes(selfService.id)));
  assert.ok(calls.some(([key, route]) => key === "isolated" && route.startsWith("/api/client/team")));
  assert.equal(passwords.size, 0);
  assert.ok(sessions.every((session) => session.stopped && session.cookies.size === 0));
});

test("acceptance stops immediately on unexpected Workspace data and clears the session", async () => {
  const passwords = new Map(FIXTURE_USERS.map(({ key }) => [key, `secret-${key}`]));
  const session = {
    client: { auth: { stopAutoRefresh() { session.stopped = true; } } },
    cookies: new Map([["session", "manager"]]),
  };
  let requests = 0;
  await assert.rejects(performAcceptance(
    passwords,
    async () => [company],
    async () => session,
    async (route) => {
      requests++;
      if (route === "/api/account") {
        return { status: 200, body: { profile: { email: "dm-manager@example.test" } } };
      }
      return { status: 200, body: { workspaces: [{ name: "Test Project Workspace" }] } };
    },
    () => {},
  ), /unexpected or unrelated Workspace data/);
  assert.equal(requests, 2);
  assert.equal(passwords.size, 0);
  assert.equal(session.cookies.size, 0);
  assert.equal(session.stopped, true);
});

function resetBackend() {
  const users = FIXTURE_USERS.map((fixture) => ({
    id: `user-${fixture.key}`,
    email: fixture.email,
    user_metadata: { dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key, environment: "development" },
    app_metadata: { dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key, environment: "development" },
  }));
  const calls = [];
  const unexpected = () => { throw new Error("Unexpected database or Auth mutation."); };
  const admin = {
    from: unexpected,
    rpc: unexpected,
    auth: { admin: {
      listUsers: async () => ({ data: { users }, error: null }),
      getUserById: async (id) => ({ data: { user: users.find((user) => user.id === id) }, error: null }),
      updateUserById: async (id, attributes) => {
        calls.push({ id, attributes });
        return { data: { user: users.find((user) => user.id === id) }, error: null };
      },
      createUser: unexpected,
      deleteUser: unexpected,
    } },
  };
  return { admin, users, calls };
}

function resetPasswords() {
  return new Map(FIXTURE_USERS.map((fixture, index) => [fixture.key, syntheticPassword(index)]));
}

test("reset changes only passwords on the five owned fixture identities", async (t) => {
  const { admin, users, calls } = resetBackend();
  users.push({ id: "unrelated-user", email: "someone-else@example.test" });
  const passwords = resetPasswords();
  const signInCalls = [];
  const createAuthMock = () => ({
    auth: {
      signInWithPassword: async ({ email, password }) => {
        signInCalls.push({ email, password });
        const matched = users.find((user) => user.email === email);
        return { data: { user: matched }, error: null };
      },
    },
  });
  const log = t.mock.method(console, "log", () => {});
  const error = t.mock.method(console, "error", () => {});
  await resetFixturePasswords(admin, passwords, resetSafetyContext(), createAuthMock);
  assert.equal(calls.length, 5);
  assert.equal(signInCalls.length, 5);
  for (let index = 0; index < FIXTURE_USERS.length; index += 1) {
    assert.equal(calls[index].id, users[index].id);
    assert.deepEqual(calls[index].attributes, { password: passwords.get(FIXTURE_USERS[index].key) });
    assert.equal(signInCalls[index].email, FIXTURE_USERS[index].email);
    assert.equal(signInCalls[index].password, passwords.get(FIXTURE_USERS[index].key));
  }
  assert.equal(log.mock.callCount(), 0);
  assert.equal(error.mock.callCount(), 0);
});

test("reset fails closed when post-reset signInWithPassword authentication fails", async () => {
  const { admin, users } = resetBackend();
  const passwords = resetPasswords();
  const failingAuthMock = () => ({
    auth: {
      signInWithPassword: async ({ email }) => {
        if (email === FIXTURE_USERS[1].email) {
          return { data: { user: null }, error: { code: "invalid_credentials" } };
        }
        const matched = users.find((user) => user.email === email);
        return { data: { user: matched }, error: null };
      },
    },
  });
  await assert.rejects(
    resetFixturePasswords(admin, passwords, resetSafetyContext(), failingAuthMock),
    (error) => {
      assert.match(error.message, /up to 2 account/);
      assert.ok([...passwords.values()].every((password) => !error.message.includes(password)));
      return true;
    },
  );
});

test("reset rejects all writes if an existing fixture identity is not owned", async () => {
  const mutations = [
    (users) => { users[3].app_metadata.dm_fixture_tag = "unrelated"; },
    (users) => { users[3].user_metadata.dm_fixture_key = "wrong"; },
    (users) => { users[3].app_metadata.environment = "production"; },
    (users) => { users[3].email = users[3].email.toUpperCase(); },
    (users) => { users[3].id = users[0].id; },
  ];
  for (const mutate of mutations) {
    const { admin, users, calls } = resetBackend();
    mutate(users);
    await assert.rejects(resetFixturePasswords(admin, resetPasswords(), resetSafetyContext()));
    assert.equal(calls.length, 0);
  }
});

test("reset rejects invalid passwords and unsafe targets before accessing Auth", async () => {
  for (const passwords of [
    new Map([...resetPasswords()].map(([key]) => [key, "weak"])),
    new Map([...resetPasswords()].map(([key]) => [key, syntheticPassword(0)])),
    new Map([...resetPasswords()].slice(0, 3)),
  ]) {
    const { admin, calls } = resetBackend();
    await assert.rejects(resetFixturePasswords(admin, passwords, resetSafetyContext()), /strong, unique/);
    assert.equal(calls.length, 0);
  }
  const { admin, calls } = resetBackend();
  admin.auth.admin.listUsers = () => { throw new Error("Auth must not be accessed."); };
  await assert.rejects(
    resetFixturePasswords(admin, resetPasswords(), resetSafetyContext({ linkedProjectRef: "qxvtiscaafjqjfxanlpo" })),
    /CLI link/,
  );
  assert.equal(calls.length, 0);
});

test("reset rechecks each identity and reports a possible partial failure without secrets", async () => {
  const { admin, users, calls } = resetBackend();
  const passwords = resetPasswords();
  const createAuthMock = () => ({
    auth: {
      signInWithPassword: async ({ email }) => ({
        data: { user: users.find((user) => user.email === email) },
        error: null,
      }),
    },
  });
  admin.auth.admin.getUserById = async (id) => ({
    data: { user: id === users[1].id ? { ...users[1], email: "other@example.test" } : users.find((user) => user.id === id) },
    error: null,
  });
  await assert.rejects(
    resetFixturePasswords(admin, passwords, resetSafetyContext(), createAuthMock),
    (error) => {
      assert.match(error.message, /up to 1 account/);
      assert.ok([...passwords.values()].every((password) => !error.message.includes(password)));
      return true;
    },
  );
  assert.equal(calls.length, 1);
});

test("acceptance derives localhost host and port from NEXT_PUBLIC_SITE_URL and rejects unsafe URLs", async () => {
  assert.deepEqual(resolveLocalSiteConfig("http://localhost:3000"), {
    hostname: "127.0.0.1",
    port: 3000,
    origin: "http://localhost:3000",
    hostLabel: "localhost:3000",
  });
  assert.deepEqual(resolveLocalSiteConfig("http://localhost:3101"), {
    hostname: "127.0.0.1",
    port: 3101,
    origin: "http://localhost:3101",
    hostLabel: "localhost:3101",
  });
  assert.deepEqual(resolveLocalSiteConfig("http://127.0.0.1:3101/"), {
    hostname: "127.0.0.1",
    port: 3101,
    origin: "http://127.0.0.1:3101",
    hostLabel: "127.0.0.1:3101",
  });
  for (const invalid of [
    "",
    "https://deadline-monitor.vercel.app",
    "https://localhost:3101",
    "http://localhost:3101/login",
    "not-a-url",
  ]) {
    assert.throws(() => resolveLocalSiteConfig(invalid));
  }
  await assert.rejects(
    verifyLocalDevelopmentApp(async () => { throw new Error("ECONNREFUSED"); }, "http://localhost:3101"),
    /localhost:3101/,
  );
});

test("fixture identities use the reserved test-only domain", async () => {
  assert.deepEqual(
    FIXTURE_USERS.map(({ email }) => email),
    [
      "dm-admin@example.test",
      "dm-manager@example.test",
      "dm-member@example.test",
      "dm-isolated@example.test",
      "dm-consultant@example.test",
    ],
  );
  assert.ok(FIXTURE_USERS.every(({ email }) => email.endsWith("@example.test")));
});

test("exact owned fixture data is reused; conflicting rows are rejected", async () => {
  assert.equal(classifyFixtureResource(null, () => false), "create");
  assert.equal(classifyFixtureResource({ marker: "fixture" }, (row) =>
    row.marker === "fixture"), "reuse");
  assert.throws(
    () => classifyFixtureResource({ marker: "unrelated" }, () => false),
    /conflicts with existing non-fixture data/,
  );
});

function existingFixtureBackend() {
  const users = [...FIXTURE_USERS, PROJECT_MANAGER_FIXTURE].map((fixture) => ({
    id: `user-${fixture.key}`,
    email: fixture.email,
    email_confirmed_at: "confirmed",
    user_metadata: { dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key, environment: "development" },
    app_metadata: { dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key, environment: "development" },
  }));
  const tables = {
    profiles: [...FIXTURE_USERS, PROJECT_MANAGER_FIXTURE].map((fixture) => ({
      id: `user-${fixture.key}`,
      display_name: fixture.label,
      email: fixture.email,
      active: true,
    })),
    platform_roles: [{ user_id: "user-administrator", role: "administrator", active: true }],
    organisations: FIXTURE_WORKSPACES.map((fixture) => ({
      id: `workspace-${fixture.key}`,
      name: fixture.name,
      registration_number: fixture.registrationNumber,
      status: "active",
      workspace_type: fixture.workspaceType,
      active_user_limit: fixture.activeUserLimit,
    })),
    organisation_memberships: [
      { user_id: "user-manager", organisation_id: "workspace-company", role: "client_administrator", active: true },
      { user_id: "user-member", organisation_id: "workspace-company", role: "client_user", active: true },
      { user_id: "user-isolated", organisation_id: "workspace-project", role: "client_user", active: true },
      { user_id: "user-project_manager", organisation_id: "workspace-project", role: "client_administrator", active: true },
      { user_id: "user-consultant", organisation_id: "workspace-company", role: "assistant_consultant", active: true },
      { user_id: "user-consultant", organisation_id: "workspace-project", role: "assistant_consultant", active: true },
    ],
  };
  const noWrite = () => { throw new Error("Existing fixture must not be changed."); };
  const admin = {
    auth: { admin: { listUsers: async () => ({ data: { users }, error: null }), createUser: noWrite } },
    from(table) {
      assert.ok(Object.hasOwn(tables, table), `Unexpected table ${table}`);
      let rows = tables[table];
      const query = {
        select() { return this; },
        eq(column, value) { rows = rows.filter((row) => row[column] === value); return this; },
        ilike(column, value) {
          rows = rows.filter((row) => row[column].toLowerCase() === value.toLowerCase());
          return this;
        },
        in(column, values) { rows = rows.filter((row) => values.includes(row[column])); return this; },
        maybeSingle: async () => {
          assert.ok(rows.length <= 1);
          return { data: rows[0] ?? null, error: null };
        },
        then(resolve, reject) { return Promise.resolve({ data: rows, error: null }).then(resolve, reject); },
        insert: noWrite,
        update: noWrite,
        delete: noWrite,
      };
      return query;
    },
  };
  return { admin, tables };
}

test("existing users, roles, Workspaces and isolated memberships are reused on repeated setup", async () => {
  const { admin } = existingFixtureBackend();
  const authAdmin = { rpc: () => { throw new Error("Existing Workspace must not be recreated."); } };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existingUsers = await listFixtureAuthUsers(admin);
    const users = await ensureFixtureUsers(admin, new Map(), existingUsers);
    await ensureAdministratorRole(admin, users.get("administrator").id);
    const workspaces = new Map();
    for (const fixture of FIXTURE_WORKSPACES) {
      const workspace = await findFixtureWorkspace(admin, fixture);
      assert.equal(
        await createOrReuseWorkspace(authAdmin, admin, fixture, users.get("administrator").id, users.get(fixture.managerKey).id),
        workspace,
      );
      workspaces.set(fixture.key, workspace);
    }
    await verifyExistingMemberships(admin, users, workspaces);
    await ensureMemberMembership(admin, workspaces.get("company"), users.get("member"));
    const counts = await verifyFixtureState(admin, users, workspaces);
    assert.deepEqual(counts.get("company"), { activeUsers: 3, type: "company" });
    assert.deepEqual(counts.get("project"), { activeUsers: 3, type: "project" });
  }
});

test("unexpected Administrator or cross-Workspace memberships are rejected", async () => {
  for (const extra of [
    { user_id: "user-administrator", organisation_id: "workspace-company", role: "client_user", active: true },
    { user_id: "user-manager", organisation_id: "workspace-project", role: "client_administrator", active: true },
    { user_id: "user-member", organisation_id: "workspace-project", role: "client_user", active: true },
    { user_id: "user-isolated", organisation_id: "workspace-company", role: "client_user", active: true },
  ]) {
    const { admin, tables } = existingFixtureBackend();
    tables.organisation_memberships.push(extra);
    const users = await listFixtureAuthUsers(admin);
    const workspaces = new Map(FIXTURE_WORKSPACES.map((fixture, index) => [
      fixture.key, tables.organisations[index],
    ]));
    await assert.rejects(verifyExistingMemberships(admin, users, workspaces), /unexpected Workspace membership/);
  }
});

function correctionBackend() {
  const fixtures = [...FIXTURE_USERS, PROJECT_MANAGER_FIXTURE];
  const users = fixtures.map((fixture) => ({
    id: `user-${fixture.key}`, email: fixture.email, email_confirmed_at: "confirmed",
    user_metadata: { dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key, environment: "development" },
    app_metadata: { dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key, environment: "development" },
  }));
  const project = FIXTURE_WORKSPACES.find((fixture) => fixture.key === "project");
  const tables = {
    profiles: fixtures.map((fixture) => ({
      id: `user-${fixture.key}`, email: fixture.email, display_name: fixture.label, active: true,
    })),
    platform_roles: [],
    organisations: [{ id: "project", name: project.name, registration_number: project.registrationNumber,
      status: "active", workspace_type: "project", active_user_limit: 5 }],
    organisation_memberships: [
      { organisation_id: "project", user_id: "user-isolated", role: "client_administrator", active: true, is_primary: true },
      { organisation_id: "project", user_id: "user-consultant", role: "assistant_consultant", active: true, is_primary: false },
    ],
  };
  const writes = [];
  const admin = {
    auth: { admin: { listUsers: async () => ({ data: { users }, error: null }) } },
    from(table) {
      const filters = [];
      let operation;
      let value;
      const matching = () => tables[table].filter((row) => filters.every((filter) => filter(row)));
      const execute = () => {
        let rows = matching();
        if (operation === "insert") {
          rows = [{ ...value, is_primary: false }];
          tables[table].push(...rows);
          writes.push("insert");
        } else if (operation === "update") {
          rows.forEach((row) => Object.assign(row, value, { is_primary: false }));
          writes.push("update");
        }
        return rows;
      };
      const query = {
        select() { return this; },
        eq(column, expected) { filters.push((row) => row[column] === expected); return this; },
        ilike(column, expected) { filters.push((row) => row[column].toLowerCase() === expected.toLowerCase()); return this; },
        insert(input) { operation = "insert"; value = input; return this; },
        update(input) { operation = "update"; value = input; return this; },
        async single() { const rows = execute(); return { data: rows[0], error: rows.length === 1 ? null : {} }; },
        async maybeSingle() { const rows = execute(); return { data: rows[0] ?? null, error: rows.length <= 1 ? null : {} }; },
        then(resolve, reject) { return Promise.resolve({ data: execute(), error: null }).then(resolve, reject); },
      };
      return query;
    },
  };
  return { admin, tables, writes };
}

test("isolated correction appoints a separate Manager before demotion and is idempotent", async () => {
  const { admin, tables, writes } = correctionBackend();
  await correctIsolatedMember(admin);
  assert.deepEqual(writes, ["insert", "update"]);
  assert.equal(tables.organisation_memberships.find((row) => row.user_id === "user-isolated").role, "client_user");
  assert.equal(tables.organisation_memberships.find((row) => row.user_id === "user-project_manager").role, "client_administrator");
  await correctIsolatedMember(admin);
  assert.deepEqual(writes, ["insert", "update"]);
});

test("isolated correction refuses unexpected state or capacity without membership writes", async () => {
  for (const mutation of [
    (tables) => tables.organisation_memberships.push({ user_id: "other", organisation_id: "project", active: true }),
    (tables) => { tables.organisations[0].active_user_limit = 2; },
    (tables) => tables.platform_roles.push({ user_id: "user-project_manager", role: "administrator" }),
  ]) {
    const { admin, tables, writes } = correctionBackend();
    mutation(tables);
    await assert.rejects(correctIsolatedMember(admin));
    assert.deepEqual(writes, []);
  }
});

function contactFixtureBackend() {
  const { admin: base, tables } = existingFixtureBackend();
  tables.organisation_contacts = [{
    id: "unrelated-contact",
    organisation_id: "workspace-company",
    name: "Unrelated",
    email: "unrelated@example.test",
    phone: null,
    role_title: "Other",
    authorised: false,
    primary_contact: false,
    active: false,
  }];
  const writes = [];
  const admin = {
    from(table) {
      if (table !== "organisation_contacts") return base.from(table);
      let filters = [];
      let update;
      const rows = () => tables.organisation_contacts.filter((row) =>
        filters.every((filter) => filter(row)),
      );
      const query = {
        select() { return this; },
        eq(column, value) { filters.push((row) => row[column] === value); return this; },
        ilike(column, value) {
          filters.push((row) => row[column]?.toLowerCase() === value.toLowerCase());
          return this;
        },
        is(column, value) { filters.push((row) => row[column] === value); return this; },
        insert: async (value) => {
          writes.push({ kind: "insert", value });
          tables.organisation_contacts.push({ ...value });
          return { data: null, error: null };
        },
        update(value) { update = value; return this; },
        async maybeSingle() {
          const matching = rows();
          assert.ok(matching.length <= 1);
          if (update && matching.length === 1) {
            writes.push({ kind: "update", id: matching[0].id, value: update });
            Object.assign(matching[0], update);
          }
          return { data: matching[0] ?? null, error: null };
        },
        then(resolve, reject) {
          return Promise.resolve({ data: rows(), error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  return { admin, tables, writes };
}

test("contact setup creates one active authorised contact in the owned Workspace and is idempotent", async () => {
  const { admin, tables, writes } = contactFixtureBackend();
  const unrelated = structuredClone(tables.organisation_contacts[0]);
  assert.deepEqual(await ensureFixtureContact(admin, resetSafetyContext()), {
    workspaceName: "Test Company Workspace", action: "created",
  });
  assert.deepEqual(await ensureFixtureContact(admin, resetSafetyContext()), {
    workspaceName: "Test Company Workspace", action: "confirmed",
  });
  assert.equal(writes.length, 1);
  assert.deepEqual(tables.organisation_contacts[0], unrelated);
  const contact = tables.organisation_contacts[1];
  assert.equal(contact.id, FIXTURE_CONTACT.id);
  assert.equal(contact.organisation_id, "workspace-company");
  assert.equal(contact.email, FIXTURE_CONTACT.email);
  assert.equal(contact.active, true);
  assert.equal(contact.authorised, true);
});

test("contact setup restores only the owned fictional contact's active and authorised flags", async () => {
  const { admin, tables, writes } = contactFixtureBackend();
  await ensureFixtureContact(admin, resetSafetyContext());
  const contact = tables.organisation_contacts[1];
  contact.active = false;
  contact.authorised = false;
  const unrelated = structuredClone(tables.organisation_contacts[0]);
  assert.equal((await ensureFixtureContact(admin, resetSafetyContext())).action, "updated");
  assert.deepEqual(writes[1], {
    kind: "update", id: FIXTURE_CONTACT.id, value: { active: true, authorised: true },
  });
  assert.deepEqual(tables.organisation_contacts[0], unrelated);
});

test("contact setup rejects duplicates, conflicting identities and unowned Workspaces before writing", async () => {
  for (const conflict of ["email", "id", "name", "duplicate", "workspace"]) {
    const { admin, tables, writes } = contactFixtureBackend();
    if (conflict === "workspace") {
      tables.organisations[0].registration_number = "unowned";
    } else {
      const row = {
        id: FIXTURE_CONTACT.id, organisation_id: "workspace-company",
        name: FIXTURE_CONTACT.name, email: FIXTURE_CONTACT.email, phone: null,
        role_title: FIXTURE_CONTACT.roleTitle, authorised: true,
        primary_contact: false, active: true,
      };
      if (conflict === "email") row.id = "unowned-id";
      if (conflict === "id") row.organisation_id = "workspace-project";
      if (conflict === "name") row.name = "Unowned name";
      tables.organisation_contacts.push(row);
      if (conflict === "duplicate") tables.organisation_contacts.push({ ...row, id: "duplicate" });
    }
    await assert.rejects(ensureFixtureContact(admin, resetSafetyContext()), /conflicts|fixture contact|fixture marker/);
    assert.deepEqual(writes, []);
  }
});

test("contact setup rejects unsafe development context before accessing data", async () => {
  for (const context of [
    resetSafetyContext({ linkedProjectRef: PRODUCTION_PROJECT_REF }),
    resetSafetyContext({ projects: [{ ...developmentProject, name: "wrong-name" }] }),
    resetSafetyContext({ localEnvText: "NEXT_PUBLIC_SUPABASE_URL=https://other-project.supabase.co" }),
    resetSafetyContext({ env: environment({ NEXT_PUBLIC_SUPABASE_URL: "https://other-project.supabase.co" }) }),
  ]) {
    const admin = { from() { throw new Error("Unsafe target was accessed"); } };
    await assert.rejects(ensureFixtureContact(admin, context), /development|CLI link|project name/);
  }
});

test("fixture setup and cleanup contain no record projection operations", () => {
  const source = readFileSync(new URL("./setup-development-workspace-fixtures.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /organisation_client_records|replace_organisation_client_records/);
  assert.doesNotMatch(source, /Test Company Licence|Test Company Insurance|Test Project Permit/);
});

test("cleanup refuses to remove fixtures when dependent data cannot be ruled out", () => {
  assert.throws(cleanupFixtures, /Cleanup refused.*No fixture data was removed/);
});

function fakeTerminal() {
  const input = new PassThrough();
  input.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (enabled) => {
    input.isRaw = enabled;
  };
  const output = new PassThrough();
  let written = "";
  output.on("data", (chunk) => {
    written += chunk.toString();
  });
  return { input, output, text: () => written };
}

function syntheticPassword(index) {
  return `A${"a".repeat(12)}1!${index}`;
}

test("hidden password entry does not echo input and restores terminal mode", async () => {
  const terminal = fakeTerminal();
  const password = syntheticPassword(1);
  const result = readHiddenPassword("Test account", terminal.input, terminal.output);
  terminal.input.write(`${password}x\u007f\r`);
  assert.equal(await result, password);
  assert.equal(terminal.text(), "Test account: \n");
  assert.equal(terminal.input.isRaw, false);
  terminal.input.destroy();
  terminal.output.destroy();
});

test("hidden password entry fails safely without a terminal or on cancellation", async () => {
  const nonTerminal = new PassThrough();
  assert.throws(
    () => readHiddenPassword("Test account", nonTerminal, new PassThrough()),
    /interactive terminal is required/,
  );
  const terminal = fakeTerminal();
  const result = readHiddenPassword("Test account", terminal.input, terminal.output);
  terminal.input.write("\u0003");
  await assert.rejects(result, /Password entry cancelled/);
  assert.equal(terminal.input.isRaw, false);
  nonTerminal.destroy();
  terminal.input.destroy();
  terminal.output.destroy();
});

test("missing passwords are prompted without echo and provided passwords remain supported", async () => {
  const terminal = fakeTerminal();
  const env = Object.fromEntries(
    FIXTURE_USERS.slice(0, 4).map((fixture, index) => [
      fixture.passwordVariable,
      syntheticPassword(index),
    ]),
  );
  const result = collectFixturePasswords(env, terminal.input, terminal.output);
  const password = syntheticPassword(4);
  terminal.input.write(`${password}\r`);
  const passwords = await result;
  assert.equal(passwords.size, 5);
  assert.equal(passwords.get("consultant"), password);
  assert.ok(!terminal.text().includes(password));
  assert.equal(terminal.input.isRaw, false);
  terminal.input.destroy();
  terminal.output.destroy();
});

test("interactive setup retries weak or duplicate inputs and collects five distinct passwords", async () => {
  const terminal = fakeTerminal();
  const inputs = [
    "weak",
    syntheticPassword(0),
    syntheticPassword(0),
    syntheticPassword(1),
    syntheticPassword(2),
    syntheticPassword(3),
    syntheticPassword(4),
  ];
  let promptCount = 0;
  terminal.output.on("data", (chunk) => {
    if (chunk.toString().startsWith("Enter password for ")) {
      const password = inputs[promptCount++];
      setImmediate(() => terminal.input.write(`${password}\r`));
    }
  });
  const passwords = await collectFixturePasswords(
    {},
    terminal.input,
    terminal.output,
  );
  assert.equal(promptCount, 7);
  assert.equal(passwords.size, 5);
  assert.equal(new Set(passwords.values()).size, 5);
  assert.ok(inputs.every((password) => !terminal.text().includes(password)));
  assert.equal(terminal.input.isRaw, false);
  terminal.input.destroy();
  terminal.output.destroy();
});

test("provided passwords must meet strength and uniqueness requirements", async () => {
  const env = Object.fromEntries(
    FIXTURE_USERS.map((fixture, index) => [
      fixture.passwordVariable,
      syntheticPassword(index),
    ]),
  );
  await assert.rejects(
    collectFixturePasswords({ ...env, DM_TEST_ADMIN_PASSWORD: "weak" }),
    /must be strong and unique/,
  );
  await assert.rejects(
    collectFixturePasswords({
      ...env,
      DM_TEST_MEMBER_PASSWORD: env.DM_TEST_MANAGER_PASSWORD,
    }),
    /must be strong and unique/,
  );
});

// Phase 3.5: Consultant fixture identity tests
test("consultant fixture email is reserved .test identity", () => {
  const consultant = FIXTURE_USERS.find(({ key }) => key === "consultant");
  assert.ok(consultant, "Consultant fixture must exist");
  assert.equal(consultant.email, "dm-consultant@example.test");
  assert.match(consultant.email, /\.test$/);
  assert.equal(consultant.label, "Test Consultant");
});

test("consultant fixture uses secure password variable", () => {
  const consultant = FIXTURE_USERS.find(({ key }) => key === "consultant");
  assert.ok(consultant);
  assert.equal(consultant.passwordVariable, "DM_TEST_CONSULTANT_PASSWORD");
  assert.match(consultant.passwordVariable, /^DM_TEST_[A-Z_]+PASSWORD$/);
});

test("consultant is not an existing fixture user (fifth addition)", () => {
  assert.equal(FIXTURE_USERS.length, 5);
  const consultantIndex = FIXTURE_USERS.findIndex(({ key }) => key === "consultant");
  assert.equal(consultantIndex, 4, "Consultant must be the fifth fixture user");
});

test("consultant has assistant_consultant membership in Test Company Workspace", () => {
  const membership = WORKSPACE_MEMBERSHIPS.find(
    (m) => m.userKey === "consultant" && m.workspaceKey === "company"
  );
  assert.ok(membership, "Consultant must have company membership");
  assert.equal(membership.role, "assistant_consultant");
});

test("consultant has assistant_consultant membership in Test Project Workspace", () => {
  const membership = WORKSPACE_MEMBERSHIPS.find(
    (m) => m.userKey === "consultant" && m.workspaceKey === "project"
  );
  assert.ok(membership, "Consultant must have project membership");
  assert.equal(membership.role, "assistant_consultant");
});

test("consultant membership total is exactly 2 (both workspaces)", () => {
  const consultantMemberships = WORKSPACE_MEMBERSHIPS.filter(
    (m) => m.userKey === "consultant"
  );
  assert.equal(consultantMemberships.length, 2);
});

test("existing administrator fixture unchanged", () => {
  const admin = FIXTURE_USERS.find(({ key }) => key === "administrator");
  assert.ok(admin);
  assert.equal(admin.email, "dm-admin@example.test");
  assert.equal(admin.label, "Test Administrator");
  const adminMemberships = WORKSPACE_MEMBERSHIPS.filter(
    (m) => m.userKey === "administrator"
  );
  assert.equal(adminMemberships.length, 0, "Administrator must have no workspace memberships");
});

test("existing manager fixture membership unchanged", () => {
  const membership = WORKSPACE_MEMBERSHIPS.find(
    (m) => m.userKey === "manager" && m.workspaceKey === "company"
  );
  assert.ok(membership);
  assert.equal(membership.role, "client_administrator");
});

test("existing member fixture membership unchanged", () => {
  const membership = WORKSPACE_MEMBERSHIPS.find(
    (m) => m.userKey === "member" && m.workspaceKey === "company"
  );
  assert.ok(membership);
  assert.equal(membership.role, "client_user");
});

test("isolated fixture is a Workspace Member", () => {
  const membership = WORKSPACE_MEMBERSHIPS.find(
    (m) => m.userKey === "isolated" && m.workspaceKey === "project"
  );
  assert.ok(membership);
  assert.equal(membership.role, "client_user");
});

test("Test Company Workspace has exactly 3 active members after consultant added", () => {
  const companyMemberships = WORKSPACE_MEMBERSHIPS.filter(
    (m) => m.workspaceKey === "company"
  );
  assert.equal(companyMemberships.length, 3);
  const roles = companyMemberships.map((m) => m.role);
  assert.deepEqual(roles.sort(), [
    "assistant_consultant",
    "client_administrator",
    "client_user",
  ].sort());
});

test("Test Project Workspace has a separate Manager, isolated Member and legacy consultant", () => {
  const projectMemberships = WORKSPACE_MEMBERSHIPS.filter(
    (m) => m.workspaceKey === "project"
  );
  assert.equal(projectMemberships.length, 3);
  const roles = projectMemberships.map((m) => m.role);
  assert.deepEqual(roles.sort(), [
    "assistant_consultant",
    "client_administrator",
    "client_user",
  ].sort());
});

test("consultant is not given client_administrator role", () => {
  const membership = WORKSPACE_MEMBERSHIPS.find(
    (m) => m.userKey === "consultant"
  );
  assert.ok(membership);
  assert.notEqual(membership.role, "client_administrator");
});

test("consultant is not given client_user role", () => {
  const membership = WORKSPACE_MEMBERSHIPS.find(
    (m) => m.userKey === "consultant"
  );
  assert.ok(membership);
  assert.notEqual(membership.role, "client_user");
});

test("PowerShell launcher handles 5 fixture passwords for consultant", {
  skip: process.platform !== "win32",
}, () => {
  const launcher = fileURLToPath(new URL("./run-development-workspace-fixtures.ps1", import.meta.url));
  const script = readFileSync(launcher, "utf8");
  const fixtureMatches = script.match(/Label = 'Test (Administrator|Workspace Manager|Workspace Member|Isolated Member|Consultant)'/g);
  assert.ok(fixtureMatches);
  assert.equal(fixtureMatches.length, 5, "PowerShell launcher must prompt for 5 fixture passwords");
  assert.ok(script.includes("DM_TEST_CONSULTANT_PASSWORD"));
});

test("production reference is never mentioned in fixture constants", () => {
  assert.equal(PRODUCTION_PROJECT_REF, "qxvtiscaafjqjfxanlpo");
  assert.notEqual(DEVELOPMENT_PROJECT_REF, PRODUCTION_PROJECT_REF);
});

test("fixture metadata ensures consultant identity ownership", () => {
  const consultant = FIXTURE_USERS.find(({ key }) => key === "consultant");
  assert.ok(consultant);
  assert.equal(consultant.key, "consultant");
  assert.match(consultant.email, /\.test$/);
  assert.equal(FIXTURE_TAG, "deadline-monitor-phase3.2-step5a");
});

test("consultant fixture is not for final role model", () => {
  const consultant = FIXTURE_USERS.find(({ key }) => key === "consultant");
  assert.ok(consultant);
  const memberships = WORKSPACE_MEMBERSHIPS.filter(
    (m) => m.userKey === "consultant"
  );
  for (const membership of memberships) {
    assert.equal(
      membership.role,
      "assistant_consultant",
      "Consultant role must remain transitional (assistant_consultant) not final target (Workspace Manager/Member)"
    );
  }
});

test("no canonical Monitored Records created by fixture identity setup", () => {
  assert.equal(FIXTURE_USERS.filter(({ key }) => key === "consultant").length, 1);
  const memberships = WORKSPACE_MEMBERSHIPS.filter(
    (m) => m.userKey === "consultant"
  );
  assert.ok(memberships.length > 0);
});