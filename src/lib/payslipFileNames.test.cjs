/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;

require.extensions[".ts"] = (module, filename) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    }).outputText,
    filename,
  );

const {
  payslipFileName,
  uniquePayslipFileNames,
} = require("./payslipFileNames.ts");

Module._load = originalLoad;

test("payslip filenames use employee identity and payroll period", () => {
  assert.equal(
    payslipFileName({
      employeeNumber: "EMP001",
      employeeName: "Thabo Mokoena",
      payrollPeriod: "2026-11",
    }),
    "emp001-thabo-mokoena-2026-11.pdf",
  );
});

test("historical versions use safe filenames", () => {
  assert.equal(
    payslipFileName(
      {
        employeeNumber: "EMP/001",
        employeeName: "Thabo Mokoena",
        payrollPeriod: "2026-11",
        versionNumber: 2,
      },
      { includeVersion: true },
    ),
    "emp-001-thabo-mokoena-2026-11-v2.pdf",
  );
});

test("duplicate ZIP filenames receive stable unique suffixes", () => {
  const identity = {
    employeeNumber: "EMP001",
    employeeName: "Thabo Mokoena",
    payrollPeriod: "2026-11",
  };

  assert.deepEqual(
    uniquePayslipFileNames([identity, identity, identity]),
    [
      "emp001-thabo-mokoena-2026-11.pdf",
      "emp001-thabo-mokoena-2026-11-2.pdf",
      "emp001-thabo-mokoena-2026-11-3.pdf",
    ],
  );
});

test("generated filenames satisfy the Production database constraint", () => {
  const filenames = uniquePayslipFileNames([
    {
      employeeNumber: "EMP/001",
      employeeName: "Thabo Mokoena",
      payrollPeriod: "2026-12",
    },
  ]);

  for (const filename of filenames) {
    assert.match(filename, /^[a-z0-9-]+[.]pdf$/);
  }
});