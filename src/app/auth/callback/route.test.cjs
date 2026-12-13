/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const userId = "0b111111-1111-4111-8111-111111111111";
let profileEmail = "old@example.com";
let userEmail = "updated@example.com";
let confirmedAt = "2026-12-10T12:00:00Z";
let updateError = null;
let calls = [];

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/supabase/server") return {
    createClient: async () => ({
      auth: {
        verifyOtp: async ({ type }) => {
          calls.push({ verifyType: type });
          return {
            data: { user: { id: userId, email: userEmail, email_confirmed_at: confirmedAt } },
            error: null,
          };
        },
        exchangeCodeForSession: async () => ({
          data: { user: { id: userId, email: userEmail, email_confirmed_at: confirmedAt } },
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
              if (updateError) return Promise.resolve({ data: null, error: updateError });
              profileEmail = state.payload.email;
              return Promise.resolve({ data: { id: userId }, error: null });
            }
            return Promise.resolve({ data: { email: profileEmail }, error: null });
          },
        };
        return query;
      },
    }),
  };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const route = require(path.join(__dirname, "route.ts"));
Module._load = originalLoad;

function request(query) {
  const url = new URL(`http://localhost/auth/callback${query}`);
  return { url: url.toString(), nextUrl: url };
}

test("email-change OTP synchronizes only the verified authenticated profile", async () => {
  profileEmail = "old@example.com";
  userEmail = "updated@example.com";
  confirmedAt = "2026-12-10T12:00:00Z";
  updateError = null;
  calls = [];
  const response = await route.GET(request("?token_hash=fixture&type=email_change&next=%2Fglobal-accounts"));
  assert.equal(response.status, 307);
  assert.equal(new URL(response.headers.get("location")).pathname, "/global-accounts");
  assert.equal(calls.find((call) => call.verifyType)?.verifyType, "email_change");
  const update = calls.find((call) => call.payload);
  assert.deepEqual(update.payload, { email: userEmail });
  assert.ok(update.filters.some(([column, value]) => column === "id" && value === userId));
});

test("profile sync failure is explicit and retains a same-origin account destination", async () => {
  profileEmail = "old@example.com";
  updateError = { message: "private database detail" };
  calls = [];
  const response = await route.GET(request("?token_hash=fixture&type=email_change&next=%2Fglobal-accounts"));
  const destination = new URL(response.headers.get("location"));
  assert.equal(destination.pathname, "/global-accounts");
  assert.equal(destination.searchParams.get("error"), "profile-email-sync-failed");
  assert.ok(!destination.href.includes("private database detail"));
  updateError = null;
});

test("callback rejects external next paths", async () => {
  profileEmail = "updated@example.com";
  calls = [];
  const response = await route.GET(request("?code=fixture&next=https%3A%2F%2Fexample.com"));
  assert.equal(new URL(response.headers.get("location")).pathname, "/login");
});
