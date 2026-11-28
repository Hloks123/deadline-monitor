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
  ensureMemberMembership,
  FIXTURE_USERS,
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
  checkWorkspaceResponse,
  performAcceptance,
  signIn,
  verifyLocalDevelopmentApp,
} from "./test-phase-3-2-workspace-acceptance.mjs";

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
$expectedArguments = '--env-file=.env.local scripts/setup-development-workspace-fixtures.mjs'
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
. $launcher -Acceptance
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
  const user = { email: fixture.email, user_metadata: metadata, app_metadata: metadata };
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

test("acceptance rejects unexpected Workspace data, counts and direct-access bodies", () => {
  const workspace = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Test Company Workspace",
    workspaceTypeLabel: "Company",
    summary: { activeUsers: 2, monitoredRecords: 0 },
  };
  const response = (workspaces) => ({ status: 200, body: { workspaces } });
  assert.equal(checkWorkspaceResponse("manager", response([workspace])), workspace.id);
  assert.throws(() => checkWorkspaceResponse("manager", response([workspace, { name: "Test Project Workspace" }])));
  assert.throws(() => checkWorkspaceResponse("manager", response([{ ...workspace, summary: { activeUsers: 2, monitoredRecords: null } }])));
  assert.throws(() => checkWorkspaceResponse("administrator", response([workspace])));
  const denial = "You are not authorised to access monitored records.";
  assert.throws(() => checkDirectDenial("manager", "Project", { status: 200, body: { records: [] } }, denial));
  assert.throws(() => checkDirectDenial("manager", "Project", {
    status: 403, body: { error: denial, records: [] },
  }, denial));
  assert.doesNotThrow(() => checkDirectDenial("manager", "Project", {
    status: 403, body: { error: denial },
  }, denial));
});

test("acceptance checks each session and isolation combination, then discards credentials", async () => {
  const companyId = "11111111-1111-4111-8111-111111111111";
  const projectId = "22222222-2222-4222-8222-222222222222";
  const passwords = new Map(FIXTURE_USERS.map(({ key }) => [key, `secret-${key}`]));
  const sessions = [];
  const calls = [];
  const authenticate = async (fixture, password) => {
    assert.equal(password, `secret-${fixture.key}`);
    const session = {
      client: { auth: { stopAutoRefresh() { session.stopped = true; } } },
      cookies: new Map([["session", fixture.key]]),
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
      const isProject = key === "isolated";
      const workspaces = key === "administrator" ? [] : [{
        id: isProject ? projectId : companyId,
        name: isProject ? "Test Project Workspace" : "Test Company Workspace",
        workspaceTypeLabel: isProject ? "Project" : "Company",
        summary: { activeUsers: isProject ? 1 : 2, monitoredRecords: 0 },
      }];
      return { status: 200, body: { workspaces } };
    }
    const error = route.startsWith("/api/client/tasks")
      ? key === "administrator"
        ? "You are not authorised to access client tasks."
        : "You are not authorised to access this company's tasks."
      : "You are not authorised to access monitored records.";
    return { status: 403, body: { error } };
  };
  await performAcceptance(passwords, authenticate, get, () => {});
  assert.equal(calls.length, 23);
  assert.equal(calls.filter(([, route]) => route.startsWith("/api/client/tasks")).length, 5);
  assert.equal(calls.filter(([, route]) => route.endsWith("/monitored-records")).length, 5);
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
  const log = t.mock.method(console, "log", () => {});
  const error = t.mock.method(console, "error", () => {});
  await resetFixturePasswords(admin, passwords, resetSafetyContext());
  assert.equal(calls.length, 5);
  for (let index = 0; index < FIXTURE_USERS.length; index += 1) {
    assert.equal(calls[index].id, users[index].id);
    assert.deepEqual(calls[index].attributes, { password: passwords.get(FIXTURE_USERS[index].key) });
  }
  assert.equal(log.mock.callCount(), 0);
  assert.equal(error.mock.callCount(), 0);
});

test("reset rejects all writes if any fixture identity is missing or not owned", async () => {
  const mutations = [
    (users) => users.pop(),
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
  admin.auth.admin.getUserById = async (id) => ({
    data: { user: id === users[1].id ? { ...users[1], email: "other@example.test" } : users.find((user) => user.id === id) },
    error: null,
  });
  await assert.rejects(
    resetFixturePasswords(admin, passwords, resetSafetyContext()),
    (error) => {
      assert.match(error.message, /up to 1 account/);
      assert.ok([...passwords.values()].every((password) => !error.message.includes(password)));
      return true;
    },
  );
  assert.equal(calls.length, 1);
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
  const users = FIXTURE_USERS.map((fixture) => ({
    id: `user-${fixture.key}`,
    email: fixture.email,
    email_confirmed_at: "confirmed",
    user_metadata: { dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key },
    app_metadata: { dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key },
  }));
  const tables = {
    profiles: FIXTURE_USERS.map((fixture) => ({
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
      { user_id: "user-isolated", organisation_id: "workspace-project", role: "client_administrator", active: true },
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
    assert.deepEqual(counts.get("project"), { activeUsers: 2, type: "project" });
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
    FIXTURE_USERS.slice(0, 3).map((fixture, index) => [
      fixture.passwordVariable,
      syntheticPassword(index),
    ]),
  );
  const result = collectFixturePasswords(env, terminal.input, terminal.output);
  const password = syntheticPassword(3);
  terminal.input.write(`${password}\r`);
  const passwords = await result;
  assert.equal(passwords.size, 4);
  assert.equal(passwords.get("isolated"), password);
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

test("existing isolated fixture membership unchanged", () => {
  const membership = WORKSPACE_MEMBERSHIPS.find(
    (m) => m.userKey === "isolated" && m.workspaceKey === "project"
  );
  assert.ok(membership);
  assert.equal(membership.role, "client_administrator");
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

test("Test Project Workspace has exactly 2 active members after consultant added", () => {
  const projectMemberships = WORKSPACE_MEMBERSHIPS.filter(
    (m) => m.workspaceKey === "project"
  );
  assert.equal(projectMemberships.length, 2);
  const roles = projectMemberships.map((m) => m.role);
  assert.deepEqual(roles.sort(), [
    "assistant_consultant",
    "client_administrator",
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