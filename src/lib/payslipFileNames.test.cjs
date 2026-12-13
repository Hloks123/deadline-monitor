/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const { payslipFileName, uniquePayslipFileNames } = require("./payslipFileNames.ts");
Module._load = originalLoad;

test("payslip filenames use employee identity and payroll period", () => {
  assert.equal(payslipFileName({
    employeeNumber: "EMP001",
    employeeName: "Thabo Mokoena",
    payrollPeriod: "2026-11",
  }), "EMP001_Thabo_Mokoena_2026-11.pdf");
});

test("historical versions are suffixed and unsafe filename characters are removed", () => {
  assert.equal(payslipFileName({
    employeeNumber: "EMP/001",
    employeeName: "Thabo Mokoena",
    payrollPeriod: "2026-11",
    versionNumber: 2,
  }, { includeVersion: true }), "EMP_001_Thabo_Mokoena_2026-11_v2.pdf");
});

test("duplicate ZIP filenames receive stable unique suffixes", () => {
  const identity = {
    employeeNumber: "EMP001",
    employeeName: "Thabo Mokoena",
    payrollPeriod: "2026-11",
  };
  assert.deepEqual(uniquePayslipFileNames([identity, identity, identity]), [
    "EMP001_Thabo_Mokoena_2026-11.pdf",
    "EMP001_Thabo_Mokoena_2026-11_2.pdf",
    "EMP001_Thabo_Mokoena_2026-11_3.pdf",
  ]);
});
