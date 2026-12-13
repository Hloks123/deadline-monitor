/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;

function loadRoute(relativePath, state) {
  Module._load = function (request, parent, isMain) {
    if (request === "@/lib/supabase/admin") {
      return {
        createAdminClient: () => state.adminAvailable ? {
          rpc: async (name, args) => {
            state.rpcCalls.push([name, args]);
            return state.rpcResult;
          },
        } : null,
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  require.extensions[".ts"] = (module, filename) => module._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    filename,
  );
  const loaded = require(path.join(__dirname, relativePath));
  Module._load = originalLoad;
  return loaded;
}

const taskState = {
  adminAvailable: true,
  rpcCalls: [],
  rpcResult: { data: 3, error: null },
};
const personalState = {
  adminAvailable: true,
  rpcCalls: [],
  rpcResult: { data: 2, error: null },
};

const originalTaskFlag = process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
const originalPersonalFlag = process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED;
const originalTaskSecret = process.env.TASK_REMINDERS_CRON_SECRET;
process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "true";
process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED = "true";
process.env.TASK_REMINDERS_CRON_SECRET = "test-only-task-secret";

const taskRoute = loadRoute("task-reminders/route.ts", taskState);
const personalRoute = loadRoute("personal-task-reminders/route.ts", personalState);

test("task reminder cron rejects missing authorization", async () => {
  taskState.rpcCalls = [];
  const response = await taskRoute.POST(new Request("http://localhost/api/cron/task-reminders"));
  assert.equal(response.status, 401);
  assert.equal(taskState.rpcCalls.length, 0);
});

test("task reminder cron uses the server processor and protected secret", async () => {
  taskState.rpcCalls = [];
  const response = await taskRoute.POST(new Request("http://localhost/api/cron/task-reminders", {
    headers: { authorization: "Bearer test-only-task-secret" },
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).processed, 3);
  assert.deepEqual(taskState.rpcCalls, [
    ["process_organisation_task_reminders", { target_at: taskState.rpcCalls[0][1].target_at }],
  ]);
});

test("task reminder processor errors stay generic", async () => {
  taskState.rpcResult = { data: null, error: { message: "private SQL detail" } };
  const response = await taskRoute.POST(new Request("http://localhost/api/cron/task-reminders", {
    headers: { authorization: "Bearer test-only-task-secret" },
  }));
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /private SQL detail/);
  taskState.rpcResult = { data: 3, error: null };
});

test("personal reminder cron rejects missing authorization", async () => {
  personalState.rpcCalls = [];
  const response = await personalRoute.POST(new Request("http://localhost/api/cron/personal-task-reminders"));
  assert.equal(response.status, 401);
  assert.equal(personalState.rpcCalls.length, 0);
});

test("personal reminder cron invokes its idempotent server processor", async () => {
  personalState.rpcCalls = [];
  const response = await personalRoute.POST(new Request("http://localhost/api/cron/personal-task-reminders", {
    headers: { authorization: "Bearer test-only-task-secret" },
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).processed, 2);
  assert.deepEqual(personalState.rpcCalls, [
    ["process_organisation_personal_reminders", { target_at: personalState.rpcCalls[0][1].target_at }],
  ]);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("personal reminder processor errors stay generic", async () => {
  personalState.rpcResult = { data: null, error: { message: "private SQL detail" } };
  const response = await personalRoute.POST(new Request("http://localhost/api/cron/personal-task-reminders", {
    headers: { authorization: "Bearer test-only-task-secret" },
  }));
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /private SQL detail/);
  personalState.rpcResult = { data: 2, error: null };
});

test.after(() => {
  if (originalTaskFlag === undefined) delete process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
  else process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = originalTaskFlag;
  if (originalPersonalFlag === undefined) delete process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED;
  else process.env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED = originalPersonalFlag;
  if (originalTaskSecret === undefined) delete process.env.TASK_REMINDERS_CRON_SECRET;
  else process.env.TASK_REMINDERS_CRON_SECRET = originalTaskSecret;
  Module._load = originalLoad;
});
