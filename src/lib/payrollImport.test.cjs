/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/payslipAmounts") return {
    parsePayslipAmount: (value) => {
      const amount = Number(String(value).replace(",", "."));
      return Number.isFinite(amount) && amount >= 0 ? amount : null;
    },
  };
  if (request === "@/lib/payslipDocuments") return {};
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const {
  parseStructuredPayrollWorkbook,
  payrollImportTemplateSheets,
} = require(path.join(__dirname, "payrollImport.ts"));
Module._load = originalLoad;

function workbook(extra = {}) {
  return {
    Employees: [{ "Employee Number": "E-1", "Employee Name": "Test Employee", Department: "Finance" }],
    "Payroll Periods": [{ "Employee Number": "E-1", "Payroll Period (YYYY-MM)": "2026-12", Currency: "ZAR", Design: "modern" }],
    Earnings: [{ "Employee Number": "E-1", "Payroll Period (YYYY-MM)": "2026-12", Description: "Basic", Amount: "1000.00" }],
    Deductions: [{ "Employee Number": "E-1", "Payroll Period (YYYY-MM)": "2026-12", Description: "PAYE", Amount: "100.00" }],
    "Employer Contributions": [],
    ...extra,
  };
}

test("structured workbook produces a validated employee-period preview without saving records", () => {
  const parsed = parseStructuredPayrollWorkbook(workbook());
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.design, "modern");
  assert.equal(parsed.payslips.length, 1);
  assert.equal(parsed.payslips[0].earnings[0].amount, 1000);
  assert.equal(parsed.payslips[0].deductions[0].amount, 100);
});

test("downloadable payroll template has the five approved worksheets", () => {
  assert.deepEqual(payrollImportTemplateSheets.map(([name]) => name), [
    "Employees",
    "Payroll Periods",
    "Earnings Detail",
    "Deductions Detail",
    "Import Guide",
  ]);
});

test("Earnings Detail and Deductions Detail remain import-compatible", () => {
  const parsed = parseStructuredPayrollWorkbook(workbook({
    "Earnings Detail": workbook().Earnings,
    "Deductions Detail": workbook().Deductions,
    Earnings: [],
    Deductions: [],
  }));
  assert.equal(parsed.payslips.length, 1);
  assert.equal(parsed.payslips[0].earnings[0].amount, 1000);
  assert.equal(parsed.payslips[0].deductions[0].amount, 100);
});

test("structured workbook reports mismatched employee rows and imports nothing", () => {
  const parsed = parseStructuredPayrollWorkbook(workbook({
    Earnings: [{ "Employee Number": "E-404", "Payroll Period (YYYY-MM)": "2026-12", Description: "Basic", Amount: "1000" }],
  }));
  assert.equal(parsed.payslips.length, 0);
  assert.ok(parsed.errors.some((error) => error.includes("Earnings row 2")));
});

test("employer contributions are never silently dropped or added to net pay", () => {
  const parsed = parseStructuredPayrollWorkbook(workbook({
    "Employer Contributions": [{ "Employee Number": "E-1", "Payroll Period (YYYY-MM)": "2026-12", Description: "Employer UIF", Amount: "10" }],
  }));
  assert.equal(parsed.payslips.length, 0);
  assert.ok(parsed.errors.some((error) => error.includes("not yet represented")));
});

test("mixed payslip designs are rejected because a single batch has one design", () => {
  const parsed = parseStructuredPayrollWorkbook(workbook({
    "Payroll Periods": [
      { "Employee Number": "E-1", "Payroll Period (YYYY-MM)": "2026-12", Design: "modern" },
      { "Employee Number": "E-1", "Payroll Period (YYYY-MM)": "2026-11", Design: "executive" },
    ],
  }));
  assert.ok(parsed.errors.some((error) => error.includes("one payslip design")));
});
