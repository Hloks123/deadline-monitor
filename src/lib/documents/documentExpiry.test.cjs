/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) request = `${path.resolve(__dirname, "..", "..", request.slice(2))}.ts`;
  return resolveFilename.call(this, request, parent, isMain, options);
};
require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
};
const { getDocumentExpiry } = require("./documentExpiry.ts");
const warnings = [90, 60, 30, 7];

test("expiry boundaries and thresholds use business dates", () => {
  assert.equal(getDocumentExpiry("2026-03-09", "2026-03-10", warnings, "none").status, "expired");
  assert.equal(getDocumentExpiry("2026-03-10", "2026-03-10", warnings, "none").warningDays, 7);
  assert.equal(getDocumentExpiry("2026-03-17", "2026-03-10", warnings, "none").warningDays, 7);
  assert.equal(getDocumentExpiry("2026-03-18", "2026-03-10", warnings, "none").warningDays, 30);
  assert.equal(getDocumentExpiry("2026-06-09", "2026-03-10", warnings, "none").status, "current");
});

test("missing expiry is explicit and renewal never hides expiration", () => {
  assert.deepEqual(getDocumentExpiry(null, "2026-03-10", warnings, "pending"), {
    status: "no_expiry", warningDays: null, reviewNeeded: true, renewal: "pending",
  });
  assert.equal(getDocumentExpiry("2026-03-09", "2026-03-10", warnings, "renewed").status, "expired");
});

test("invalid dates and thresholds fail explicitly", () => {
  assert.throws(() => getDocumentExpiry("2026-02-30", "2026-03-10", warnings, "none"));
  assert.throws(() => getDocumentExpiry(null, "bad", warnings, "none"));
  assert.throws(() => getDocumentExpiry(null, "2026-03-10", [-1], "none"));
});
