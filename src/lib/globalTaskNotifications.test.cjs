/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) request = path.resolve(__dirname, "..", request.slice(2));
  return resolveFilename.call(this, request, parent, isMain, options);
};
require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
};

const {
  getReminderCategory,
  isGlobalTaskNotificationUnread,
  isGlobalTaskNotificationResponse,
} = require("./globalTaskNotifications.ts");

function notification(overrides = {}) {
  return {
    id: "notification-id",
    organisation_id: "workspace-id",
    workspace_name: "Workspace",
    task_id: "task-id",
    kind: "task_reminder",
    title: "Reminder",
    message: "Task is due.",
    created_at: "2026-03-10T09:00:00.000Z",
    read_at: null,
    reminder_action: "none",
    reminder_action_at: null,
    reminder_opened_at: null,
    reminder_snooze_minutes: null,
    delivery_status: null,
    delivery_attempts: null,
    task_title: "Fictional task",
    task_due_date: "2026-03-11",
    task_status: "accepted",
    ...overrides,
  };
}

test("global reminder response validates required workspace and notification fields", () => {
  assert.equal(isGlobalTaskNotificationResponse({
    userId: "user-id",
    notifications: [notification()],
    complete: true,
    failedWorkspaces: [],
  }), true);
  assert.equal(isGlobalTaskNotificationResponse({
    userId: "",
    notifications: [notification()],
    complete: true,
    failedWorkspaces: [],
  }), false);
  assert.equal(isGlobalTaskNotificationResponse({
    userId: "user-id",
    notifications: [{ ...notification(), organisation_id: undefined }],
    complete: true,
    failedWorkspaces: [],
  }), false);
  assert.equal(isGlobalTaskNotificationResponse({
    userId: "user-id",
    notifications: [notification()],
    complete: true,
    failedWorkspaces: [{ workspaceId: "workspace-id", workspaceName: 5 }],
  }), false);
});

test("reminder categories distinguish overdue, upcoming, opened, snoozed and stopped states", () => {
  assert.equal(getReminderCategory(notification({ task_due_date: "2026-03-09" }), "2026-03-10"), "overdue");
  assert.equal(getReminderCategory(notification(), "2026-03-10"), "upcoming");
  assert.equal(getReminderCategory(notification({ read_at: "2026-03-10T10:00:00Z" })), "opened");
  assert.equal(getReminderCategory(notification({ reminder_action: "snoozed" })), "snoozed");
  assert.equal(getReminderCategory(notification({ reminder_action: "stopped" })), "stopped");
  assert.equal(getReminderCategory(notification({ task_status: "completed", task_due_date: "2026-03-09" }), "2026-03-10"), "history");
});

test("archived notifications are excluded from the unread count", () => {
  assert.equal(isGlobalTaskNotificationUnread(notification()), true);
  assert.equal(isGlobalTaskNotificationUnread(notification({ read_at: "2026-03-10T10:00:00Z" })), false);
  assert.equal(isGlobalTaskNotificationUnread(notification({ archived_at: "2026-03-10T10:00:00Z" })), false);
});
