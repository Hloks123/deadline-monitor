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
const folderId = "0b444444-4444-4444-8444-444444444444";
let denied = false;
let writes = [];
let uploads = [];
let activity = [];
let responsibleUsersValid = true;
let responsibleUsersUnavailable = false;

function makeAdmin() {
  return {
    from(table) {
      const state = { table, payload: null, filters: [] };
      const query = {
        insert(payload) { state.payload = payload; writes.push(state); return query; },
        update(payload) { state.payload = payload; writes.push(state); return query; },
        select() { return query; },
        eq(column, value) { state.filters.push([column, value]); return query; },
        is(column, value) { state.filters.push([column, value]); return query; },
        single: async () => ({ data: { id: "0b333333-3333-4333-8333-333333333333", ...state.payload }, error: null }),
        maybeSingle: async () => ({
          data: state.table === "workspace_document_versions"
            ? { id: folderId, document_id: "0b666666-6666-4666-8666-666666666666" }
            : state.table === "workspace_documents"
              ? { id: "0b666666-6666-4666-8666-666666666666", folder_id: folderId, archived_at: null }
              : { id: folderId },
          error: null,
        }),
        then(resolve, reject) { return Promise.resolve({ error: null }).then(resolve, reject); },
      };
      return query;
    },
    storage: {
      from(bucket) {
        return {
          upload: async (path, body, options) => {
            uploads.push({ bucket, path, body, options });
            return { error: null };
          },
          remove: async () => ({ error: null }),
        };
      },
    },
  };
}

const context = {
  access: { userId: actor },
  membership: { organisationId: workspace, role: "client_user" },
  admin: makeAdmin(),
  task: {
    id: taskId,
    organisation_id: workspace,
    created_by: "0b555555-5555-4555-8555-555555555555",
    assigned_to: actor,
    requires_completion_evidence: true,
    due_date: "2027-01-01",
    priority: "medium",
    document_folder_id: folderId,
  },
  canEdit: false,
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/admin/authorization") return {
    isRecord: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    readJson: (request) => request.json(),
    requireSameOrigin: () => null,
  };
  if (request === "@/lib/taskWorkspaceServer") return {
    taskDocumentFoldersEnabled: true,
    authorizeTaskWorkspace: async (request) => {
      if (denied || new URL(request.url).searchParams.get("workspace") !== workspace) {
        return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
      }
      return { context };
    },
    areActiveTaskWorkspaceMembers: async () => ({
      valid: responsibleUsersValid,
      unavailable: responsibleUsersUnavailable,
    }),
    recordTaskActivity: async (_context, eventType, summary, details) => {
      activity.push({ eventType, summary, details });
      return null;
    },
  };
  if (request === "@/lib/clientWorkApi") return {
    isUuid: (value) => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
    isCalendarDate: (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value),
  };
  if (request === "@/lib/taskAttachmentValidation") return {
    MAX_TASK_PROOF_FILE_BYTES: 10 * 1024 * 1024,
    sanitizeTaskFileName: (name) => name,
    validateTaskEvidenceFile: (name, _type, bytes) =>
      bytes[0] === 0x25 ? { fileName: name, contentType: "application/pdf" } : null,
  };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const workspaceRoute = require("./[taskId]/workspace/route.ts");
const checklistItemRoute = require("./[taskId]/workspace/checklists/[itemId]/route.ts");
const attachmentsRoute = require("./[taskId]/workspace/attachments/route.ts");
Module._load = originalLoad;

function jsonRequest(path, body, method = "POST") {
  return new Request(`http://localhost${path}?workspace=${workspace}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("assigned Members can add persistent comments and activity", async () => {
  writes = [];
  activity = [];
  const response = await workspaceRoute.POST(
    jsonRequest(`/api/client/tasks/${taskId}/workspace`, { operation: "comment", comment: "Progress update" }),
    { params: Promise.resolve({ taskId }) },
  );
  assert.equal(response.status, 201);
  assert.equal(writes[0].table, "organisation_task_workspace_comments");
  assert.equal(writes[0].payload.author_id, actor);
  assert.equal(activity[0].eventType, "comment_added");
});

test("assigned Members can persist checklist changes and history", async () => {
  writes = [];
  activity = [];
  const response = await workspaceRoute.POST(
    jsonRequest(`/api/client/tasks/${taskId}/workspace`, { operation: "checklist_add", title: "Verify sample records" }),
    { params: Promise.resolve({ taskId }) },
  );
  assert.equal(response.status, 201);
  assert.equal(writes[0].table, "organisation_task_workspace_checklist_items");
  assert.equal(writes[0].payload.title, "Verify sample records");
  assert.equal(writes[0].payload.created_by, actor);
  assert.equal(activity[0].eventType, "checklist_changed");
});

test("enhanced checklist completion updates status, progress and completion timestamp together", async () => {
  const previousFlag = process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED;
  process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED = "true";
  writes = [];
  try {
    const response = await checklistItemRoute.PATCH(
      jsonRequest(`/api/client/tasks/${taskId}/workspace/checklists/${folderId}`, { status: "Completed" }, "PATCH"),
      { params: Promise.resolve({ taskId, itemId: folderId }) },
    );
    assert.equal(response.status, 200);
    assert.equal(writes[0].payload.status, "Completed");
    assert.equal(writes[0].payload.is_completed, true);
    assert.equal(writes[0].payload.progress_percent, 100);
    assert.equal(typeof writes[0].payload.completed_at, "string");
  } finally {
    if (previousFlag === undefined) delete process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED;
    else process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED = previousFlag;
  }
});

test("enhanced checklist assignees are rejected unless active Workspace membership is verified", async () => {
  const previousFlag = process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED;
  process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED = "true";
  writes = [];
  responsibleUsersValid = false;
  try {
    const response = await checklistItemRoute.PATCH(
      jsonRequest(`/api/client/tasks/${taskId}/workspace/checklists/${folderId}`, {
        responsiblePersonIds: [actor],
      }, "PATCH"),
      { params: Promise.resolve({ taskId, itemId: folderId }) },
    );
    assert.equal(response.status, 400);
    assert.equal(writes.length, 0);
  } finally {
    responsibleUsersValid = true;
    responsibleUsersUnavailable = false;
    if (previousFlag === undefined) delete process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED;
    else process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED = previousFlag;
  }
});

test("only the authorised task manager can set an active Workspace document folder", async () => {
  context.canEdit = true;
  writes = [];
  activity = [];
  const response = await workspaceRoute.PATCH(
    jsonRequest(`/api/client/tasks/${taskId}/workspace`, { action: "document_folder", folderId }, "PATCH"),
    { params: Promise.resolve({ taskId }) },
  );
  assert.equal(response.status, 200);
  const taskUpdate = writes.find((write) => write.table === "organisation_tasks");
  assert.equal(taskUpdate.payload.document_folder_id, folderId);
  assert.equal(taskUpdate.filters.some(([column, value]) => column === "organisation_id" && value === workspace), true);
  assert.equal(activity[0].eventType, "document_folder_changed");

  context.canEdit = false;
  writes = [];
  const deniedResponse = await workspaceRoute.PATCH(
    jsonRequest(`/api/client/tasks/${taskId}/workspace`, { action: "document_folder", folderId }, "PATCH"),
    { params: Promise.resolve({ taskId }) },
  );
  assert.equal(deniedResponse.status, 403);
  assert.equal(writes.length, 0);
});

test("task-folder uploads record activity only for documents in the designated Workspace folder", async () => {
  activity = [];
  const response = await workspaceRoute.POST(
    jsonRequest(`/api/client/tasks/${taskId}/workspace`, { operation: "folder_document_uploaded", versionId: folderId }),
    { params: Promise.resolve({ taskId }) },
  );
  assert.equal(response.status, 201);
  assert.equal(activity[0].eventType, "document_uploaded");
  assert.equal(activity[0].details.folderId, folderId);
});

test("cross-Workspace task writes are rejected before reaching persistence", async () => {
  denied = true;
  writes = [];
  const response = await workspaceRoute.POST(
    jsonRequest(`/api/client/tasks/${taskId}/workspace`, { operation: "comment", comment: "Should not save" }),
    { params: Promise.resolve({ taskId }) },
  );
  assert.equal(response.status, 403);
  assert.equal(writes.length, 0);
  denied = false;
  const otherRequest = new Request(`http://localhost/api/client/tasks/${taskId}/workspace?workspace=${otherWorkspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ operation: "comment", comment: "Wrong Workspace" }),
  });
  assert.equal((await workspaceRoute.POST(otherRequest, { params: Promise.resolve({ taskId }) })).status, 403);
  assert.equal(writes.length, 0);
});

test("optional task attachments upload independently of proof requirements", async () => {
  uploads = [];
  writes = [];
  const form = new FormData();
  form.append("file", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "instructions.pdf", { type: "application/pdf" }));
  const request = new Request(`http://localhost/api/client/tasks/${taskId}/workspace/attachments?workspace=${workspace}`, {
    method: "POST",
    body: form,
  });
  const response = await attachmentsRoute.POST(request, { params: Promise.resolve({ taskId }) });
  assert.equal(response.status, 201);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].bucket, "workspace-task-attachments");
  assert.match(uploads[0].path, new RegExp(`^${workspace}/${taskId}/attachments/`));
  assert.equal(writes[0].table, "organisation_task_workspace_attachments");
  assert.equal(writes[0].payload.storage_path, uploads[0].path);
  assert.equal(Object.hasOwn(writes[0].payload, "requires_completion_evidence"), false);
});

test("task workspace authorization enforces Workspace and creator/assignee scope", async () => {
  let currentRole = "client_user";
  let currentUser = actor;
  let currentTask = { ...context.task };
  const previousFlag = process.env.NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED;
  process.env.NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED = "true";
  const loader = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "server-only") return {};
    if (request === "@/lib/clientWorkApi") return {
      isUuid: (value) => typeof value === "string" && value === taskId,
      authorizeClientWork: async (request) => {
        if (new URL(request.url).searchParams.get("workspace") !== workspace) {
          return { response: NextResponse.json({ error: "workspace denied" }, { status: 403 }) };
        }
        return { context: {
          access: { userId: currentUser },
          membership: { organisationId: workspace, role: currentRole },
          admin: { from: () => {
            const query = { filters: [], select() { return query; }, eq(column, value) { query.filters.push([column, value]); return query; },
              maybeSingle: async () => ({ data: query.filters.some(([column, value]) => column === "id" && value === taskId) &&
                query.filters.some(([column, value]) => column === "organisation_id" && value === workspace) ? currentTask : null, error: null }) };
            return query;
          } },
          session: {},
        } };
      },
    };
    return loader.call(this, request, parent, isMain);
  };
  let authorizeTaskWorkspace;
  let areActiveTaskWorkspaceMembers;
  try {
    ({ authorizeTaskWorkspace, areActiveTaskWorkspaceMembers } = require(path.join(__dirname, "../../../../lib/taskWorkspaceServer.ts")));
  } finally {
    Module._load = loader;
    if (previousFlag === undefined) delete process.env.NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED;
    else process.env.NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED = previousFlag;
  }

  const request = new Request(`http://localhost/api/client/tasks/${taskId}/workspace?workspace=${workspace}`);
  currentRole = "client_user";
  currentUser = actor;
  let result = await authorizeTaskWorkspace(request, taskId);
  assert.equal("context" in result, true);
  if ("context" in result) assert.equal(result.context.canEdit, false);

  currentUser = "0b666666-6666-4666-8666-666666666666";
  result = await authorizeTaskWorkspace(request, taskId);
  assert.equal(result.response.status, 403);

  currentRole = "client_administrator";
  currentTask = { ...context.task, created_by: actor };
  currentUser = actor;
  result = await authorizeTaskWorkspace(request, taskId);
  assert.equal("context" in result, true);
  if ("context" in result) assert.equal(result.context.canEdit, true);

  currentUser = "0b777777-7777-4777-8777-777777777777";
  result = await authorizeTaskWorkspace(request, taskId);
  assert.equal(result.response.status, 403);
  const otherWorkspaceRequest = new Request(`http://localhost/api/client/tasks/${taskId}/workspace?workspace=${otherWorkspace}`);
  result = await authorizeTaskWorkspace(otherWorkspaceRequest, taskId);
  assert.equal(result.response.status, 403);

  const memberIds = [actor, "0b777777-7777-4777-8777-777777777777"];
  const membershipQueries = [];
  const memberAdmin = {
    from(table) {
      const filters = { table };
      const query = {
        select() { return query; },
        eq(column, value) { filters[column] = value; return query; },
        in(column, values) { filters[column] = values; return query; },
        then(resolve, reject) {
          membershipQueries.push(filters);
          const data = table === "organisation_memberships"
            ? memberIds.map((user_id) => ({ user_id }))
            : memberIds.map((id) => ({ id }));
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const assignedMembers = await areActiveTaskWorkspaceMembers({
    admin: memberAdmin,
    membership: { organisationId: workspace },
  }, memberIds);
  assert.deepEqual(assignedMembers, { valid: true, unavailable: false });
  assert.equal(membershipQueries[0].organisation_id, workspace);
  assert.equal(membershipQueries[0].active, true);
  assert.deepEqual(membershipQueries[0].role, ["client_administrator", "client_user"]);
});
