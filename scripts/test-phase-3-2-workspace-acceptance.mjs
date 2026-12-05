import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { request as httpRequest } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  collectFixturePasswords,
  FIXTURE_TAG,
  FIXTURE_USERS,
  FIXTURE_WORKSPACES,
  WORKSPACE_MEMBERSHIPS,
  readSafetyContext,
} from "./setup-development-workspace-fixtures.mjs";

class AcceptanceError extends Error {}

function requireCondition(condition, message) {
  if (!condition) throw new AcceptanceError(message);
}

const fixtureKeys = ["manager", "member", "isolated", "administrator"];
const operationalRoles = new Set(["assistant_consultant", "client_administrator", "client_user"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolveLocalSiteConfig(rawSiteUrl = process.env.NEXT_PUBLIC_SITE_URL) {
  if (typeof rawSiteUrl !== "string" || !rawSiteUrl.trim()) {
    throw new AcceptanceError(
      "NEXT_PUBLIC_SITE_URL is required and must be a safe localhost development URL.",
    );
  }
  let url;
  try {
    url = new URL(rawSiteUrl.trim());
  } catch {
    throw new AcceptanceError("NEXT_PUBLIC_SITE_URL is not a valid URL.");
  }
  if (
    url.protocol !== "http:" ||
    (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") ||
    url.username ||
    url.password ||
    (url.pathname !== "/" && url.pathname !== "") ||
    url.search ||
    url.hash
  ) {
    throw new AcceptanceError(
      "NEXT_PUBLIC_SITE_URL must be a safe http://localhost or http://127.0.0.1 development URL.",
    );
  }
  const port = url.port ? Number(url.port) : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new AcceptanceError("NEXT_PUBLIC_SITE_URL has an invalid port.");
  }
  return {
    hostname: url.hostname === "localhost" ? "127.0.0.1" : url.hostname,
    port,
    origin: url.origin,
    hostLabel: `${url.hostname}:${port}`,
  };
}

function localGet(route, cookie = "", siteConfig = resolveLocalSiteConfig()) {
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      hostname: siteConfig.hostname,
      port: siteConfig.port,
      method: "GET",
      path: route,
      headers: cookie ? { Cookie: cookie } : {},
    }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
        if (body.length > 2_000_000) {
          request.destroy(new Error("Response too large"));
        }
      });
      response.on("end", () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body,
      }));
      response.on("error", reject);
    });
    request.setTimeout(10_000, () => {
      const error = new Error("Request timed out");
      error.code = "LOCAL_TIMEOUT";
      request.destroy(error);
    });
    request.on("error", reject);
    request.end();
  });
}

export async function requestJson(route, cookie, get = localGet) {
  let response;
  try {
    response = await get(route, cookie);
  } catch (error) {
    const endpoint = route.startsWith("/api/organisations/")
      ? "monitored-records"
      : route.split("?")[0];
    const reason = error?.code === "LOCAL_TIMEOUT"
      ? "timed out"
      : ["ECONNREFUSED", "ECONNRESET", "EPIPE"].includes(error?.code)
        ? "connection failed"
        : "request failed";
    throw new AcceptanceError(`Local API ${endpoint} ${reason}; acceptance stopped.`);
  }
  let body;
  try {
    body = JSON.parse(response.body);
  } catch {
    throw new AcceptanceError("Local API returned a non-JSON response; acceptance stopped.");
  }
  return { status: response.status, body };
}

export async function verifyLocalDevelopmentApp(
  get = localGet,
  siteUrl = process.env.NEXT_PUBLIC_SITE_URL,
) {
  const siteConfig =
    siteUrl || get === localGet
      ? resolveLocalSiteConfig(siteUrl)
      : { hostLabel: "localhost" };
  let response;
  try {
    response = await get("/login");
  } catch {
    throw new AcceptanceError(
      `The local development application is unavailable on ${siteConfig.hostLabel}.`,
    );
  }
  requireCondition(
    response.status === 200 &&
      response.headers["x-powered-by"] === "Next.js" &&
      response.body.includes("Login | Deadline Monitor") &&
      response.body.includes("next-devtools"),
    `${siteConfig.hostLabel} is not the expected local Deadline Monitor development application.`,
  );
}

export async function readExpectedWorkspaces(admin, userId) {
  requireCondition(typeof userId === "string" && uuidPattern.test(userId),
    "Fixture identity could not be verified.");
  const membershipsResult = await admin.from("organisation_memberships")
    .select("user_id, organisation_id, role, active")
    .eq("user_id", userId);
  requireCondition(!membershipsResult.error && Array.isArray(membershipsResult.data),
    "Independent Workspace membership lookup failed.");
  const memberships = membershipsResult.data;
  requireCondition(memberships.every((row) =>
    row.user_id === userId && typeof row.organisation_id === "string" &&
    uuidPattern.test(row.organisation_id) && typeof row.role === "string" &&
    typeof row.active === "boolean"), "Invalid Workspace membership data.");
  const active = memberships.filter((row) => row.active && operationalRoles.has(row.role));
  const ids = active.map((row) => row.organisation_id);
  requireCondition(new Set(ids).size === ids.length, "Duplicate active Workspace membership.");
  if (!ids.length) return [];
  const organisationsResult = await admin.from("organisations")
    .select("id, name, status, workspace_type")
    .in("id", ids);
  requireCondition(!organisationsResult.error && Array.isArray(organisationsResult.data),
    "Independent Workspace lookup failed.");
  const organisations = new Map(organisationsResult.data.map((row) => [row.id, row]));
  requireCondition(organisations.size === ids.length && ids.every((id) => organisations.has(id)),
    "Independent Workspace lookup returned incomplete data.");
  return active.flatMap((membership) => {
    const organisation = organisations.get(membership.organisation_id);
    requireCondition(typeof organisation.name === "string" &&
      typeof organisation.status === "string" && typeof organisation.workspace_type === "string",
    "Invalid independent Workspace data.");
    return organisation.status === "active"
      ? [{ id: organisation.id, name: organisation.name, workspaceType: organisation.workspace_type, role: membership.role }]
      : [];
  });
}

export function checkWorkspaceResponse(key, response, expectedWorkspaces) {
  requireCondition(fixtureKeys.includes(key) && Array.isArray(expectedWorkspaces), "Unexpected fixture account.");
  requireCondition(response.status === 200 && Array.isArray(response.body?.workspaces),
    `${key}: Workspace API failed.`);
  const workspaces = response.body.workspaces;
  if (key === "administrator") {
    requireCondition(expectedWorkspaces.length === 0 && workspaces.length === 0,
      "Administrator received operational Workspace data; acceptance stopped.");
  }
  const expectedById = new Map(expectedWorkspaces.map((workspace) => [workspace.id, workspace]));
  const seen = new Set();
  requireCondition(
    expectedById.size === expectedWorkspaces.length &&
      workspaces.length === expectedById.size &&
      workspaces.every((workspace) => {
        const expected = expectedById.get(workspace?.id);
        if (!expected || seen.has(workspace.id)) return false;
        seen.add(workspace.id);
        return workspace.name === expected.name && workspace.role === expected.role &&
          workspace.workspaceType === expected.workspaceType &&
          workspace.statusLabel === "Active" && workspace.canOpen === true;
      }),
    `${key}: unexpected or unrelated Workspace data returned; acceptance stopped.`,
  );
}

export function checkFixtureMemberships(key, workspaces) {
  requireCondition(fixtureKeys.includes(key) && Array.isArray(workspaces), "Unexpected fixture account.");
  for (const membership of WORKSPACE_MEMBERSHIPS.filter((item) => item.userKey === key)) {
    const workspace = FIXTURE_WORKSPACES.find((item) => item.key === membership.workspaceKey);
    const matches = workspaces.filter((item) => item.name === workspace.name);
    requireCondition(matches.length === 1 && matches[0].role === membership.role,
      `${key}: fixture Workspace membership role did not match; acceptance stopped.`);
  }
  if (key === "isolated") {
    requireCondition(workspaces.length === 1, "isolated: unexpected Workspace membership; acceptance stopped.");
  }
}

export function checkDirectDenial(key, target, response, expectedError) {
  requireCondition(
    response.status === 403 &&
      response.body !== null && typeof response.body === "object" &&
      Object.keys(response.body).length === 1 &&
      response.body.error === expectedError,
    `${key}: ${target} direct access was not denied; acceptance stopped.`,
  );
}

export async function signIn(fixture, password, createClient = createServerClient) {
  const cookies = new Map();
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll: () => [...cookies.entries()].map(([name, value]) => ({ name, value })),
        setAll: (values) => {
          for (const { name, value } of values) {
            if (value) cookies.set(name, value);
            else cookies.delete(name);
          }
        },
      },
    },
  );
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: fixture.email,
      password,
    });
    const user = data?.user;
    requireCondition(
      !error && user?.email === fixture.email &&
        typeof user.id === "string" && uuidPattern.test(user.id) &&
        user.user_metadata?.dm_fixture_tag === FIXTURE_TAG &&
        user.user_metadata?.dm_fixture_key === fixture.key &&
        user.user_metadata?.environment === "development" &&
        user.app_metadata?.dm_fixture_tag === FIXTURE_TAG &&
        user.app_metadata?.dm_fixture_key === fixture.key &&
        user.app_metadata?.environment === "development" &&
        cookies.size > 0,
      `${fixture.label}: fixture authentication failed.`,
    );
    return { client, cookies, userId: user.id };
  } catch (error) {
    client.auth.stopAutoRefresh();
    cookies.clear();
    throw error;
  }
}

function cookieHeader(session) {
  return [...session.cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

export async function performAcceptance(passwords, readExpected, authenticate = signIn, get = requestJson, report = console.log) {
  const sessions = new Map();
  const expectedByUser = new Map();
  try {
    for (const key of fixtureKeys) {
      const fixture = FIXTURE_USERS.find((user) => user.key === key);
      const session = await authenticate(fixture, passwords.get(key));
      sessions.set(key, session);
      const cookie = cookieHeader(session);
      const account = await get("/api/account", cookie);
      requireCondition(account.status === 200 && account.body?.profile?.email === fixture.email,
        `${fixture.label}: local application did not authenticate the development session.`);
      const expectedWorkspaces = await readExpected(session.userId);
      checkFixtureMemberships(key, expectedWorkspaces);
      expectedByUser.set(key, expectedWorkspaces);
      const response = await get("/api/workspaces", cookie);
      checkWorkspaceResponse(key, response, expectedWorkspaces);
      report(`${fixture.label}: Workspace API passed.`);
    }

    const findWorkspace = (key, name) => {
      const matches = expectedByUser.get(key).filter((workspace) => workspace.name === name);
      requireCondition(matches.length === 1, "Fixture Workspace identity could not be verified.");
      return matches[0].id;
    };
    const companyId = findWorkspace("manager", "Test Company Workspace");
    const projectId = findWorkspace("isolated", "Test Project Workspace");
    requireCondition(companyId === findWorkspace("member", "Test Company Workspace") &&
      companyId !== projectId &&
      !expectedByUser.get("manager").some((workspace) => workspace.id === projectId) &&
      !expectedByUser.get("member").some((workspace) => workspace.id === projectId) &&
      !expectedByUser.get("isolated").some((workspace) => workspace.id === companyId),
    "Fixture Workspace identities did not match the expected isolation.");

    const denialTargets = [
      ["manager", "Project", projectId],
      ["member", "Project", projectId],
      ["isolated", "Company", companyId],
      ["administrator", "Company", companyId],
      ["administrator", "Project", projectId],
    ];
    const selfService = expectedByUser.get("manager")
      .filter((workspace) => workspace.name === "PHASE35 SELF SERVICE TEST");
    requireCondition(selfService.length <= 1, "Self-service Workspace identity is ambiguous.");
    if (selfService.length) {
      requireCondition(!expectedByUser.get("isolated").some((workspace) => workspace.id === selfService[0].id),
        "The self-service Workspace is not unrelated to the isolated fixture.");
      denialTargets.push(["isolated", "self-service", selfService[0].id]);
    }

    for (const [key, target, targetId] of denialTargets) {
      const cookie = cookieHeader(sessions.get(key));
      const listing = await get(`/api/workspaces?organisationId=${targetId}`, cookie);
      checkWorkspaceResponse(key, listing, expectedByUser.get(key));
      const tasks = await get(`/api/client/tasks?organisationId=${targetId}`, cookie);
      checkDirectDenial(key, target, tasks, key === "administrator"
        ? "You are not authorised to access client tasks."
        : "You are not authorised to access this Workspace's tasks.");
      const direct = await get(`/api/organisations/${targetId}/monitored-records`, cookie);
      checkDirectDenial(key, target, direct, "You are not authorised to access monitored records.");
      report(`${key}: unrelated ${target} Workspace access denied.`);
    }
    const team = await get(`/api/client/team?workspace=${projectId}`, cookieHeader(sessions.get("isolated")));
    checkDirectDenial("isolated", "Team / Access", team,
      "Only an active Workspace Manager can access Team / Access.");
    report("isolated: Team / Access denied.");
    report("Live Workspace API and isolation checks passed.");
  } finally {
    passwords.clear();
    for (const session of sessions.values()) {
      session.client.auth.stopAutoRefresh();
      session.cookies.clear();
    }
    sessions.clear();
    expectedByUser.clear();
  }
}

async function runAcceptance({ preflightOnly = false } = {}) {
  try {
    readSafetyContext("acceptance");
  } catch {
    throw new AcceptanceError("Development target safety gate failed; acceptance stopped.");
  }
  resolveLocalSiteConfig(process.env.NEXT_PUBLIC_SITE_URL);
  await verifyLocalDevelopmentApp();
  if (preflightOnly) {
    console.log("Development target and local application preflight passed.");
    return;
  }
  requireCondition(
    FIXTURE_USERS.every(({ passwordVariable }) => Boolean(process.env[passwordVariable])),
    "Use the PowerShell acceptance launcher to securely supply all four passwords.",
  );
  let passwords;
  try {
    passwords = await collectFixturePasswords(process.env);
  } finally {
    for (const { passwordVariable } of FIXTURE_USERS) delete process.env[passwordVariable];
  }
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  await performAcceptance(passwords, (userId) => readExpectedWorkspaces(admin, userId));
}

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const args = process.argv.slice(2);
  const valid = args.length === 0 || (args.length === 1 && args[0] === "--preflight");
  (valid
    ? runAcceptance({ preflightOnly: args.length === 1 })
    : Promise.reject(new AcceptanceError("Use no arguments or --preflight."))
  ).catch((error) => {
    console.error(error instanceof AcceptanceError
      ? error.message
      : "Acceptance failed unexpectedly; sensitive details were suppressed.");
    process.exitCode = 1;
  });
}
