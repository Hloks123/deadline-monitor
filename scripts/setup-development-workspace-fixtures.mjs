import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { emitKeypressEvents } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

export const DEVELOPMENT_PROJECT_REF = "hcphsbandxcldjpyxxod";
export const PRODUCTION_PROJECT_REF = "qxvtiscaafjqjfxanlpo";
export const DEVELOPMENT_PROJECT_NAME = "deadline-monitor-dev-isolated";
export const FIXTURE_TAG = "deadline-monitor-phase3.2-step5a";

export const FIXTURE_USERS = [
  {
    key: "administrator",
    label: "Test Administrator",
    email: "dm-admin@example.test",
    passwordVariable: "DM_TEST_ADMIN_PASSWORD",
  },
  {
    key: "manager",
    label: "Test Workspace Manager",
    email: "dm-manager@example.test",
    passwordVariable: "DM_TEST_MANAGER_PASSWORD",
  },
  {
    key: "member",
    label: "Test Workspace Member",
    email: "dm-member@example.test",
    passwordVariable: "DM_TEST_MEMBER_PASSWORD",
  },
  {
    key: "isolated",
    label: "Test Isolated Member",
    email: "dm-isolated@example.test",
    passwordVariable: "DM_TEST_ISOLATED_PASSWORD",
  },
  {
    key: "consultant",
    label: "Test Consultant",
    email: "dm-consultant@example.test",
    passwordVariable: "DM_TEST_CONSULTANT_PASSWORD",
  },
];

export const PROJECT_MANAGER_FIXTURE = {
  key: "project_manager",
  label: "Test Project Manager",
  email: "dm-project-manager@example.test",
};
const ALL_FIXTURE_USERS = [...FIXTURE_USERS, PROJECT_MANAGER_FIXTURE];

export const FIXTURE_WORKSPACES = [
  {
    key: "company",
    name: "Test Company Workspace",
    registrationNumber: "DM-DEV-FIXTURE-PHASE3-2-STEP5A-A",
    workspaceType: "company",
    activeUserLimit: 5,
    managerKey: "manager",
  },
  {
    key: "project",
    name: "Test Project Workspace",
    registrationNumber: "DM-DEV-FIXTURE-PHASE3-2-STEP5A-B",
    workspaceType: "project",
    activeUserLimit: 5,
    managerKey: "project_manager",
  },
];

export const FIXTURE_CONTACT = {
  id: "c54a228a-6c8d-4c36-ab30-7d293b2cd58c",
  workspaceKey: "company",
  name: "Test Authorised Contact",
  email: "test-contact-company@example.test",
  roleTitle: "Test Contact",
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WORKSPACE_MEMBERSHIPS = [
  { workspaceKey: "company", userKey: "manager", role: "client_administrator" },
  { workspaceKey: "company", userKey: "member", role: "client_user" },
  { workspaceKey: "project", userKey: "isolated", role: "client_user" },
  { workspaceKey: "project", userKey: "project_manager", role: "client_administrator" },
  { workspaceKey: "company", userKey: "consultant", role: "assistant_consultant" },
  { workspaceKey: "project", userKey: "consultant", role: "assistant_consultant" },
];

class FixtureError extends Error {}

function fail(message) {
  throw new FixtureError(message);
}

function fixtureIdentityMatches(user, fixture) {
  return (
    user?.email?.toLowerCase() === fixture.email &&
    user.user_metadata?.dm_fixture_tag === FIXTURE_TAG &&
    user.user_metadata?.dm_fixture_key === fixture.key &&
    user.app_metadata?.dm_fixture_tag === FIXTURE_TAG &&
    user.app_metadata?.dm_fixture_key === fixture.key
  );
}

function hasExpectedProject(projects) {
  const refMatches = projects.filter((project) => project.ref === DEVELOPMENT_PROJECT_REF);
  const nameMatches = projects.filter(
    (project) => project.name === DEVELOPMENT_PROJECT_NAME,
  );
  return (
    refMatches.length === 1 &&
    nameMatches.length === 1 &&
    refMatches[0] === nameMatches[0]
  );
}

export function assertDevelopmentSafety({
  env,
  linkedProjectRef,
  projects,
  localEnvText = "",
}) {
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const publishableKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const rawUrl = env.NEXT_PUBLIC_SUPABASE_URL;

  if (!rawUrl) fail("NEXT_PUBLIC_SUPABASE_URL is required.");
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    fail("The configured Supabase URL is invalid.");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== `${DEVELOPMENT_PROJECT_REF}.supabase.co` ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    fail("The active Supabase URL is not the verified development project.");
  }

  if (linkedProjectRef !== DEVELOPMENT_PROJECT_REF) {
    fail("The Supabase CLI link is not the verified development project.");
  }
  if (url.hostname.includes(PRODUCTION_PROJECT_REF) ||
      linkedProjectRef === PRODUCTION_PROJECT_REF) {
    fail("Production is not an allowed fixture target.");
  }
  if (localEnvText.includes(PRODUCTION_PROJECT_REF)) {
    fail("The local environment file contains the Production project reference.");
  }
  if (!hasExpectedProject(projects)) {
    fail("The expected development project name and reference could not be verified.");
  }
  if (!serviceRoleKey) fail("SUPABASE_SERVICE_ROLE_KEY is required server-side.");
  if (!publishableKey) fail("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required.");

  const publicEnvironment = Object.entries(env).filter(([name]) =>
    name.toUpperCase().startsWith("NEXT_PUBLIC_"),
  );
  if (
    publicEnvironment.some(
      ([name, value]) =>
        /service[_-]?role/i.test(name) || value === serviceRoleKey,
    )
  ) {
    fail("The service-role key must not be present in a public environment variable.");
  }

  return {
    projectName: DEVELOPMENT_PROJECT_NAME,
    projectRef: DEVELOPMENT_PROJECT_REF,
  };
}

export function assertModeSafety(mode, context) {
  if (mode !== "setup" && mode !== "contacts-only" && mode !== "cleanup" && mode !== "reset-passwords" && mode !== "acceptance") {
    fail("The fixture operation mode is invalid.");
  }
  const result = assertDevelopmentSafety(context);
  if (mode === "setup" || mode === "contacts-only" || mode === "reset-passwords" || mode === "acceptance") {
    const assignments = (context.localEnvText ?? "").split(/\r?\n/).filter(
      (line) => /^\s*(?:export\s+)?NEXT_PUBLIC_SUPABASE_URL\s*=/.test(line),
    );
    if (assignments.length !== 1) {
      fail("The local environment file must contain exactly one development Supabase URL.");
    }
    const value = assignments[0].replace(
      /^\s*(?:export\s+)?NEXT_PUBLIC_SUPABASE_URL\s*=\s*/,
      "",
    );
    const match = /^(?:"([^"]+)"|'([^']+)'|([^#\s]+))\s*(?:#.*)?$/.exec(value);
    const localUrl = match?.[1] ?? match?.[2] ?? match?.[3];
    let url;
    try {
      url = new URL(localUrl);
    } catch {
      fail("The local environment file must contain the development Supabase URL.");
    }
    if (
      url.protocol !== "https:" ||
      url.hostname !== `${DEVELOPMENT_PROJECT_REF}.supabase.co` ||
      url.username || url.password || url.port ||
      url.pathname !== "/" || url.search || url.hash
    ) {
      fail("The local environment file does not target the verified development project.");
    }
  }
  return result;
}

export function classifyFixtureResource(existing, isOwnedFixture) {
  if (existing === null || existing === undefined) return "create";
  if (isOwnedFixture(existing)) return "reuse";
  fail("A reserved fixture identity conflicts with existing non-fixture data.");
}

function readLinkedProjectRef() {
  const file = path.join(ROOT, "supabase", ".temp", "project-ref");
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    fail("The Supabase CLI linked-project reference is unavailable.");
  }
}

function readLocalEnvironmentFile() {
  try {
    return readFileSync(path.join(ROOT, ".env.local"), "utf8");
  } catch {
    fail(".env.local is required for the development fixture safety check.");
  }
}

export function fixtureSubprocessEnvironment(env) {
  const subprocessEnv = { ...env };
  const passwordVariables = new Set(
    FIXTURE_USERS.map(({ passwordVariable }) => passwordVariable.toUpperCase()),
  );
  for (const name of Object.keys(subprocessEnv)) {
    if (passwordVariables.has(name.toUpperCase())) delete subprocessEnv[name];
  }
  return subprocessEnv;
}

function readProjectList() {
  let output;
  try {
    output = execSync("npx --no-install supabase projects list --output json", {
      cwd: ROOT,
      env: fixtureSubprocessEnvironment(process.env),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch {
    fail("Supabase CLI project metadata could not be verified.");
  }

  let parsed;
  try {
    parsed = JSON.parse(output);
  } catch {
    fail("Supabase CLI project metadata was not valid JSON.");
  }
  const projects = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.projects)
      ? parsed.projects
      : [];
  return projects.map((project) => ({
    ref: project.ref ?? project.project_ref ?? project.id,
    name: project.name,
  }));
}

function readSafetyInputs() {
  return {
    env: process.env,
    linkedProjectRef: readLinkedProjectRef(),
    projects: readProjectList(),
    localEnvText: readLocalEnvironmentFile(),
  };
}

export function readSafetyContext(mode) {
  return assertModeSafety(mode, readSafetyInputs());
}

export function readHiddenPassword(label, input = process.stdin, output = process.stderr) {
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    fail("An interactive terminal is required to enter missing fixture passwords.");
  }

  return new Promise((resolve, reject) => {
    const wasRaw = input.isRaw === true;
    const wasPaused = input.isPaused();
    let password = "";

    function finish(error) {
      input.removeListener("keypress", onKeypress);
      input.removeListener("end", onEnd);
      input.removeListener("error", onError);
      input.setRawMode(wasRaw);
      if (wasPaused) input.pause();
      output.write("\n");
      if (error) reject(error);
      else resolve(password);
    }

    function onKeypress(text, key = {}) {
      if (key.ctrl && (key.name === "c" || key.name === "d")) {
        finish(new FixtureError("Password entry cancelled; fixture not run."));
      } else if (key.name === "return" || key.name === "enter") {
        finish();
      } else if (key.name === "backspace") {
        password = Array.from(password).slice(0, -1).join("");
      } else if (text && !key.ctrl && !key.meta && key.name !== "escape") {
        password += Array.from(text)
          .filter((character) => !/\p{C}/u.test(character))
          .join("");
      }
    }

    function onEnd() {
      finish(new FixtureError("Password entry ended; fixture not run."));
    }

    function onError() {
      finish(new FixtureError("Password input failed; fixture not run."));
    }

    emitKeypressEvents(input);
    input.setRawMode(true);
    input.on("keypress", onKeypress);
    input.once("end", onEnd);
    input.once("error", onError);
    output.write(`${label}: `);
    input.resume();
  });
}

function validFixturePassword(password) {
  return (
    Array.from(password).length >= 14 &&
    !password.includes("\0") &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9\s]/.test(password)
  );
}

export async function collectFixturePasswords(
  env,
  input = process.stdin,
  output = process.stderr,
) {
  const passwords = new Map();
  const used = new Set();
  for (const fixture of FIXTURE_USERS) {
    const provided = env[fixture.passwordVariable];
    let password = provided;
    for (;;) {
      if (!password) {
        password = await readHiddenPassword(
          `Enter password for ${fixture.label}`,
          input,
          output,
        );
      }
      if (validFixturePassword(password) && !used.has(password)) break;
      if (provided) {
        fail(`${fixture.passwordVariable} must be strong and unique.`);
      }
      output.write(
        "Use at least 14 characters, uppercase, lowercase, a number, a special character, and a different password for each account.\n",
      );
      password = undefined;
    }
    passwords.set(fixture.key, password);
    used.add(password);
  }
  return passwords;
}

function createServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

function createAuthClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

function checkedData(result, operation) {
  if (result.error) {
    let code = "unknown";
    let message = "";

    if (typeof result.error.code === "string") {
      code = result.error.code;
    }
    if (typeof result.error.message === "string") {
      message = result.error.message;
    }

    const diagnostic = `${operation} failed (code: ${code}${message ? `, message: ${message}` : ""}).`;
    fail(diagnostic);
  }
  return result.data;
}

export async function listFixtureAuthUsers(admin) {
  const fixtureByEmail = new Map(ALL_FIXTURE_USERS.map((user) => [user.email, user]));
  const matches = new Map();
  for (let page = 1; page <= 100; page += 1) {
    const result = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    const users = checkedData(result, "Auth user lookup")?.users ?? [];
    for (const user of users) {
      const fixture = fixtureByEmail.get(user.email?.toLowerCase());
      if (fixture) {
        classifyFixtureResource(user, (candidate) =>
          fixtureIdentityMatches(candidate, fixture),
        );
        if (matches.has(fixture.key)) {
          fail(`More than one Auth user matches ${fixture.label}.`);
        }
        matches.set(fixture.key, user);
      }
    }
    if (users.length < 1000) return matches;
  }
  fail("Auth user lookup exceeded the safe pagination limit.");
}

function resetIdentityMatches(user, fixture) {
  return (
    fixtureIdentityMatches(user, fixture) &&
    user.email === fixture.email &&
    user.user_metadata?.environment === "development" &&
    user.app_metadata?.environment === "development" &&
    typeof user.id === "string" &&
    user.id.length > 0
  );
}

export async function resetFixturePasswords(
  admin,
  passwords,
  safetyInputs,
  createClientForAuth = createAuthClient,
) {
  assertModeSafety("reset-passwords", safetyInputs);
  if (!(passwords instanceof Map) || passwords.size !== FIXTURE_USERS.length) {
    fail(`${FIXTURE_USERS.length} strong, unique fixture passwords are required.`);
  }
  const used = new Set();
  for (const fixture of FIXTURE_USERS) {
    const password = passwords.get(fixture.key);
    if (typeof password !== "string" || !validFixturePassword(password) || used.has(password)) {
      fail(`${FIXTURE_USERS.length} strong, unique fixture passwords are required.`);
    }
    used.add(password);
  }

  const users = await listFixtureAuthUsers(admin);
const ids = new Set();

for (const fixture of FIXTURE_USERS) {
  const user = users.get(fixture.key);

  // A missing fixture identity may be created later by normal setup.
  if (!user) {
    continue;
  }

  // Existing identities must still be verified as owned development fixtures.
  if (!resetIdentityMatches(user, fixture) || ids.has(user.id)) {
    fail(`The existing ${fixture.label} is not the expected development fixture.`);
  }

  ids.add(user.id);
}

  let attempted = 0;
  try {
    for (const fixture of FIXTURE_USERS) {
      const expected = users.get(fixture.key);
      if (!expected) {
        continue;
      }
      
      const current = checkedData(
        await admin.auth.admin.getUserById(expected.id),
        `Verify ${fixture.label}`,
      )?.user;
      if (current?.id !== expected.id || !resetIdentityMatches(current, fixture)) {
        fail(`The existing ${fixture.label} no longer matches the development fixture.`);
      }
      attempted += 1;
      const updated = checkedData(
        await admin.auth.admin.updateUserById(expected.id, {
          password: passwords.get(fixture.key),
        }),
        `Reset ${fixture.label} password`,
      )?.user;
      if (updated?.id !== expected.id || !resetIdentityMatches(updated, fixture)) {
        fail(`The ${fixture.label} password reset could not be verified.`);
      }
      const authClient = createClientForAuth();
      const signInResult = await authClient.auth.signInWithPassword({
        email: fixture.email,
        password: passwords.get(fixture.key),
      });
      if (
        signInResult.error ||
        !signInResult.data?.user?.id ||
        signInResult.data.user.id !== expected.id
      ) {
        fail(`The ${fixture.label} password reset could not be authenticated.`);
      }
    }
  } catch {
    fail(
      attempted
        ? `Password reset stopped; up to ${attempted} account(s) may have changed. No other fixture changes were made.`
        : "Password reset stopped before any account was changed.",
    );
  }
}

async function verifyExistingPasswords(users, passwords) {
  for (const fixture of FIXTURE_USERS) {
    const user = users.get(fixture.key);
    if (!user) continue;
    if (!user.email_confirmed_at) {
      fail(`The existing ${fixture.label} account is not email-confirmed.`);
    }
    const client = createAuthClient();
    const result = await client.auth.signInWithPassword({
      email: fixture.email,
      password: passwords.get(fixture.key),
    });
    if (result.error || !result.data.user?.id || result.data.user.id !== user.id) {
      fail(`The configured password did not authenticate the existing ${fixture.label}.`);
    }
  }
}

export async function ensureFixtureUsers(admin, passwords, existingUsers) {
  const users = new Map(existingUsers);
  for (const fixture of FIXTURE_USERS) {
    if (!users.has(fixture.key)) {
      const result = await admin.auth.admin.createUser({
        email: fixture.email,
        password: passwords.get(fixture.key),
        email_confirm: true,
        user_metadata: {
          display_name: fixture.label,
          dm_fixture_tag: FIXTURE_TAG,
          dm_fixture_key: fixture.key,
          environment: "development",
        },
        app_metadata: {
          dm_fixture_tag: FIXTURE_TAG,
          dm_fixture_key: fixture.key,
          environment: "development",
        },
      });
      const user = checkedData(result, `Create ${fixture.label}`)?.user;
      if (
        !user ||
        !user.email_confirmed_at ||
        !fixtureIdentityMatches(user, fixture)
      ) {
        fail(`Auth did not confirm creation of ${fixture.label}.`);
      }
      users.set(fixture.key, user);
    }

    const user = users.get(fixture.key);
    const profileResult = await admin
      .from("profiles")
      .select("id, display_name, email, active")
      .eq("id", user.id)
      .maybeSingle();
    const profile = checkedData(profileResult, `Read ${fixture.label} profile`);
    if (!profile) {
      checkedData(
        await admin.from("profiles").insert({
          id: user.id,
          display_name: fixture.label,
          email: fixture.email,
          active: true,
        }),
        `Create ${fixture.label} profile`,
      );
    } else if (
      profile.display_name !== fixture.label ||
      profile.email?.toLowerCase() !== fixture.email ||
      !profile.active
    ) {
      checkedData(
        await admin
          .from("profiles")
          .update({
            display_name: fixture.label,
            email: fixture.email,
            active: true,
          })
          .eq("id", user.id),
        `Activate ${fixture.label} profile`,
      );
    }
  }
  users.set(PROJECT_MANAGER_FIXTURE.key, await ensureProjectManagerFixture(admin, users.get(PROJECT_MANAGER_FIXTURE.key)));
  return users;
}

export async function ensureProjectManagerFixture(admin, existingUser) {
  const fixture = PROJECT_MANAGER_FIXTURE;
  let user = existingUser;
  if (!user) {
    const result = await admin.auth.admin.createUser({
      email: fixture.email,
      password: `Dm!9${randomBytes(32).toString("base64url")}`,
      email_confirm: true,
      user_metadata: { display_name: fixture.label, dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key, environment: "development" },
      app_metadata: { dm_fixture_tag: FIXTURE_TAG, dm_fixture_key: fixture.key, environment: "development" },
    });
    user = checkedData(result, `Create ${fixture.label}`)?.user;
  }
  if (!user || !user.email_confirmed_at || !resetIdentityMatches(user, fixture)) {
    fail("The Project Manager fixture identity could not be verified.");
  }
  const result = await admin.from("profiles").select("id, display_name, email, active")
    .eq("id", user.id).maybeSingle();
  const profile = checkedData(result, "Verify Project Manager fixture profile");
  if (!profile || profile.email !== fixture.email || profile.display_name !== fixture.label || !profile.active) {
    fail("The Project Manager fixture profile could not be verified.");
  }
  return user;
}

export async function ensureAdministratorRole(admin, administratorId) {
  const result = await admin
    .from("platform_roles")
    .select("role, active")
    .eq("user_id", administratorId);
  const roles = checkedData(result, "Read fixture platform roles") ?? [];
  if (roles.some(({ role }) => role !== "administrator")) {
    fail("The Test Administrator has an unexpected platform role.");
  }
  const existing = roles.find(({ role }) => role === "administrator");
  if (existing?.active) return;
  if (existing) {
    checkedData(
      await admin
        .from("platform_roles")
        .update({ active: true })
        .eq("user_id", administratorId)
        .eq("role", "administrator"),
      "Activate fixture Administrator role",
    );
    return;
  }
  checkedData(
    await admin.from("platform_roles").insert({
      user_id: administratorId,
      role: "administrator",
      active: true,
    }),
    "Bootstrap fixture Administrator role",
  );
}

async function verifyNonAdministratorRoles(admin, users) {
  const ids = ["manager", "member", "isolated", "consultant", "project_manager"]
    .map((key) => users.get(key)?.id)
    .filter(Boolean);
  if (!ids.length) return;
  const result = await admin
    .from("platform_roles")
    .select("user_id")
    .in("user_id", ids);
  const roles = checkedData(result, "Verify Workspace-user platform roles") ?? [];
  if (roles.length) {
    fail("A Workspace fixture identity already has platform authority.");
  }
}

export async function findFixtureWorkspace(admin, fixture) {
  const [nameResult, markerResult] = await Promise.all([
    admin
      .from("organisations")
      .select("id, name, registration_number, status, workspace_type, active_user_limit")
      .ilike("name", fixture.name),
    admin
      .from("organisations")
      .select("id, name, registration_number, status, workspace_type, active_user_limit")
      .eq("registration_number", fixture.registrationNumber),
  ]);
  const nameRows = checkedData(nameResult, `Find ${fixture.name}`) ?? [];
  const markerRows = checkedData(markerResult, `Find ${fixture.name} fixture marker`) ?? [];
  if (nameRows.length > 1 || markerRows.length > 1) {
    fail(`More than one row conflicts with ${fixture.name}.`);
  }
  if (!nameRows.length && !markerRows.length) return null;
  if (
    nameRows.length !== 1 ||
    markerRows.length !== 1 ||
    nameRows[0].id !== markerRows[0].id ||
    nameRows[0].name !== fixture.name
  ) {
    fail(`A reserved Workspace name or marker conflicts with ${fixture.name}.`);
  }
  const workspace = nameRows[0];
  if (
    workspace.status !== "active" ||
    workspace.active_user_limit !== fixture.activeUserLimit ||
    (fixture.key === "company" && workspace.workspace_type !== "company") ||
    (fixture.key === "project" &&
      !["company", "project"].includes(workspace.workspace_type))
  ) {
    fail(`${fixture.name} has conflicting Workspace settings.`);
  }
  return workspace;
}

function contactMatchesFixture(contact, workspaceId) {
  return contact.id === FIXTURE_CONTACT.id &&
    contact.organisation_id === workspaceId &&
    contact.email === FIXTURE_CONTACT.email &&
    contact.name === FIXTURE_CONTACT.name &&
    contact.role_title === FIXTURE_CONTACT.roleTitle &&
    contact.phone === null &&
    contact.primary_contact === false;
}

async function findFixtureContact(admin, workspaceId) {
  const columns = "id, organisation_id, name, email, phone, role_title, authorised, primary_contact, active";
  const [byEmail, byId] = await Promise.all([
    admin.from("organisation_contacts").select(columns)
      .eq("organisation_id", workspaceId).ilike("email", FIXTURE_CONTACT.email),
    admin.from("organisation_contacts").select(columns).eq("id", FIXTURE_CONTACT.id),
  ]);
  if (byEmail.error || byId.error) fail("Fixture contact lookup failed.");
  const emailRows = byEmail.data ?? [];
  const idRows = byId.data ?? [];
  if (emailRows.length > 1 || idRows.length > 1 ||
      emailRows.length !== idRows.length ||
      (emailRows.length === 1 &&
        (!contactMatchesFixture(emailRows[0], workspaceId) ||
          !contactMatchesFixture(idRows[0], workspaceId)))) {
    fail("The reserved fixture contact conflicts with existing non-fixture data.");
  }
  return emailRows[0] ?? null;
}

export async function ensureFixtureContact(admin, safetyInputs) {
  assertModeSafety("contacts-only", safetyInputs);
  const fixture = FIXTURE_WORKSPACES.find(({ key }) => key === FIXTURE_CONTACT.workspaceKey);
  const workspace = await findFixtureWorkspace(admin, fixture);
  if (!workspace) fail("The owned fixture Workspace is missing; contact setup was not performed.");

  const existing = await findFixtureContact(admin, workspace.id);
  let action = "confirmed";
  if (!existing) {
    const result = await admin.from("organisation_contacts").insert({
      id: FIXTURE_CONTACT.id,
      organisation_id: workspace.id,
      name: FIXTURE_CONTACT.name,
      email: FIXTURE_CONTACT.email,
      phone: null,
      role_title: FIXTURE_CONTACT.roleTitle,
      authorised: true,
      primary_contact: false,
      active: true,
    });
    if (result.error) fail("The fixture contact could not be created.");
    action = "created";
  } else if (!existing.active || !existing.authorised) {
    const result = await admin.from("organisation_contacts")
      .update({ active: true, authorised: true })
      .eq("id", FIXTURE_CONTACT.id)
      .eq("organisation_id", workspace.id)
      .eq("email", FIXTURE_CONTACT.email)
      .eq("name", FIXTURE_CONTACT.name)
      .eq("role_title", FIXTURE_CONTACT.roleTitle)
      .eq("primary_contact", false)
      .is("phone", null)
      .select("id")
      .maybeSingle();
    if (result.error || result.data?.id !== FIXTURE_CONTACT.id) {
      fail("The owned fixture contact could not be updated.");
    }
    action = "updated";
  }
  const verified = await findFixtureContact(admin, workspace.id);
  if (!verified?.active || !verified.authorised) {
    fail("The active authorised fixture contact could not be verified.");
  }
  return { workspaceName: workspace.name, action };
}

function expectedMembershipFor(userKey, workspaceKey) {
  return WORKSPACE_MEMBERSHIPS.find(
    (membership) =>
      membership.userKey === userKey &&
      membership.workspaceKey === workspaceKey,
  );
}

export async function verifyExistingMemberships(
  admin,
  users,
  workspaces,
  { allowMissingManagers = false } = {},
) {
  const userIds = ALL_FIXTURE_USERS
    .map(({ key }) => users.get(key)?.id)
    .filter(Boolean);
  let memberships = [];
  if (userIds.length) {
    const result = await admin
      .from("organisation_memberships")
      .select("user_id, organisation_id, role, active")
      .in("user_id", userIds);
    memberships = checkedData(result, "Read fixture memberships") ?? [];
  }
  for (const membership of memberships) {
    const userKey = [...users.entries()].find(
      ([, user]) => user.id === membership.user_id,
    )?.[0];
    const workspace = [...workspaces.entries()].find(
      ([, row]) => row?.id === membership.organisation_id,
    )?.[0];
    const expected = userKey && workspace
      ? expectedMembershipFor(userKey, workspace)
      : undefined;
    if (!expected || membership.role !== expected.role || !membership.active) {
      fail("A fixture identity has an unexpected Workspace membership.");
    }
  }
  for (const membership of WORKSPACE_MEMBERSHIPS) {
    const workspace = workspaces.get(membership.workspaceKey);
    if (!workspace) continue;
    if (membership.role === "client_administrator" && !allowMissingManagers) {
      const userId = users.get(membership.userKey)?.id;
      if (
        !memberships.some(
          (row) =>
            row.user_id === userId &&
            row.organisation_id === workspace.id &&
            row.role === membership.role &&
            row.active,
        )
      ) {
        fail(`${membership.userKey} is missing the required first-Manager membership.`);
      }
    }
  }
  for (const [workspaceKey, workspace] of workspaces) {
    if (!workspace) continue;
    const workspaceResult = await admin
      .from("organisation_memberships")
      .select("user_id, role, active")
      .eq("organisation_id", workspace.id);
    const workspaceRows = checkedData(
      workspaceResult,
      `Inspect ${workspace.name} memberships`,
    ) ?? [];
    for (const row of workspaceRows) {
      const userKey = [...users.entries()].find(
        ([, user]) => user.id === row.user_id,
      )?.[0];
      const expected = userKey
        ? expectedMembershipFor(userKey, workspaceKey)
        : undefined;
      if (!expected || row.role !== expected.role || !row.active) {
        fail(`${workspace.name} contains a non-fixture or inactive membership.`);
      }
    }
  }
  if (
    memberships.some(
      (row) => row.user_id === users.get("administrator")?.id,
    )
  ) {
    fail("The Test Administrator must not have Workspace membership.");
  }
}

export async function createOrReuseWorkspace(
  authAdmin,
  admin,
  fixture,
  actorId,
  managerId,
) {
  const existing = await findFixtureWorkspace(admin, fixture);
  if (existing) return existing;

  const result = await authAdmin.rpc("create_workspace_with_first_manager", {
    target_actor_id: actorId,
    target_name: fixture.name,
    target_registration_number: fixture.registrationNumber,
    target_service_package: "starter",
    target_status: "active",
    target_timezone: "Africa/Johannesburg",
    target_reminder_preferences: { preferredChannel: "email" },
    target_active_user_limit: fixture.activeUserLimit,
    target_first_manager_id: managerId,
  });
  const data = checkedData(result, `Create ${fixture.name}`);
  const created = data?.organisation;
  if (
    !created ||
    created.name !== fixture.name ||
    created.registration_number !== fixture.registrationNumber
  ) {
    fail(`The Workspace creation function did not verify ${fixture.name}.`);
  }
  return findFixtureWorkspace(admin, fixture);
}

async function setProjectWorkspaceType(admin, workspace) {
  const safety = readSafetyContext("cleanup");
  if (safety.projectRef !== DEVELOPMENT_PROJECT_REF) {
    fail("The development target changed before Workspace B classification.");
  }
  const currentResult = await admin
    .from("organisations")
    .select("id, name, registration_number, workspace_type")
    .eq("id", workspace.id)
    .eq("name", "Test Project Workspace")
    .eq("registration_number", "DM-DEV-FIXTURE-PHASE3-2-STEP5A-B")
    .maybeSingle();
  const current = checkedData(currentResult, "Verify Workspace B fixture identity");
  if (
    !current ||
    !["company", "project"].includes(current.workspace_type)
  ) {
    fail("Workspace B no longer matches the fixture identity.");
  }
  if (current.workspace_type === "project") return;
  const updatedResult = await admin
    .from("organisations")
    .update({ workspace_type: "project" })
    .eq("id", current.id)
    .eq("name", "Test Project Workspace")
    .eq("registration_number", "DM-DEV-FIXTURE-PHASE3-2-STEP5A-B")
    .eq("workspace_type", "company")
    .select("id, workspace_type")
    .maybeSingle();
  const updated = checkedData(updatedResult, "Set Workspace B project type");
  if (!updated || updated.id !== current.id || updated.workspace_type !== "project") {
    fail("Workspace B project type could not be verified.");
  }
}

export async function ensureMemberMembership(admin, workspace, user) {
  const existingResult = await admin
    .from("organisation_memberships")
    .select("role, active")
    .eq("organisation_id", workspace.id)
    .eq("user_id", user.id)
    .maybeSingle();
  const existing = checkedData(existingResult, "Read Workspace Member membership");
  if (existing) {
    if (existing.role !== "client_user" || !existing.active) {
      fail("The Workspace Member membership conflicts with the fixture.");
    }
    return;
  }
  const insertResult = await admin
    .from("organisation_memberships")
    .insert({
      organisation_id: workspace.id,
      user_id: user.id,
      role: "client_user",
      active: true,
    })
    .select("role, active")
    .single();
  const inserted = checkedData(insertResult, "Add Workspace Member membership");
  if (inserted.role !== "client_user" || !inserted.active) {
    fail("The membership trigger did not preserve the requested Workspace Member role.");
  }
}
export async function ensureConsultantMembership(admin, workspace, user) {
  const existingResult = await admin
    .from("organisation_memberships")
    .select("role, active")
    .eq("organisation_id", workspace.id)
    .eq("user_id", user.id)
    .maybeSingle();

  const existing = checkedData(
    existingResult,
    "Read Test Consultant membership",
  );

  if (existing) {
    if (existing.role !== "assistant_consultant" || !existing.active) {
      fail("The Test Consultant membership conflicts with the fixture.");
    }
    return;
  }

  const insertResult = await admin
    .from("organisation_memberships")
    .insert({
      organisation_id: workspace.id,
      user_id: user.id,
      role: "assistant_consultant",
      active: true,
    })
    .select("role, active")
    .single();

  const inserted = checkedData(
    insertResult,
    "Add Test Consultant membership",
  );

  if (inserted.role !== "assistant_consultant" || !inserted.active) {
    fail("The membership trigger did not preserve the requested Test Consultant role.");
  }
}

export async function verifyFixtureState(admin, users, workspaces) {
  const rolesResult = await admin
    .from("platform_roles")
    .select("user_id, role, active")
    .in(
      "user_id",
      ALL_FIXTURE_USERS.map(({ key }) => users.get(key).id),
    );
  const roles = checkedData(rolesResult, "Verify fixture platform roles") ?? [];
  if (
    roles.length !== 1 ||
    roles[0].user_id !== users.get("administrator").id ||
    roles[0].role !== "administrator" ||
    !roles[0].active
  ) {
    fail("Fixture platform-role separation did not verify.");
  }

  const membershipResult = await admin
    .from("organisation_memberships")
    .select("user_id, organisation_id, role, active")
    .in(
      "user_id",
      ALL_FIXTURE_USERS.map(({ key }) => users.get(key).id),
    );
  const memberships = checkedData(membershipResult, "Verify fixture memberships") ?? [];
  if (memberships.length !== WORKSPACE_MEMBERSHIPS.length) {
    fail("Fixture Workspace membership isolation did not verify.");
  }
  for (const expected of WORKSPACE_MEMBERSHIPS) {
    const row = memberships.find(
      (item) =>
        item.user_id === users.get(expected.userKey).id &&
        item.organisation_id === workspaces.get(expected.workspaceKey).id,
    );
    if (!row || row.role !== expected.role || !row.active) {
      fail("Fixture Workspace membership role or active status did not verify.");
    }
  }

  const counts = new Map();
  for (const fixture of FIXTURE_WORKSPACES) {
    const workspace = workspaces.get(fixture.key);
    const membershipCount = memberships.filter(
      (membership) =>
        membership.organisation_id === workspace.id && membership.active,
    ).length;
    counts.set(fixture.key, {
      activeUsers: membershipCount,
      type: workspace.workspace_type,
    });
    if (
      membershipCount !== 3 ||
      workspace.workspace_type !== fixture.workspaceType
    ) {
      fail(`${fixture.name} fixture counts or type did not verify.`);
    }
  }
  return counts;
}

async function setupFixtures(context, safetyInputs) {
  const admin = createServiceClient();
  const existingUsers = await listFixtureAuthUsers(admin);
  await verifyExistingPasswords(existingUsers, context.passwords);

  for (const fixture of ALL_FIXTURE_USERS) {
    const user = existingUsers.get(fixture.key);
    if (!user) continue;
    const result = await admin
      .from("platform_roles")
      .select("role, active")
      .eq("user_id", user.id);
    const roles = checkedData(result, `Check ${fixture.label} platform role`) ?? [];
    if (
      (fixture.key === "administrator" &&
        roles.some(({ role }) => role !== "administrator")) ||
      (fixture.key !== "administrator" && roles.length > 0)
    ) {
      fail(`${fixture.label} has conflicting platform authority.`);
    }
  }

  const workspaces = new Map();
  for (const fixture of FIXTURE_WORKSPACES) {
    workspaces.set(fixture.key, await findFixtureWorkspace(admin, fixture));
  }
  await verifyExistingMemberships(admin, existingUsers, workspaces);
  await verifyNonAdministratorRoles(admin, existingUsers);
  const users = await ensureFixtureUsers(
    admin,
    context.passwords,
    existingUsers,
  );
  await ensureAdministratorRole(admin, users.get("administrator").id);
  await verifyNonAdministratorRoles(admin, users);

  const administratorAuth = createAuthClient();
  const signInResult = await administratorAuth.auth.signInWithPassword({
    email: FIXTURE_USERS[0].email,
    password: context.passwords.get("administrator"),
  });
  if (signInResult.error || signInResult.data.user?.id !== users.get("administrator").id) {
    fail("The Test Administrator could not authenticate for Workspace creation.");
  }

  for (const fixture of FIXTURE_WORKSPACES) {
    const workspace = await createOrReuseWorkspace(
      administratorAuth,
      admin,
      fixture,
      users.get("administrator").id,
      users.get(fixture.managerKey).id,
    );
    workspaces.set(fixture.key, workspace);
  }

  await setProjectWorkspaceType(admin, workspaces.get("project"));
  const projectWorkspace = await findFixtureWorkspace(
    admin,
    FIXTURE_WORKSPACES.find(({ key }) => key === "project"),
  );
  workspaces.set("project", projectWorkspace);

  await ensureMemberMembership(
    admin,
    workspaces.get("company"),
    users.get("member"),
  );
  await ensureMemberMembership(
    admin,
    workspaces.get("project"),
    users.get("isolated"),
  );

  await ensureConsultantMembership(
  admin,
  workspaces.get("company"),
  users.get("consultant"),
);

await ensureConsultantMembership(
  admin,
  workspaces.get("project"),
  users.get("consultant"),
);
  const counts = await verifyFixtureState(admin, users, workspaces);
  const contact = await ensureFixtureContact(admin, safetyInputs);

  console.log(`Fixture setup verified for ${context.projectName} (${context.projectRef}).`);
  console.log(`Auth users: ${ALL_FIXTURE_USERS.length}; invitation emails sent: 0.`);
  console.log(
    `Workspace A: company, ${counts.get("company").activeUsers} active users.`,
  );
  console.log(
    `Workspace B: project, ${counts.get("project").activeUsers} active users.`,
  );
  console.log(`${contact.workspaceName}: fictional authorised contact ${contact.action}.`);
}

export function cleanupFixtures() {
  fail("Cleanup refused: dependent data cannot be safely ruled out without inspecting records. No fixture data was removed.");
}

async function main(args) {
  const mode = args.length === 0
    ? "setup"
    : args.length === 1 && args[0] === "--cleanup"
      ? "cleanup"
      : args.length === 1 && args[0] === "--reset-passwords"
        ? "reset-passwords"
        : args.length === 1 && args[0] === "--contacts-only"
          ? "contacts-only"
        : null;
  if (!mode) {
      fail("Use no arguments for setup, --contacts-only, --cleanup, or --reset-passwords.");
  }

  const safetyInputs = readSafetyInputs();
  const context = assertModeSafety(mode, safetyInputs);
  if (mode === "cleanup") {
    cleanupFixtures();
    return;
  }
  if (mode === "contacts-only") {
    const contact = await ensureFixtureContact(createServiceClient(), safetyInputs);
    console.log(`${contact.workspaceName}: fictional authorised contact ${contact.action}.`);
    return;
  }
  const passwords = await collectFixturePasswords(process.env);
  try {
    if (mode === "reset-passwords") {
      await resetFixturePasswords(createServiceClient(), passwords, safetyInputs);
      console.log(`Development fixture passwords reset for all ${FIXTURE_USERS.length} owned fixture accounts.`);
    } else {
      await setupFixtures({ ...context, passwords }, safetyInputs);
    }
  } finally {
    passwords.clear();
  }
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  main(process.argv.slice(2)).catch((error) => {
    const message = error instanceof FixtureError
      ? error.message
      : "Fixture operation failed unexpectedly; sensitive details were suppressed.";
    console.error(message);
    process.exitCode = 1;
  });
}
