/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "server-only") return {};
  if (request === "@/lib/payslipAmounts") {
    return originalLoad.call(
      this,
      path.resolve(__dirname, "../../lib/payslipAmounts.ts"),
      parent,
      isMain,
    );
  }
  if (request === "@/lib/payrollImport") {
    return originalLoad.call(
      this,
      path.resolve(__dirname, "../../lib/payrollImport.ts"),
      parent,
      isMain,
    );
  }
  if (request === "next/image") {
    return {
      __esModule: true,
      default: (props) => {
        const imageProps = { ...props };
        delete imageProps.unoptimized;
        return React.createElement("img", imageProps);
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
require.extensions[".tsx"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText,
  filename,
);
const { LivePayslipPreview, parsePayrollRows, validPayslip } = require("./ClientPayslipGenerator.tsx");
const payslips = require("../../lib/payslipDocuments.ts");
Module._load = originalLoad;

const input = {
  employeeName: "Fictional Employee",
  employeeId: "",
  employeeNumber: "EMP-001",
  incomeTaxNumber: "",
  payrollPeriod: "2026-12",
  department: "Finance",
  paymentDate: "2026-12-31",
  frequency: "Monthly",
  currency: "ZAR",
  earnings: [{ description: "Basic Salary", amount: 39371 }],
  deductions: [
    { description: "PAYE", amount: 12056 },
    { description: "UIF", amount: 177.12 },
  ],
};

test("valid payslips enable generation without optional department or payment metadata", () => {
  assert.equal(validPayslip({
    ...input,
    department: "",
    paymentDate: "",
    frequency: "",
  }), true);
});

test("missing required payslip details keep generation disabled", () => {
  for (const invalid of [
    { ...input, employeeName: "" },
    { ...input, employeeNumber: "" },
    { ...input, payrollPeriod: "" },
    { ...input, earnings: [] },
    { ...input, incomeTaxNumber: "079546321" },
  ]) {
    assert.equal(validPayslip(invalid), false);
  }
});

test("invalid optional identity numbers explain why generation is blocked", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "ClientPayslipGenerator.tsx"),
    "utf8",
  );
  assert.match(source, /Income Tax Number must contain 10 digits/);
  assert.match(source, /Enter a valid ID or passport number/);
});

test("Excel payroll import groups valid earnings and deductions without optional details", () => {
  const imported = parsePayrollRows([
    {
      Employee: "Test Worker",
      EmployeeNumber: "EMP003",
      PayrollPeriod: "2026-12",
      Type: "Earning",
      Description: "Gross earnings",
      Amount: "32443",
    },
    {
      Employee: "Test Worker",
      EmployeeNumber: "EMP003",
      PayrollPeriod: "2026-12",
      Type: "Deduction",
      Description: "Total deductions",
      Amount: "1534",
    },
  ]);
  assert.equal(imported.length, 1);
  assert.equal(validPayslip(imported[0]), true);
  assert.deepEqual(payslips.getPayslipTotals(imported[0]), {
    gross: 32443,
    deductions: 1534,
    netPay: 30909,
  });
});

test("Excel import rejects malformed amounts and generation rejects a missing employee number", () => {
  assert.throws(() => parsePayrollRows([{
    Employee: "Test Worker",
    EmployeeNumber: "EMP003",
    PayrollPeriod: "2026-12",
    Type: "Earning",
    Description: "Gross earnings",
    Amount: "not-an-amount",
  }]), /valid amount/);

  const imported = parsePayrollRows([{
    Employee: "Test Worker",
    PayrollPeriod: "2026-12",
    Type: "Earning",
    Description: "Gross earnings",
    Amount: "32443",
  }]);
  assert.equal(validPayslip(imported[0]), false);
});

test("live preview and downloaded PDFs use the same cent-formatted amounts in every design", async () => {
  const amounts = ["R 39,371.00", "R 12,056.00", "R 177.12", "R 12,233.12", "R 27,137.88"];
  for (const design of ["modern", "classic", "executive"]) {
    const markup = renderToStaticMarkup(React.createElement(LivePayslipPreview, {
      design,
      workspaceId: "65648708-cf21-4de2-855f-814256f58e88",
      brand: { companyName: "Fictional Workspace Company", primaryColor: "#123456", accentColor: "#ABCDEF", hasLogo: false },
      employeeName: input.employeeName,
      employeeId: input.employeeId,
      employeeNumber: input.employeeNumber,
      incomeTaxNumber: input.incomeTaxNumber,
      department: input.department,
      paymentDate: input.paymentDate,
      frequency: input.frequency,
      period: input.payrollPeriod,
      earnings: [{ description: "Basic Salary", amountInput: "39371.00" }],
      deductions: [
        { description: "PAYE", amountInput: "12056.00" },
        { description: "UIF", amountInput: "177,12" },
      ],
      totals: { gross: 3937100, deductions: 1223312, net: 2713788 },
      includePreparer: false,
      preparerAvailable: false,
      preparerName: "",
      preparerHasLogo: false,
    }));
    if (design !== "classic") {
      const netPayMarkup = markup.match(/<div class="mt-4 flex items-center justify-between rounded p-4 text-white"[^>]*>.*?<\/div>/)?.[0];
      assert.ok(netPayMarkup, `${design} preview renders a colored Net Pay panel`);
      assert.match(netPayMarkup, /<strong>NET PAY<\/strong><strong class="text-xl" style="color:#FFFFFF">R 27,137\.88<\/strong>/);
    }
    const pdf = Buffer.from(await payslips.createPayslipPdf(input, design, {
      companyName: "Fictional Workspace Company",
      primaryColor: "#123456",
      accentColor: "#ABCDEF",
    })).toString("latin1");
    for (const amount of amounts) {
      assert.ok(markup.includes(amount), `${design} preview contains ${amount}`);
      assert.ok(pdf.includes(amount.slice(2)), `${design} PDF contains ${amount}`);
    }
    if (design !== "classic") {
      const netPayPosition = pdf.indexOf("27,137.88");
      assert.notEqual(netPayPosition, -1);
      assert.ok(
        pdf.slice(Math.max(0, netPayPosition - 300), netPayPosition).includes("1. g"),
        `${design} PDF renders Net Pay in white`,
      );
    }
  }
});
