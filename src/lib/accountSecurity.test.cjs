/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const sourcePath = path.resolve(__dirname, "accountSecurity.ts");
const output = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const compiledModule = { exports: {} };
new Function("module", "exports", output)(compiledModule, compiledModule.exports);
const { normalizeAccountEmail } = compiledModule.exports;

test("email changes normalize and validate a single address", () => {
  assert.equal(normalizeAccountEmail("  New.User@Example.COM "), "new.user@example.com");
  assert.equal(normalizeAccountEmail("invalid"), null);
  assert.equal(normalizeAccountEmail("person@example"), null);
  assert.equal(normalizeAccountEmail("person @example.com"), null);
  assert.equal(normalizeAccountEmail(`${"a".repeat(310)}@example.com`), null);
});
