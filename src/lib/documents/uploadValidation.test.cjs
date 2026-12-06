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
const { validateDocumentFile, parseDocumentUploadInput } = require("./uploadValidation.ts");
const metadata = {
  folderId: null, documentId: null, responsibleId: null, displayName: "Example", category: "",
  issueDate: null, expiryDate: null, recordIds: [], allowDuplicate: false,
};
const id = "65648708-cf21-4de2-855f-814256f58e88";

test("validates file names, formats, and signatures", () => {
  assert.equal(validateDocumentFile("example.txt", Buffer.from("fictional")), "text/plain");
  assert.equal(validateDocumentFile("example.pdf", Buffer.from("%PDF-example")), "application/pdf");
  for (const name of ["../example.txt", "example.exe", "bad\u0000.txt", " example.txt"]) {
    assert.throws(() => validateDocumentFile(name, Buffer.from("fictional")));
  }
  assert.throws(() => validateDocumentFile("example.pdf", Buffer.from("not pdf")));
  assert.throws(() => validateDocumentFile("example.txt", Buffer.from([0xff])));
});

test("rejects invalid metadata, ownership identifiers and date ranges", () => {
  assert.equal(parseDocumentUploadInput({ ...metadata, folderId: "other" }), null);
  assert.equal(parseDocumentUploadInput({ ...metadata, issueDate: "2026-02-30" }), null);
  assert.equal(parseDocumentUploadInput({ ...metadata, issueDate: "2026-03-10", expiryDate: "2026-03-09" }), null);
  assert.equal(parseDocumentUploadInput({ ...metadata, recordIds: [id, "bad"] }), null);
});

test("normalizes valid metadata and de-duplicates record links", () => {
  assert.deepEqual(parseDocumentUploadInput({ ...metadata, displayName: " Example ", recordIds: [id, id] }), {
    ...metadata, recordIds: [id],
  });
});
