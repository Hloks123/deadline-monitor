/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const validation = require(path.join(__dirname, "taskAttachmentValidation.ts"));
Module._load = originalLoad;

test("evidence files require matching supported file signatures", () => {
  const validPdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
  assert.equal(
    validation.validateTaskEvidenceFile("proof.pdf", "application/pdf", validPdf).contentType,
    "application/pdf",
  );
  assert.equal(validation.validateTaskEvidenceFile("proof.pdf", "image/png", validPdf), null);
  assert.equal(validation.validateTaskEvidenceFile("fake.png", "image/png", validPdf), null);
  assert.equal(validation.validateTaskEvidenceFile("proof.svg", "image/svg+xml", validPdf), null);
});

test("voice notes accept supported audio signatures but reject mismatched content", () => {
  const webm = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x01]);
  assert.equal(
    validation.validateTaskVoiceFile("recording.webm", "audio/webm;codecs=opus", webm).contentType,
    "audio/webm",
  );
  assert.equal(validation.validateTaskVoiceFile("recording.webm", "audio/webm", new Uint8Array([1, 2, 3])), null);
});

test("file names cannot expose client-provided path segments or control characters", () => {
  assert.equal(validation.sanitizeTaskFileName("C:\\fakepath\\proof.pdf"), "proof.pdf");
  assert.equal(validation.sanitizeTaskFileName("..\u0000\\proof.pdf"), "proof.pdf");
});
