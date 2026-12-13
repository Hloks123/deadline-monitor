/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) request = path.resolve(__dirname, "..", request.slice(2));
  return originalResolve.call(this, request, parent, isMain, options);
};
require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
};

const {
  defaultPersonalSettings,
  readPersonalSettings,
  writePersonalSettings,
} = require("./globalSettingsStore.ts");

function storage() {
  const entries = new Map();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  };
}

test("personal preferences persist separately by authenticated user", () => {
  const store = storage();
  const saved = {
    notificationSound: true,
    timezone: "Europe/London",
    compactDisplay: true,
  };
  writePersonalSettings(store, "user-a", saved);
  assert.deepEqual(readPersonalSettings(store, "user-a"), saved);
  assert.deepEqual(readPersonalSettings(store, "user-b"), defaultPersonalSettings);
});

test("invalid saved settings and timezones are rejected rather than silently accepted", () => {
  const store = storage();
  store.setItem("deadline-monitor:global-settings:user-a", "{invalid");
  assert.throws(() => readPersonalSettings(store, "user-a"), /preferences are invalid/);
  assert.throws(() => writePersonalSettings(store, "user-a", {
    notificationSound: false,
    timezone: "not-a-timezone",
    compactDisplay: false,
  }), /valid personal preferences/);
});
