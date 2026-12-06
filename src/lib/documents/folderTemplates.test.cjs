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

const { folderTemplates, resolveFolderTemplateSelection, suggestFolderTemplate } = require("./folderTemplates.ts");

test("selection creates only requested subfolders and deduplicates overlapping choices", () => {
  assert.deepEqual(resolveFolderTemplateSelection([]), []);
  const individual = resolveFolderTemplateSelection([
    { categoryId: "sars-tax", childId: "vat" },
    { categoryId: "sars-tax", childId: "vat" },
  ]);
  assert.deepEqual(individual.map((category) => [category.id, category.children.map((child) => child.id)]), [
    ["sars-tax", ["vat"]],
  ]);
  const whole = resolveFolderTemplateSelection([
    { categoryId: "sars-tax", childId: "vat" },
    { categoryId: "sars-tax" },
  ]);
  assert.deepEqual(new Set(whole[0].children.map((child) => child.id)), new Set(
    folderTemplates.find((category) => category.id === "sars-tax").children.map((child) => child.id),
  ));
});

test("unknown categories and subfolders are rejected instead of activating anything", () => {
  assert.throws(() => resolveFolderTemplateSelection([{ categoryId: "missing" }]), /Unknown/);
  assert.throws(() => resolveFolderTemplateSelection([{ categoryId: "sars-tax", childId: "banking" }]), /Unknown/);
  assert.throws(() => resolveFolderTemplateSelection([{ categoryId: "sars-tax", childId: "" }]), /Unknown/);
});

test("filename suggestions target specific existing templates without activating them", () => {
  const cases = [
    ["CIPC Certificate.pdf", "company-registration", "registration"],
    ["VAT201_2026.pdf", "sars-tax", "vat"],
    ["B-BBEE Certificate.pdf", "company-compliance", "bbbee"],
    ["Insurance Policy.pdf", "insurance-risk", "policies"],
    ["Bank Statement.pdf", "accounting-finance", "banking"],
  ];
  for (const [filename, categoryId, childId] of cases) {
    const suggestion = suggestFolderTemplate(filename);
    assert.deepEqual(suggestion, { categoryId, childId });
    const selected = resolveFolderTemplateSelection([suggestion]);
    assert.deepEqual(selected[0].children.map((child) => child.id), [childId]);
  }
  assert.equal(suggestFolderTemplate("unrelated.pdf"), null);
});
