/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const route = fs.readFileSync(
  "src/app/api/client/tasks/[taskId]/personal-reminders/[reminderId]/route.ts",
  "utf8"
);

test("personal reminder updates exclude deleted records", () => {
  assert.match(
    route,
    /\.neq\("status", "deleted"\)/
  );
});

test("personal reminder deletion uses soft deletion", () => {
  assert.match(
    route,
    /\.update\(\{\s*status:\s*"deleted"/
  );
  assert.doesNotMatch(route, /\.delete\(\)/);
});

test("personal reminder mutations remain user scoped", () => {
  assert.match(route, /\.eq\("user_id", access\.userId\)/);
});
