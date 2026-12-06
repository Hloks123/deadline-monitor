/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
};
const { captureDropSources, collectDroppedFiles } = require("./dropFiles.ts");

function fileEntry(name) {
  return { name, isFile: true, isDirectory: false, file: (resolve) => resolve(new File(["fictional"], name)) };
}
function directory(name, batches) {
  return {
    name, isFile: false, isDirectory: true,
    createReader: () => ({ readEntries: (resolve) => resolve(batches.shift() ?? []) }),
  };
}

test("collects file and nested folder drops across directory batches", async () => {
  const entry = directory("Finance", [[fileEntry("a.txt")], [directory("Tax", [[fileEntry("b.txt")]])]]);
  const files = await collectDroppedFiles([
    { entry, file: null },
    { entry: null, file: new File(["fictional"], "c.txt") },
  ]);
  assert.deepEqual(files.map((item) => item.relativePath), ["Finance/a.txt", "Finance/Tax/b.txt", ""]);
});

test("ignores text paste and surfaces unreadable or oversized drops", async () => {
  const sources = captureDropSources([{ kind: "string" }, { kind: "file", getAsFile: () => null, webkitGetAsEntry: () => null }]);
  assert.equal(sources.length, 1);
  await assert.rejects(collectDroppedFiles(sources), /could not be read/);
  await assert.rejects(collectDroppedFiles([{ entry: directory("Empty", []), file: null }]), /No files/);
  await assert.rejects(collectDroppedFiles([{ entry: null, file: new File(["a"], "a.txt") }, { entry: null, file: new File(["b"], "b.txt") }], 1), /at most 1/);
});
