/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText,
  filename,
);

const apiModule = require("./serverBackedMyWorkApi.ts");
const workspace = "65648708-cf21-4de2-855f-814256f58e88";

function response(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status });
}

test("server-backed My Work remains disabled unless explicitly enabled", () => {
  const previous = process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED;
  delete process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED;
  assert.equal(apiModule.isServerBackedMyWorkEnabled(), false);
  process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = "true";
  assert.equal(apiModule.isServerBackedMyWorkEnabled(), true);
  process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = "1";
  assert.equal(apiModule.isServerBackedMyWorkEnabled(), false);
  if (previous === undefined) delete process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED;
  else process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = previous;
});

test("all server-backed reads use the exact selected Workspace and validate tenant data", async () => {
  const calls = [];
  const api = apiModule.createServerBackedMyWorkApi(async (url, init) => {
    calls.push({ url, init });
    const pathName = new URL(url, "http://localhost").pathname;
    const key = pathName.endsWith("recurring-tasks") ? "tasks"
      : pathName.endsWith("task-occurrences") ? "occurrences"
        : pathName.endsWith("checklists/templates") ? "templates"
          : pathName.endsWith("checklists/runs") ? "runs"
            : pathName.endsWith("checklists/completions") ? "completions"
              : "people";
    return response({
      workspaceId: workspace,
      ...(key === "completions" ? { items: [], completions: [] } : { [key]: [] }),
    });
  });

  const result = await api.load(workspace);
  assert.deepEqual(result, apiModule.emptyServerBackedMyWorkData());
  assert.equal(calls.length, 6);
  for (const { url, init } of calls) {
    assert.equal(new URL(url, "http://localhost").searchParams.get("workspace"), workspace);
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "same-origin");
  }
});

test("Member occurrence payloads may omit Manager-only response fields", async () => {
  const api = apiModule.createServerBackedMyWorkApi(async (url) => {
    const pathName = new URL(url, "http://localhost").pathname;
    const key = pathName.endsWith("recurring-tasks") ? "tasks"
      : pathName.endsWith("task-occurrences") ? "occurrences"
        : pathName.endsWith("checklists/templates") ? "templates"
          : pathName.endsWith("checklists/runs") ? "runs"
            : pathName.endsWith("checklists/completions") ? "completions"
              : "people";
    const occurrence = {
      id: "occurrence-id",
      organisation_id: workspace,
      recurring_task_id: "task-id",
      scheduled_for: "2026-12-08",
      due_at: "2026-12-08T17:00:00.000Z",
      timezone: "Africa/Johannesburg",
      owner_responsible_person_id: null,
      status: "upcoming",
      started_at: null,
      completed_at: null,
      retry_count: 0,
      version: 1,
    };
    return response({
      workspaceId: workspace,
      ...(key === "completions"
        ? { items: [], completions: [] }
        : { [key]: key === "occurrences" ? [occurrence] : [] }),
    });
  });

  const result = await api.load(workspace);
  assert.equal(result.occurrences[0].id, "occurrence-id");
});

test("a tenant-mismatched response fails instead of displaying or substituting browser data", async () => {
  const otherWorkspace = "75648708-cf21-4de2-855f-814256f58e88";
  const api = apiModule.createServerBackedMyWorkApi(async (url) => {
    const pathName = new URL(url, "http://localhost").pathname;
    const key = pathName.endsWith("recurring-tasks") ? "tasks"
      : pathName.endsWith("task-occurrences") ? "occurrences"
        : pathName.endsWith("checklists/templates") ? "templates"
          : pathName.endsWith("checklists/runs") ? "runs"
            : pathName.endsWith("checklists/completions") ? "completions"
              : "people";
    const rows = key === "tasks"
      ? [{
        id: "task-id",
        organisation_id: otherWorkspace,
        name: "Other workspace task",
        description: "",
        linked_record_id: null,
        owner_responsible_person_id: null,
        priority: "medium",
        frequency: "monthly",
        weekdays: [],
        day_of_month: 1,
        recurrence_interval: null,
        recurrence_interval_unit: null,
        start_date: "2026-01-01",
        due_time: "17:00",
        timezone: "Africa/Johannesburg",
        requires_completion_evidence: false,
        requires_consultant_review: false,
        client_visible: true,
        client_can_skip: false,
        status: "active",
        version: 1,
      }]
      : [];
    return response({
      workspaceId: workspace,
      ...(key === "completions" ? { items: [], completions: [] } : { [key]: rows }),
    });
  });

  await assert.rejects(api.load(workspace), /invalid recurring task data/);
});

test("permission failures remain visible and missing Workspace context makes no request", async () => {
  let requestCount = 0;
  const api = apiModule.createServerBackedMyWorkApi(async () => {
    requestCount += 1;
    return response({ error: "permission denied" }, 403);
  });
  await assert.rejects(
    api.load(workspace),
    (error) => error.status === 403 &&
      error.message.includes("/api/client/recurring-tasks") &&
      error.message.includes("permission denied"),
  );
  assert.equal(requestCount, 6);

  requestCount = 0;
  await assert.rejects(api.load(""), /Select an authorised Workspace/);
  assert.equal(requestCount, 0);
});

test("mutations preserve the exact Workspace query and send versioned action data", async () => {
  let call;
  const api = apiModule.createServerBackedMyWorkApi(async (url, init) => {
    call = { url, init };
    return response({ workspaceId: workspace });
  });
  await api.updateOccurrence(workspace, {
    occurrenceId: "occurrence-id",
    expectedVersion: 4,
    action: "complete",
  });
  assert.equal(new URL(call.url, "http://localhost").searchParams.get("workspace"), workspace);
  assert.equal(call.init.method, "PATCH");
  assert.deepEqual(JSON.parse(call.init.body), {
    occurrenceId: "occurrence-id",
    expectedVersion: 4,
    action: "complete",
  });
});

test("checklist templates send sequential item positions required by the API", async () => {
  let call;
  const api = apiModule.createServerBackedMyWorkApi(async (url, init) => {
    call = { url, init };
    return response({ workspaceId: workspace });
  });

  await api.createChecklistTemplate(workspace, {
    name: "Test checklist",
    description: "Fictional test",
    items: [
      { title: "First", clientCanSkip: false, priority: "Medium" },
      { title: "Second", clientCanSkip: true, priority: "Low" },
    ],
  });

  assert.equal(new URL(call.url, "http://localhost").searchParams.get("workspace"), workspace);
  assert.deepEqual(JSON.parse(call.init.body), {
    name: "Test checklist",
    description: "Fictional test",
    items: [
      { title: "First", clientCanSkip: false, priority: "Medium", position: 0 },
      { title: "Second", clientCanSkip: true, priority: "Low", position: 1 },
    ],
  });
});
