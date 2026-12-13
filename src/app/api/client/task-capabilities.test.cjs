/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const otherWorkspace = "39c6786d-9b20-438f-8e64-a079682a0648";
const actor = "0b111111-1111-4111-8111-111111111111";
const taskId = "0b222222-2222-4222-8222-222222222222";
let role = "client_user";
let taskAssignee = actor;
let calls = [];
const taskRow = {
  id: taskId,
  created_by: "0b333333-3333-4333-8333-333333333333",
  assigned_to: actor,
  requires_completion_evidence: true,
  voice_note_path: `${workspace}/voice/recording`,
  voice_note_name: "task-voice-note.webm",
  voice_note_content_type: "audio/webm",
};

function makeAdmin() {
  const client = {
    from(table) {
      const state = { table, filters: [] };
      const query = {
        select(columns) { state.columns = columns; return query; },
        eq(column, value) { state.filters.push([column, value]); return query; },
        in(column, value) { state.filters.push([column, value]); return query; },
        is(column, value) { state.filters.push([column, value]); return query; },
        order(column, options) { state.order = [column, options]; return query; },
        limit(value) { state.limit = value; return query; },
        update(payload) { state.payload = payload; return query; },
        upsert(payload, options) { state.payload = payload; state.upsertOptions = options; return query; },
        maybeSingle() {
          calls.push(state);
          if (table === "organisation_tasks") {
            return Promise.resolve({
              data: { ...taskRow, assigned_to: taskAssignee },
              error: null,
            });
          }
          if (table === "organisation_task_reminder_preferences" && state.payload) {
            return Promise.resolve({ data: state.payload, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then(resolve, reject) {
          calls.push(state);
          const data = table === "organisation_task_proof_submissions"
            ? []
            : table === "organisation_task_proof_files"
              ? []
              : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name, args) {
      calls.push({ rpc: name, args });
      return {
        data: name === "respond_to_organisation_task_reminder"
          ? [{ id: args.target_notification_id, read_at: "2026-12-09T12:00:00Z", reminder_action: "pending" }]
          : name === "set_organisation_task_reminders"
            ? true
            : null,
        error: null,
      };
    },
    storage: {
      from() {
        return {
          upload: async () => ({ error: null }),
          remove: async () => ({ error: null }),
          download: async () => ({
            data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: "audio/webm" }),
            error: null,
          }),
        };
      },
    },
  };
  return client;
}

const originalLoad = Module._load;
const previousFlag = process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
const previousLifecycleFlag = process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED;
process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "true";
process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED = "true";
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/clientWorkApi") return {
    authorizeClientWork: async (request, body, options = {}) => {
      const selected = new URL(request.url).searchParams.get("workspace") ??
        body?.workspace;
      if (selected !== workspace) {
        return { response: NextResponse.json({ error: "workspace denied" }, { status: 403 }) };
      }
      if (options.managerOnly && role !== "client_administrator") {
        return { response: NextResponse.json({ error: "manager required" }, { status: 403 }) };
      }
      return {
        context: {
          access: { userId: actor },
          membership: { organisationId: workspace, role },
          admin: makeAdmin(),
        },
      };
    },
    isUuid: (value) => typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
    isValidTimeZone: (value) => typeof value === "string" &&
      value === "Africa/Johannesburg",
  };
  if (request === "@/lib/admin/authorization") return {
    requireSameOrigin: () => null,
  };
  if (request === "@/lib/taskAttachmentValidation") return {
    MAX_TASK_PROOF_FILES: 5,
    MAX_TASK_PROOF_FILE_BYTES: 10 * 1024 * 1024,
    MAX_TASK_PROOF_TOTAL_BYTES: 25 * 1024 * 1024,
    sanitizeTaskFileName: (name) => name,
    validateTaskEvidenceFile: () => null,
    validateTaskVoiceFile: () => null,
  };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const proofRoute = require(path.join(__dirname, "tasks", "proof", "route.ts"));
const voiceRoute = require(path.join(__dirname, "tasks", "[taskId]", "voice", "route.ts"));
const brandingRoute = require(path.join(__dirname, "branding", "route.ts"));
const taskNotificationsRoute = require(path.join(__dirname, "task-notifications", "route.ts"));
const taskRemindersRoute = require(path.join(__dirname, "task-reminders", "route.ts"));
Module._load = originalLoad;
if (previousFlag === undefined) delete process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
else process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = previousFlag;
if (previousLifecycleFlag === undefined) delete process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED;
else process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED = previousLifecycleFlag;

function getRequest(selectedWorkspace = workspace) {
  return new Request(
    `http://localhost/api/client/tasks/proof?workspace=${selectedWorkspace}&taskId=${taskId}`,
  );
}

test("Member proof history is returned only for the exact authorized Workspace and assignee", async () => {
  role = "client_user";
  taskAssignee = actor;
  calls = [];
  const response = await proofRoute.GET(getRequest());
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).submissions, []);
  assert.ok(calls.some((call) =>
    call.table === "organisation_tasks" &&
    call.filters.some(([column, value]) => column === "organisation_id" && value === workspace),
  ));

  taskAssignee = "0b444444-4444-4444-8444-444444444444";
  calls = [];
  assert.equal((await proofRoute.GET(getRequest())).status, 403);
  assert.equal(calls.some((call) => call.table === "organisation_task_proof_submissions"), false);
});

test("proof review is manager-only and cross-Workspace requests fail closed", async () => {
  role = "client_user";
  const body = JSON.stringify({
    taskId,
    submissionId: "0b555555-5555-4555-8555-555555555555",
    decision: "approved",
  });
  const memberReview = new Request(
    `http://localhost/api/client/tasks/proof?workspace=${workspace}`,
    { method: "PATCH", headers: { "content-type": "application/json" }, body },
  );
  calls = [];
  assert.equal((await proofRoute.PATCH(memberReview)).status, 403);
  assert.equal(calls.some((call) => call.rpc), false);

  role = "client_administrator";
  const crossWorkspace = new Request(
    `http://localhost/api/client/tasks/proof?workspace=${otherWorkspace}&taskId=${taskId}`,
  );
  assert.equal((await proofRoute.GET(crossWorkspace)).status, 403);
});

test("Managers cannot submit Member evidence through the upload endpoint", async () => {
  role = "client_administrator";
  const request = new Request(
    `http://localhost/api/client/tasks/proof?workspace=${workspace}`,
    { method: "POST" },
  );
  assert.equal((await proofRoute.POST(request)).status, 403);
});

test("Voice-note playback streams only to the assigned Member or task Manager", async () => {
  role = "client_user";
  taskAssignee = actor;
  const request = new Request(
    `http://localhost/api/client/tasks/${taskId}/voice?workspace=${workspace}`,
  );
  const authorized = await voiceRoute.GET(request, { params: Promise.resolve({ taskId }) });
  assert.equal(authorized.status, 200);
  assert.equal(authorized.headers.get("content-type"), "audio/webm");
  assert.equal(authorized.headers.get("cache-control"), "private, no-store");

  taskAssignee = "0b444444-4444-4444-8444-444444444444";
  const unauthorized = await voiceRoute.GET(request, { params: Promise.resolve({ taskId }) });
  assert.equal(unauthorized.status, 403);
});

test("Only a Workspace Manager can change branding and invalid colours fail validation", async () => {
  const request = new Request(
    `http://localhost/api/client/branding?workspace=${workspace}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ primaryColor: "#fff" }),
    },
  );
  role = "client_user";
  assert.equal((await brandingRoute.PATCH(request.clone())).status, 403);
  role = "client_administrator";
  calls = [];
  assert.equal((await brandingRoute.PATCH(request)).status, 400);
  assert.equal(calls.length, 0);
});

test("Task notification reads remain recipient- and Workspace-scoped", async () => {
  role = "client_user";
  taskAssignee = actor;
  calls = [];
  const response = await taskNotificationsRoute.GET(
    new Request(`http://localhost/api/client/task-notifications?workspace=${workspace}`),
  );
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).notifications, []);
  const query = calls.find((call) =>
    call.table === "organisation_task_notifications",
  );
  assert.ok(query.filters.some(([column, value]) =>
    column === "organisation_id" && value === workspace,
  ));
  assert.ok(query.filters.some(([column, value]) =>
    column === "recipient_id" && value === actor,
  ));
  assert.equal((await taskNotificationsRoute.GET(
    new Request(`http://localhost/api/client/task-notifications?workspace=${otherWorkspace}`),
  )).status, 403);
  calls = [];
  const opened = await taskNotificationsRoute.PATCH(new Request(
    `http://localhost/api/client/task-notifications?workspace=${workspace}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notificationId: taskId, action: "open" }),
    },
  ));
  assert.equal(opened.status, 200);
  assert.equal(calls.find((call) => call.rpc)?.rpc, "respond_to_organisation_task_reminder");
  assert.equal(calls.find((call) => call.rpc)?.args.target_actor_id, actor);
  assert.equal(calls.find((call) => call.rpc)?.args.requested_action, "open");
  calls = [];
  const visibleRead = await taskNotificationsRoute.PATCH(new Request(
    `http://localhost/api/client/task-notifications?workspace=${workspace}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "read_visible", notificationIds: [taskId] }),
    },
  ));
  assert.equal(visibleRead.status, 200);
  const bulkUpdate = calls.find((call) => call.table === "organisation_task_notifications");
  assert.ok(!Number.isNaN(Date.parse(bulkUpdate.payload.read_at)));
  assert.ok(bulkUpdate.filters.some(([column, value]) => column === "organisation_id" && value === workspace));
  assert.ok(bulkUpdate.filters.some(([column, value]) => column === "recipient_id" && value === actor));
  assert.ok(bulkUpdate.filters.some(([column, value]) => column === "id" && value[0] === taskId));
  assert.equal(calls.some((call) => call.rpc), false);
  calls = [];
  const invalidVisibleRead = await taskNotificationsRoute.PATCH(new Request(
    `http://localhost/api/client/task-notifications?workspace=${workspace}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "read_visible", notificationIds: ["not-a-uuid"] }),
    },
  ));
  assert.equal(invalidVisibleRead.status, 400);
  assert.equal(calls.length, 0);
  for (const snoozeMinutes of [15, 60, 300]) {
    calls = [];
    const snoozed = await taskNotificationsRoute.PATCH(new Request(
      `http://localhost/api/client/task-notifications?workspace=${workspace}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ notificationId: taskId, action: "snooze", snoozeMinutes }),
      },
    ));
    assert.equal(snoozed.status, 200);
    assert.equal(calls.find((call) => call.rpc)?.args.requested_snooze_minutes, snoozeMinutes);
  }
  calls = [];
  assert.equal((await taskNotificationsRoute.PATCH(new Request(
    `http://localhost/api/client/task-notifications?workspace=${workspace}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notificationId: taskId, action: "snooze", snoozeMinutes: 1440 }),
    },
  ))).status, 400);
  assert.equal(calls.some((call) => call.rpc), false);
  calls = [];
  const reenabled = await taskNotificationsRoute.PATCH(new Request(
    `http://localhost/api/client/task-notifications?workspace=${workspace}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "reenable", taskId }),
    },
  ));
  assert.equal(reenabled.status, 200);
  assert.equal(calls.find((call) => call.rpc)?.rpc, "set_organisation_task_reminders");
  assert.equal(calls.find((call) => call.rpc)?.args.target_recipient_id, actor);
});

test("Reminder settings reject cross-Workspace access and invalid times", async () => {
  role = "client_user";
  assert.equal((await taskRemindersRoute.GET(
    new Request(`http://localhost/api/client/task-reminders?workspace=${otherWorkspace}`),
  )).status, 403);
  const response = await taskRemindersRoute.PATCH(new Request(
    `http://localhost/api/client/task-reminders?workspace=${workspace}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        remindersEnabled: true,
        overdueEnabled: true,
        reminderTime: "25:90",
        timezone: "Africa/Johannesburg",
        quietHoursEnabled: true,
        quietHoursStart: "22:00",
        quietHoursEnd: "07:00",
      }),
    },
  ));
  assert.equal(response.status, 400);
  const saved = await taskRemindersRoute.PATCH(new Request(
    `http://localhost/api/client/task-reminders?workspace=${workspace}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        remindersEnabled: true,
        overdueEnabled: false,
        reminderTime: "08:30",
        timezone: "Africa/Johannesburg",
        quietHoursEnabled: true,
        quietHoursStart: "22:00",
        quietHoursEnd: "07:00",
      }),
    },
  ));
  assert.equal(saved.status, 200);
  const savedPreferences = calls.find((call) =>
    call.table === "organisation_task_reminder_preferences" && call.payload,
  );
  assert.equal(savedPreferences.payload.quiet_hours_start, "22:00");
  assert.equal(savedPreferences.payload.user_id, actor);
});

test("Reminder lifecycle migration records the priority, quiet-hour and history contracts", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "../../../../supabase/migrations/20261209132000_task_reminder_lifecycle.sql"),
    "utf8",
  );
  assert.match(migration, /WHEN 'high' THEN 5[\s\S]*WHEN 'medium' THEN 60[\s\S]*ELSE 300/);
  assert.match(migration, /quiet_hours_enabled/);
  assert.match(migration, /SKIP LOCKED/);
  assert.match(migration, /UNIQUE \(organisation_id, task_id, recipient_id, event_key\)/);
  assert.match(migration, /waiting_for_action_at IS NULL/);
  assert.match(migration, /reminder_opened_at/);
  assert.match(migration, /reminder_snooze_minutes/);
  assert.match(migration, /CREATE TABLE public\.organisation_task_reminder_events/);
  assert.match(migration, /'first_notification', 'repeat_notification', 'opened'/);
  assert.match(migration, /NEW\.status IN \('completed', 'rejected', 'cancelled'\)/);
  assert.match(migration, /set_organisation_task_reminders/);
  assert.match(migration, /task\.status NOT IN \('completed', 'rejected', 'cancelled'\)/);
});
