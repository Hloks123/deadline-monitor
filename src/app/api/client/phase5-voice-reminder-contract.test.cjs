/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = (path) => fs.readFileSync(path, "utf8");
const root = "src/app/api/client/tasks/[taskId]/voice-notes/";
const single = read(root + "[noteId]/route.ts");
const list = read(root + "route.ts");
const migration = read("supabase/migrations/20261210190000_task_voice_notes.sql");
const reminder = read("supabase/migrations/20261210201000_personal_reminder_delivery.sql");
test("deleted recordings are excluded from task lists", () => {
  assert.match(list, /\.is\("deleted_at", null\)/);
});
test("deleted recordings cannot be played", () => {
  assert.match(single, /if \(result\.note\.deleted_at\)/);
});
test("creator and workspace are checked before deletion", () => {
  assert.match(single, /result\.note\.created_by !== access\.userId/);
  assert.match(single, /\.eq\("organisation_id", membership\.organisationId\)/);
});
test("deleted recording remains available to authorized cleanup retry", () => {
  assert.match(single, /file_name,deleted_at/);
  assert.match(single, /result\.note\.deleted_at \?\? new Date/);
  assert.match(single, /Metadata cleanup requires retry/);
});
test("voice deletion state is in the pending migration", () => {
  assert.match(migration, /deleted_at timestamptz/);
});
test("voice-note query failures log only a sanitized source and code", () => {
  assert.match(list, /source: "voice-note metadata"/);
  assert.match(list, /code: \/\^\[A-Z0-9\]\{5\}\$\/\.test\(error\.code\) \? error\.code : "unknown"/);
  assert.doesNotMatch(list, /message:\s*error\.message/);
});
test("personal reminder history survives soft deletion", () => {
  assert.match(reminder, /reminder_id uuid NOT NULL REFERENCES public\.organisation_personal_task_reminders\(id\) ON DELETE RESTRICT/);
});
