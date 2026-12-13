/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const userId = "0b111111-1111-4111-8111-111111111111";
let authorized = true;
let confirmedAt = "2026-12-10T12:00:00Z";
let authEmail = "updated@example.com";
let profileEmail = "old@example.com";
let calls = [];

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/auth/workspace") return {
    getWorkspaceAccess: async () => authorized
      ? { status: "authorized", userId, platformRoles: [], memberships: [] }
      : { status: "unauthenticated" },
  };
  if (request === "@/lib/supabase/server") return {
    createClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: userId, email: authEmail, email_confirmed_at: confirmedAt } },
          error: null,
        }),
      },
      from(table) {
        const state = { table, filters: [] };
        const query = {
          select(columns) { state.columns = columns; return query; },
          update(payload) { state.payload = payload; return query; },
          eq(column, value) { state.filters.push([column, value]); return query; },
          maybeSingle() {
            calls.push(state);
            if (state.payload) {
              if (state.filters.some(([column, value]) => column === "id" && value === userId)) {
                profileEmail = state.payload.email;
                return Promise.resolve({ data: { email: profileEmail }, error: null });
              }
              return Promise.resolve({ data: null, error: null });
            }
            return Promise.resolve({
              data: { display_name: "Test User", email: profileEmail, active: true },
              error: null,
            });
          },
        };
        return query;
      },
    }),
  };
  if (request === "@/lib/admin/authorization") return {
    invalidRequest: (message) => NextResponse.json({ error: message }, { status: 400 }),
    requireSameOrigin: () => null,
    safeBackendFailure: () => NextResponse.json({ error: "Backend failure." }, { status: 500 }),
  };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const routePath = path.join(__dirname, "route.ts");
const route = require(routePath);
Module._load = originalLoad;

test("profile GET reads the persisted address without performing a write", async () => {
  profileEmail = "old@example.com";
  confirmedAt = "2026-12-10T12:00:00Z";
  authEmail = "updated@example.com";
  calls = [];
  const response = await route.GET();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).profile.email, profileEmail);
  assert.equal(calls.some((call) => call.payload), false);
});

test("pending Auth email changes do not affect the persisted profile address", async () => {
  profileEmail = "old@example.com";
  confirmedAt = null;
  authEmail = "pending@example.com";
  calls = [];
  const response = await route.GET();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).profile.email, profileEmail);
  assert.equal(calls.some((call) => call.payload), false);
});

test("unauthenticated profile requests do not query or update account data", async () => {
  authorized = false;
  calls = [];
  const response = await route.GET();
  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
  authorized = true;
});
