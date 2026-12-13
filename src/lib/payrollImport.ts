import { parsePayslipAmount } from "@/lib/payslipAmounts";
import type { PayslipInput, PayslipLine } from "@/lib/payslipDocuments";

type Row = Record<string, unknown>;

export type PayrollWorkbookImport = {
  payslips: PayslipInput[];
  design: "modern" | "classic" | "executive" | null;
  errors: string[];
};

export const payrollImportTemplateSheets: Array<[string, string[][]]> = [
  ["Employees", [["Employee Number", "Employee Name", "Employee ID / Passport", "Income Tax Number", "Department"]]],
  ["Payroll Periods", [["Employee Number", "Payroll Period", "Payment Date", "Frequency", "Currency", "Design"]]],
  ["Earnings Detail", [["Employee Number", "Payroll Period", "Description", "Amount"]]],
  ["Deductions Detail", [["Employee Number", "Payroll Period", "Description", "Amount"]]],
  ["Import Guide", [
    ["Instructions"],
    ["Complete Employees, Payroll Periods, Earnings Detail and Deductions Detail, then import for validation."],
    ["No payroll record is saved during import. Confirm the preview to add the rows to the batch, then explicitly generate."],
  ]],
];

export function parseStructuredPayrollWorkbook(
  sheets: Record<string, Row[]>,
): PayrollWorkbookImport {
  const byName = new Map(
    Object.entries(sheets).map(([name, rows]) => [normalizeHeader(name), rows]),
  );
  const employees = byName.get("employees") ?? [];
  const periods = byName.get("payrollperiods") ?? [];
  const earnings = byName.get("earningsdetail") ?? byName.get("earnings") ?? [];
  const deductions = byName.get("deductionsdetail") ?? byName.get("deductions") ?? [];
  const employerContributions = byName.get("employercontributions") ?? [];
  const errors: string[] = [];

  if (!employees.length) errors.push("Employees: add employee rows with an employee number and employee name.");
  if (!periods.length) errors.push("Payroll Periods: add at least one employee payroll-period row.");

  const employeeByNumber = new Map<string, {
    name: string;
    id: string;
    taxNumber: string;
    department: string;
  }>();
  employees.forEach((source, index) => {
    const row = normalizeRow(source);
    if (isEmptyRow(row)) return;
    const number = cell(row, "employeenumber");
    const name = cell(row, "employeename") || cell(row, "employee");
    if (!number || !name) {
      errors.push(`Employees row ${index + 2}: employee number and employee name are required.`);
      return;
    }
    const key = number.toLocaleLowerCase("en-US");
    if (employeeByNumber.has(key)) {
      errors.push(`Employees row ${index + 2}: duplicate employee number "${number}".`);
      return;
    }
    employeeByNumber.set(key, {
      name,
      id: cell(row, "employeeidpassport") || cell(row, "employeeid"),
      taxNumber: cell(row, "incometaxnumber"),
      department: cell(row, "department"),
    });
  });

  const payslipByKey = new Map<string, PayslipInput>();
  const requestedDesigns = new Set<string>();
  periods.forEach((source, index) => {
    const row = normalizeRow(source);
    if (isEmptyRow(row)) return;
    const employeeNumber = cell(row, "employeenumber");
    const payrollPeriod = cell(row, "payrollperiod");
    const employee = employeeByNumber.get(employeeNumber.toLocaleLowerCase("en-US"));
    if (!employee) {
      errors.push(`Payroll Periods row ${index + 2}: employee number "${employeeNumber || "(blank)"}" does not match an Employees row.`);
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payrollPeriod)) {
      errors.push(`Payroll Periods row ${index + 2}: use a valid payroll period in YYYY-MM format.`);
      return;
    }
    const key = `${employeeNumber.toLocaleLowerCase("en-US")}|${payrollPeriod}`;
    if (payslipByKey.has(key)) {
      errors.push(`Payroll Periods row ${index + 2}: duplicate employee and payroll-period combination.`);
      return;
    }
    const currency = (cell(row, "currency") || "ZAR").toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      errors.push(`Payroll Periods row ${index + 2}: currency must be a three-letter code.`);
      return;
    }
    const design = cell(row, "design").toLocaleLowerCase("en-US");
    if (design) {
      if (!["modern", "classic", "executive"].includes(design)) {
        errors.push(`Payroll Periods row ${index + 2}: choose Modern, Classic, or Executive design.`);
      } else {
        requestedDesigns.add(design);
      }
    }
    payslipByKey.set(key, {
      employeeName: employee.name,
      employeeId: employee.id,
      employeeNumber,
      incomeTaxNumber: employee.taxNumber,
      payrollPeriod,
      currency,
      department: employee.department || cell(row, "department"),
      paymentDate: cell(row, "paymentdate"),
      frequency: cell(row, "frequency"),
      earnings: [],
      deductions: [],
    });
  });

  appendLines(earnings, "Earnings", payslipByKey, "earning", errors);
  appendLines(deductions, "Deductions", payslipByKey, "deduction", errors);
  employerContributions.forEach((source, index) => {
    const row = normalizeRow(source);
    if (isEmptyRow(row)) return;
    if (Object.values(row).some((value) => stringValue(value) !== "")) {
      errors.push(`Employer Contributions row ${index + 2}: contributions are not yet represented in saved payslip records or PDFs; no workbook rows were imported.`);
    }
  });

  if (requestedDesigns.size > 1) {
    errors.push("Payroll Periods: use one payslip design for a single imported batch.");
  }
  const payslips = [...payslipByKey.values()];
  if (payslips.length > 50) errors.push("Payroll Periods: a batch may contain at most 50 payslips.");
  for (const [key, payslip] of payslipByKey) {
    if (payslip.earnings.length === 0) {
      errors.push(`${key}: add at least one valid earning line.`);
    }
    if (payslip.earnings.length > 30 || payslip.deductions.length > 30) {
      errors.push(`${key}: no more than 30 earnings and 30 deductions are supported.`);
    }
  }

  return {
    payslips: errors.length ? [] : payslips,
    design: requestedDesigns.size === 1
      ? requestedDesigns.has("modern")
        ? "modern"
        : requestedDesigns.has("classic")
          ? "classic"
          : "executive"
      : null,
    errors: errors.slice(0, 100),
  };
}

function appendLines(
  rows: Row[],
  sheetName: "Earnings" | "Deductions",
  payslips: Map<string, PayslipInput>,
  type: "earning" | "deduction",
  errors: string[],
) {
  rows.forEach((source, index) => {
    const row = normalizeRow(source);
    if (isEmptyRow(row)) return;
    const employeeNumber = cell(row, "employeenumber");
    const payrollPeriod = cell(row, "payrollperiod");
    const key = `${employeeNumber.toLocaleLowerCase("en-US")}|${payrollPeriod}`;
    const payslip = payslips.get(key);
    const description = cell(row, "description");
    const amount = parsePayslipAmount(String(row.amount ?? ""));
    if (!payslip) {
      errors.push(`${sheetName} row ${index + 2}: employee number and payroll period must match a Payroll Periods row.`);
      return;
    }
    if (!description || description.length > 100 || amount === null) {
      errors.push(`${sheetName} row ${index + 2}: enter a description (up to 100 characters) and a valid non-negative amount.`);
      return;
    }
    const line: PayslipLine = { description, amount };
    (type === "earning" ? payslip.earnings : payslip.deductions).push(line);
  });
}

function normalizeRow(row: Row) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [normalizeHeader(key), value]),
  );
}

function normalizeHeader(value: string) {
  return value.toLocaleLowerCase("en-US").replace(/[^a-z0-9]/g, "").replace(/yyyymm$/, "");
}

function cell(row: Row, key: string) {
  return stringValue(row[key]).trim();
}

function stringValue(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function isEmptyRow(row: Row) {
  return Object.values(row).every((value) => stringValue(value) === "");
}
