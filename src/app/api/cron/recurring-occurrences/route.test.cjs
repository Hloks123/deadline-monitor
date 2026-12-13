/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

let rpcCalls = [];
let rpcResult = { data: 4, error: null };
let adminAvailable = true;
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/supabase/admin") {
    return {
      createAdminClient: () => adminAvailable ? {
        rpc: async (...args) => {
          rpcCalls.push(args);
          return rpcResult;
        },
      } : null,
    };
  }
  return original.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const { POST } = require(path.join(__dirname, "route.ts"));
Module._load = original;

const originalFlag = process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED;
const originalSecret = process.env.RECURRING_TASKS_CRON_SECRET;
process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = "true";
process.env.RECURRING_TASKS_CRON_SECRET = "test-only-recurring-secret";

test("recurrence cron rejects requests without its secret", async () => {
  rpcCalls = [];
  const response = await POST(new Request("http://localhost/api/cron/recurring-occurrences", {
    method: "POST",
  }));
  assert.equal(response.status, 401);
  assert.equal(rpcCalls.length, 0);
});

test("authorized recurrence processing calls only the server-side generation RPC", async () => {
  rpcCalls = [];
  const response = await POST(new Request("http://localhost/api/cron/recurring-occurrences", {
    method: "POST",
    headers: { authorization: "Bearer test-only-recurring-secret" },
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).generated, 4);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0][0], "generate_organisation_task_occurrences");
  assert.equal(Object.keys(rpcCalls[0][1]).join(","), "target_at");
});

test("recurrence processing errors stay generic and do not expose SQL details", async () => {
  rpcResult = { data: null, error: { message: "private database detail" } };
  const response = await POST(new Request("http://localhost/api/cron/recurring-occurrences", {
    method: "POST",
    headers: { authorization: "Bearer test-only-recurring-secret" },
  }));
  assert.equal(response.status, 500);
  assert.doesNotMatch((await response.text()), /private database detail/);
  rpcResult = { data: 4, error: null };
});

test.after(() => {
  if (originalFlag === undefined) delete process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED;
  else process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = originalFlag;
  if (originalSecret === undefined) delete process.env.RECURRING_TASKS_CRON_SECRET;
  else process.env.RECURRING_TASKS_CRON_SECRET = originalSecret;
});
