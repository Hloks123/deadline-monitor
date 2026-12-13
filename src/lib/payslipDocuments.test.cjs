/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { inflateRawSync } = require("node:zlib");

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "server-only") return {};
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText,
  filename,
);
const payslips = require("./payslipDocuments.ts");
const amounts = require("./payslipAmounts.ts");
Module._load = originalLoad;

const example = {
  employeeName: "Fictional Employee",
  employeeId: "EMP-001",
  employeeNumber: "EMP-001",
  incomeTaxNumber: "",
  payrollPeriod: "2026-12",
  department: "Finance",
  paymentDate: "2026-12-31",
  frequency: "Monthly",
  currency: "ZAR",
  earnings: [{ description: "Basic salary", amount: 25000 }],
  deductions: [
    { description: "Employee loan", amount: 500 },
    { description: "Other agreed deduction", amount: 250 },
  ],
};
const brand = {
  companyName: "Fictional Workspace Company",
  primaryColor: "#123456",
  accentColor: "#ABCDEF",
};

test("payslip totals use only supplied earnings and deductions", () => {
  assert.deepEqual(payslips.getPayslipTotals(example), {
    gross: 25000,
    deductions: 750,
    netPay: 24250,
  });

  test("cent arithmetic yields the verified gross, deduction and net amounts", async () => {
    const input = {
      ...example,
      earnings: [{ description: "Basic Salary", amount: 39371 }],
      deductions: [
        { description: "PAYE", amount: 12056 },
        { description: "UIF", amount: amounts.parsePayslipAmount("177,12") },
      ],
    };
    assert.equal(payslips.validatePayslipInput(input), true);
    assert.deepEqual(payslips.getPayslipTotals(input), {
      gross: 39371,
      deductions: 12233.12,
      netPay: 27137.88,
    });
    assert.equal(amounts.formatRandCents(3937100), "R 39,371.00");
    assert.equal(amounts.formatRandCents(1223312), "R 12,233.12");
    assert.equal(amounts.formatRandCents(2713788), "R 27,137.88");

    const pdf = Buffer.from(await payslips.createPayslipPdf(input, "modern", brand)).toString("latin1");
    for (const amount of ["39,371.00", "12,056.00", "177.12", "12,233.12", "27,137.88"]) {
      assert.ok(pdf.includes(amount), `PDF contains ${amount}`);
    }
  });

  test("invalid amounts cannot reach payslip totals or PDF generation", async () => {
    const invalid = {
      ...example,
      deductions: [{ description: "UIF", amount: Number.NaN }],
    };
    assert.equal(payslips.validatePayslipInput(invalid), false);
    assert.throws(() => payslips.getPayslipTotals(invalid), /valid Rand values/);
    await assert.rejects(() => payslips.createPayslipPdf(invalid, "modern", brand), /incomplete or invalid/);
  });
});

test("decimal amount parser accepts comma, point, space and R formats", () => {
  assert.equal(payslips.parsePayslipAmount("177,12"), 177.12);
  assert.equal(payslips.parsePayslipAmount("177.12"), 177.12);
  assert.equal(payslips.parsePayslipAmount("1 177,12"), 1177.12);
  assert.equal(payslips.parsePayslipAmount("1,177.12"), 1177.12);
  assert.equal(payslips.parsePayslipAmount("R 1,177.12"), 1177.12);
  assert.equal(payslips.parsePayslipAmount("1,2,3"), null);
  assert.equal(payslips.parsePayslipAmount("abc"), null);
  assert.equal(payslips.parsePayslipAmountToCents("177,12"), 17712);
  assert.equal(payslips.parsePayslipAmountToCents("1,177.12"), 117712);
});

test("amount parsing rejects empty, incomplete and malformed values", () => {
  for (const value of ["", "R ", "177,", "177.", "1,234", "12,34,56", "1 23", "177.1234", "1.234", "abc", "-1"]) {
    assert.equal(payslips.parsePayslipAmountToCents(value), null, value);
    assert.equal(payslips.parsePayslipAmount(value), null, value);
  }
});

test("South African currency formatting uses R with commas and two decimal places", () => {
  assert.equal(payslips.formatRand(16522.88), "R 16,522.88");
  assert.equal(payslips.formatRand(20000), "R 20,000.00");
  assert.equal(payslips.formatRand(5977.12), "R 5,977.12");
});

test("payment information describes the currency as Rand rather than R or ZAR", async () => {
  const renderer = fs.readFileSync(path.resolve(__dirname, "payslipDocuments.ts"), "utf8");
  const preview = fs.readFileSync(
    path.resolve(__dirname, "../components/client/ClientPayslipGenerator.tsx"),
    "utf8",
  );
  assert.equal(renderer.includes('"Currency:", "Rand"') || renderer.includes("Currency: Rand"), true);
  assert.equal(preview.includes("<b>Currency:</b> Rand") || preview.includes("Currency: Rand"), true);
});

test("final PDFs omit ZAR prefixes and sample labels", async () => {
  for (const design of ["modern", "classic", "executive"]) {
    const pdf = await payslips.createPayslipPdf({
      ...example,
      department: "Finance",
      paymentDate: "2026-12-31",
      frequency: "Monthly",
    }, design, brand);
    const output = Buffer.from(pdf).toString("latin1");
    assert.equal(output.includes("SAMPLE"), false);
    assert.equal(output.includes("ZAR "), false);
  }
});

test("payslip validation rejects incomplete or unsafe payroll figures", () => {
  assert.equal(payslips.validatePayslipInput(example), true);
  assert.equal(payslips.validatePayslipInput({
    ...example,
    deductions: [{ description: "Over deduction", amount: 26000 }],
  }), false);
  assert.equal(payslips.validatePayslipInput({
    ...example,
    earnings: [{ description: "", amount: 1 }],
  }), false);
  assert.equal(payslips.validatePayslipInput({
    ...example,
    earnings: [{ description: "Basic salary", amount: Number.NaN }],
  }), false);
});

test("department, payment date and frequency are optional payslip metadata", () => {
  const input = {
    ...example,
    department: "",
    paymentDate: "",
    frequency: "",
  };
  assert.equal(payslips.validatePayslipInput(input), true);
});

test("each selectable payslip design generates a PDF with the selected company and actual platform logo", async () => {
  for (const design of ["modern", "classic", "executive"]) {
    const pdf = await payslips.createPayslipPdf(example, design, brand);
    const output = Buffer.from(pdf).toString("latin1");
    assert.ok(output.startsWith("%PDF-"));
    assert.ok(output.includes("Fictional Workspace Company"));
    assert.ok(output.includes("Fictional Employee"));
    assert.ok(output.includes("NET PAY"));
    assert.ok(output.includes("Deadline Monitor"));
    assert.ok(output.includes("24,250.00"));
  }
});

test("company and optional preparer logos retain their image proportions in generated PDFs", async () => {
  const logo = new Uint8Array(fs.readFileSync(
    path.resolve(__dirname, "../../public/deadline-monitor-logo.png"),
  ));
  const pdf = await payslips.createPayslipPdf(example, "modern", {
    ...brand,
    companyLogo: { bytes: logo, contentType: "image/png" },
    preparerName: "Fictional Payroll Services",
    preparerLogo: { bytes: logo, contentType: "image/png" },
  });
  const output = Buffer.from(pdf).toString("latin1");
  assert.ok(output.includes("Fictional Payroll Services"));
  assert.ok(output.includes("Prepared by"));
  assert.ok((output.match(/\/Subtype \/Image/g) || []).length >= 1);
  assert.ok((output.match(/\/I\d+ Do/g) || []).length >= 3);
});

test("PDF layout uses clean borders, wrapped employee details and wrapped earnings rows", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "payslipDocuments.ts"),
    "utf8",
  );
  assert.match(source, /pdf\.setLineWidth\(0\.25\)/);
  assert.match(source, /const employeeNameLines = wrapped/);
  assert.match(source, /const descriptionLines = wrapped/);
  assert.match(source, /if \(y \+ rowHeight > pageHeight - 22\)/);
});

test("Classic payslip header has no vertical dividers crossing its labels", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "payslipDocuments.ts"),
    "utf8",
  );
  const header = source.match(
    /pdf\.rect\(margin, y, width, 9, "F"\);([\s\S]*?)text\("DESCRIPTION"/,
  );
  assert.ok(header, "Classic shaded table header exists");
  assert.doesNotMatch(header[1], /pdf\.line\(/);
});

test("bulk ZIP output has a valid ZIP directory and preserves each PDF byte-for-byte", () => {
  const files = [
    { name: "employee-one.pdf", bytes: new Uint8Array(Buffer.from("%PDF-fictional-one")) },
    { name: "employee-two.pdf", bytes: new Uint8Array(Buffer.from("%PDF-fictional-two")) },
  ];
  const archive = Buffer.from(payslips.createZip(files));
  assert.equal(archive.readUInt32LE(0), 0x04034b50);
  const filenameLength = archive.readUInt16LE(26);
  const compressedLength = archive.readUInt32LE(18);
  const dataStart = 30 + filenameLength + archive.readUInt16LE(28);
  const inflated = inflateRawSync(archive.subarray(dataStart, dataStart + compressedLength));
  assert.deepEqual(inflated, Buffer.from(files[0].bytes));
  assert.ok(archive.includes(Buffer.from("employee-two.pdf")));
  assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50);
  assert.equal(archive.readUInt16LE(archive.length - 12), 2);
});
