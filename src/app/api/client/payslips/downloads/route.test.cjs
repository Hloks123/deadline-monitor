/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");
const XLSX = require("xlsx-js-style");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const payslipId = "2d111111-1111-4111-8111-111111111111";
const versionId = "3d111111-1111-4111-8111-111111111111";
const payslip = {
  id: payslipId,
  employee_name: "Test Employee",
  employee_number: "EMP-1",
  payroll_period: "2026-12",
};
const payrollData = {
  employee_name: "Test Employee",
  employee_id: "",
  employee_number: "EMP-1",
  income_tax_number: "",
  payroll_period: "2026-12",
  currency: "ZAR",
  department: "Finance",
  payment_date: "2026-12-20",
  frequency: "Monthly",
  earnings: [{ description: "Basic", amount: 1000 }],
  deductions: [{ description: "PAYE", amount: 100 }],
};
let authorized = true;
let calls = [];
let downloaded = [];

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/admin/authorization") return {
    invalidRequest: (message) => NextResponse.json({ error: message }, { status: 400 }),
    isRecord: (value) => typeof value === "object" && value !== null && !Array.isArray(value),
    readJson: async (req) => req.json().catch(() => null),
    requireSameOrigin: () => null,
  };
  if (request === "@/lib/clientWorkApi") return {
    isUuid: (value) => typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
  };
  if (request === "@/lib/payslipServer") return {
    payslipToolsEnabled: () => true,
    authorizePayrollOperation: async () => authorized
      ? { context: { membership: { organisationId: workspace }, admin: makeAdmin() } }
      : { response: NextResponse.json({ error: "Payroll denied." }, { status: 403 }) },
  };
  if (request === "@/lib/payslipDocuments") return {
    createZip: (files) => Buffer.from(`ZIP:${files.map(({ name }) => name).join(",")}`),
    getPayslipTotals: () => ({ gross: 1000, deductions: 100, netPay: 900 }),
    validatePayslipInput: (value) => value?.employeeNumber === "EMP-1",
  };
  if (request === "@/lib/payslipFileNames") {
    return originalLoad.call(
      this,
      path.resolve(__dirname, "../../../../../lib/payslipFileNames.ts"),
      parent,
      isMain,
    );
  }
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const route = require(path.join(__dirname, "route.ts"));
Module._load = originalLoad;

function makeAdmin() {
  return {
    from(table) {
      const state = { table, filters: [] };
      const query = {
        select(columns) { state.columns = columns; return query; },
        eq(column, value) { state.filters.push([column, value]); return query; },
        is(column, value) { state.filters.push([column, value]); return query; },
        in(column, value) { state.filters.push([column, value]); return query; },
        order(column, options) { state.order = [column, options]; return query; },
        then(resolve, reject) {
          calls.push(state);
          const data = table === "workspace_payslips"
            ? [payslip]
            : [{
              id: versionId,
              payslip_id: payslipId,
              version_number: 1,
              design: "modern",
              storage_path: `${workspace}/${versionId}`,
              original_filename: "payslip.pdf",
              content_type: "application/pdf",
              payroll_data: payrollData,
              generated_at: "2026-12-12T10:00:00Z",
            }];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    storage: {
      from(bucket) {
        return {
          download: async (storagePath) => {
            downloaded.push({ bucket, storagePath });
            return { data: new Blob([Buffer.from("%PDF-test")]), error: null };
          },
        };
      },
    },
  };
}

function request(format, selectedWorkspace = workspace) {
  return new Request(`http://localhost/api/client/payslips/downloads?workspace=${selectedWorkspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ format, payslipIds: [payslipId] }),
  });
}

test("selected payslip ZIP export uses only its Workspace private-storage path", async () => {
  calls = [];
  downloaded = [];
  const response = await route.POST(request("zip"));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /application\/zip/);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(await response.text(), /EMP-1_Test_Employee_2026-12\.pdf/);
  assert.deepEqual(downloaded, [{
    bucket: "workspace-payslips",
    storagePath: `${workspace}/${versionId}`,
  }]);
  assert.ok(calls.every((query) => query.filters.some(([column, value]) =>
    column === "organisation_id" && value === workspace)));
});

test("selected payslip Excel export contains summary and line-item worksheets", async () => {
  const response = await route.POST(request("excel"));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /spreadsheetml/);
  const workbook = XLSX.read(Buffer.from(await response.arrayBuffer()), { type: "buffer" });
  assert.deepEqual(workbook.SheetNames, ["Payslips", "Line Items"]);
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets.Payslips, { header: 1 });
  assert.equal(rows[1][0], "Test Employee");
  assert.equal(rows[1][5], 1000);
  assert.equal(rows[1][6], 100);
  assert.equal(rows[1][7], 900);
});

test("payroll denial and invalid selections fail before querying private records", async () => {
  authorized = false;
  calls = [];
  downloaded = [];
  assert.equal((await route.POST(request("zip"))).status, 403);
  assert.equal(calls.length, 0);
  assert.equal(downloaded.length, 0);
  authorized = true;

  const invalid = new Request(`http://localhost/api/client/payslips/downloads?workspace=${workspace}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ format: "zip", payslipIds: ["bad-id"] }),
  });
  assert.equal((await route.POST(invalid)).status, 400);
  assert.equal(calls.length, 0);
});
