import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(
  "scripts/development/reminder-scheduler.mjs",
  "utf8"
);

test("scheduler is disabled without explicit activation", () => {
  assert.match(source, /DM_ENABLE_REMINDER_SCHEDULER/);
  assert.match(source, /!== "YES"/);
});

test("scheduler rejects non-local servers", () => {
  assert.match(source, /127\.0\.0\.1/);
  assert.match(source, /localhost/);
  assert.match(source, /Only a local Development server is permitted/);
});

test("scheduler prevents overlapping runs", () => {
  assert.match(source, /if \(processing \|\| stopping\) return/);
});

test("scheduler handles shutdown", () => {
  assert.match(source, /SIGINT/);
  assert.match(source, /SIGTERM/);
  assert.match(source, /clearInterval/);
});

test("scheduler invokes reminder and recurring routes using POST", () => {
  assert.match(source, /\/api\/cron\/task-reminders/);
  assert.match(source, /\/api\/cron\/personal-task-reminders/);
  assert.match(source, /\/api\/cron\/recurring-occurrences/);
  assert.match(source, /method: "POST"/);
});

test("scheduler applies request timeouts", () => {
  assert.match(source, /AbortController/);
  assert.match(source, /controller\.abort\(\)/);
});

test("scheduler uses separate recurring and reminder secrets", () => {
  assert.match(source, /RECURRING_TASKS_CRON_SECRET/);
  assert.match(source, /TASK_REMINDERS_CRON_SECRET/);
  assert.doesNotMatch(source, /console\.log\(\s*(?:secret|cronSecret|recurringSecret)/);
});

test("scheduler exposes a sixty-second execution interval", () => {
  assert.match(source, /const intervalMs = 60_000/);
  assert.match(source, /setInterval/);
});

test("scheduler stops processing after endpoint failure", () => {
  assert.match(source, /if \(!response\.ok\)/);
  assert.match(source, /stopping = true/);
});
