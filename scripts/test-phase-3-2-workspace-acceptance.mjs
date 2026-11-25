import { createServerClient } from "@supabase/ssr";
import { request as httpRequest } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  collectFixturePasswords,
  FIXTURE_TAG,
  FIXTURE_USERS,
  readSafetyContext,
} from "./setup-development-workspace-fixtures.mjs";

class AcceptanceError extends Error {}

function requireCondition(condition, message) {
  if (!condition) throw new AcceptanceError(message);
}

const expected = {
  manager: { name: "Test Company Workspace", type: "Company", users: 2 },
  member: { name: "Test Company Workspace", type: "Company", users: 2 },
  isolated: { name: "Test Project Workspace", type: "Project", users: 1 },
  administrator: null,
};

function localGet(route, cookie = "") {
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      hostname: "127.0.0.1",
      port: 3000,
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
    request.setTimeout(10_000, () => request.destroy(new Error("Request timed out")));
    request.on("error", reject);
    request.end();
  });
}

async function requestJson(route, cookie) {
  let response;
  try {
    response = await localGet(route, cookie);
  } catch {
    throw new AcceptanceError("Local API request failed; acceptance stopped.");
  }
  let body;
  try {
    body = JSON.parse(response.body);
  } catch {
    throw new AcceptanceError("Local API returned a non-JSON response; acceptance stopped.");
  }
  return { status: response.status, body };
}

export async function verifyLocalDevelopmentApp(get = localGet) {
  let response;
  try {
    response = await get("/login");
  } catch {
    throw new AcceptanceError("The local development application is unavailable on 127.0.0.1:3000.");
  }
  requireCondition(
    response.status === 200 &&
      response.headers["x-powered-by"] === "Next.js" &&
      response.body.includes("Login | Deadline Monitor") &&
      response.body.includes("next-devtools"),
    "Port 3000 is not the expected local Deadline Monitor development application.",
  );
}

export function checkWorkspaceResponse(key, response) {
  requireCondition(Object.hasOwn(expected, key), "Unexpected fixture account.");
  requireCondition(response.status === 200 && Array.isArray(response.body?.workspaces),
    `${key}: Workspace API failed.`);
  const workspaces = response.body.workspaces;
  const target = expected[key];
  if (!target) {
    requireCondition(workspaces.length === 0,
      "Administrator received operational Workspace data; acceptance stopped.");
    return null;
  }
  requireCondition(
    workspaces.length === 1 && workspaces[0]?.name === target.name,
    `${key}: unexpected or unrelated Workspace data returned; acceptance stopped.`,
  );
  const workspace = workspaces[0];
  requireCondition(
    typeof workspace.id === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspace.id) &&
      workspace.workspaceTypeLabel === target.type &&
      workspace.summary?.activeUsers === target.users &&
      workspace.summary?.monitoredRecords === 0,
    `${key}: Workspace type or summary did not match.`,
  );
  return workspace.id;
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
        user.user_metadata?.dm_fixture_tag === FIXTURE_TAG &&
        user.user_metadata?.dm_fixture_key === fixture.key &&
        user.user_metadata?.environment === "development" &&
        user.app_metadata?.dm_fixture_tag === FIXTURE_TAG &&
        user.app_metadata?.dm_fixture_key === fixture.key &&
        user.app_metadata?.environment === "development" &&
        cookies.size > 0,
      `${fixture.label}: fixture authentication failed.`,
    );
    return { client, cookies };
  } catch (error) {
    client.auth.stopAutoRefresh();
    cookies.clear();
    throw error;
  }
}

function cookieHeader(session) {
  return [...session.cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

export async function performAcceptance(passwords, authenticate = signIn, get = requestJson, report = console.log) {
  const sessions = new Map();
  const ids = new Map();
  try {
    for (const key of ["manager", "member", "isolated", "administrator"]) {
      const fixture = FIXTURE_USERS.find((user) => user.key === key);
      const session = await authenticate(fixture, passwords.get(key));
      sessions.set(key, session);
      const cookie = cookieHeader(session);
      const account = await get("/api/account", cookie);
      requireCondition(account.status === 200 && account.body?.profile?.email === fixture.email,
        `${fixture.label}: local application did not authenticate the development session.`);
      const response = await get("/api/workspaces", cookie);
      ids.set(key, checkWorkspaceResponse(key, response));
      report(`${fixture.label}: Workspace API passed.`);
    }

    requireCondition(ids.get("manager") === ids.get("member") &&
      ids.get("manager") !== ids.get("isolated"),
    "Fixture Workspace identities did not match the expected isolation.");

    for (const [key, target, targetId] of [
      ["manager", "Project", ids.get("isolated")],
      ["member", "Project", ids.get("isolated")],
      ["isolated", "Company", ids.get("manager")],
      ["administrator", "Company", ids.get("manager")],
      ["administrator", "Project", ids.get("isolated")],
    ]) {
      const cookie = cookieHeader(sessions.get(key));
      const listing = await get(`/api/workspaces?organisationId=${targetId}`, cookie);
      checkWorkspaceResponse(key, listing);
      const tasks = await get(`/api/client/tasks?organisationId=${targetId}`, cookie);
      checkDirectDenial(key, target, tasks, key === "administrator"
        ? "You are not authorised to access client tasks."
        : "You are not authorised to access this company's tasks.");
      const direct = await get(`/api/organisations/${targetId}/monitored-records`, cookie);
      checkDirectDenial(key, target, direct, "You are not authorised to access monitored records.");
      report(`${key}: unrelated ${target} Workspace access denied.`);
    }
    report("Live Workspace API and isolation checks passed.");
  } finally {
    passwords.clear();
    for (const session of sessions.values()) {
      session.client.auth.stopAutoRefresh();
      session.cookies.clear();
    }
    sessions.clear();
    ids.clear();
  }
}

async function runAcceptance() {
  try {
    readSafetyContext("acceptance");
  } catch {
    throw new AcceptanceError("Development target safety gate failed; acceptance stopped.");
  }
  await verifyLocalDevelopmentApp();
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
  await performAcceptance(passwords);
}

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runAcceptance().catch((error) => {
    console.error(error instanceof AcceptanceError
      ? error.message
      : "Acceptance failed unexpectedly; sensitive details were suppressed.");
    process.exitCode = 1;
  });
}
