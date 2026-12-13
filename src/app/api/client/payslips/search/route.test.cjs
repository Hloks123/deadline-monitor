/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const payslipId = "2d111111-1111-4111-8111-111111111111";
let authorized = true;
let calls = [];

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/admin/authorization") return {
    invalidRequest: (message) => NextResponse.json({ error: message }, { status: 400 }),
    isRecord: (value) => typeof value === "object" && value !== null && !Array.isArray(value),
    readJson: async (req) => req.json().catch(() => null),
    requireSameOrigin: () => null,
    safeBackendFailure: () => NextResponse.json({ error: "Backend unavailable." }, { status: 503 }),
  };
  if (request === "@/lib/payslipServer") return {
    payslipToolsEnabled: () => true,
    authorizePayrollOperation: async () => authorized
      ? { context: { membership: { organisationId: workspace }, admin: makeAdmin() } }
      : { response: NextResponse.json({ error: "Payroll denied." }, { status: 403 }) },
  };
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
        select(columns, options) { state.columns = columns; state.options = options; return query; },
        eq(column, value) { state.filters.push([column, value]); return query; },
        is(column, value) { state.filters.push([column, value]); return query; },
        in(column, value) { state.filters.push([column, value]); return query; },
        ilike(column, value) { state.filters.push([column, value]); return query; },
        or(value) { state.or = value; return query; },
        gte(column, value) { state.filters.push([column, value]); return query; },
        lte(column, value) { state.filters.push([column, value]); return query; },
        order(column, options) { state.orders = [...(state.orders ?? []), [column, options]]; return query; },
        range(from, to) { state.range = [from, to]; return query; },
        limit(value) { state.limit = value; return query; },
        maybeSingle() {
          calls.push(state);
          return Promise.resolve({ data: { payroll_period: "2026-12" }, error: null });
        },
        then(resolve, reject) {
          calls.push(state);
          if (table === "workspace_payslips") {
            return Promise.resolve({
              data: [{ id: payslipId, employee_name: "Test", employee_number: "E-1", payroll_period: "2026-11", created_at: "2026-11-30T10:00:00Z" }],
              count: 1,
              error: null,
            }).then(resolve, reject);
          }
          return Promise.resolve({
            data: [{ id: "3d111111-1111-4111-8111-111111111111", payslip_id: payslipId, version_number: 1, design: "modern", generated_at: "2026-11-30T10:00:00Z", generated_by: "user", original_filename: "payslip.pdf" }],
            error: null,
          }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

function request(body) {
  return new Request("http://localhost/api/client/payslips/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("saved-payslip search defaults to the latest payroll period and limits employee filters", async () => {
  calls = [];
  const response = await route.POST(request({
    workspace,
    period: "",
    employeeName: "Test",
    employeeNumber: "E-",
    page: 1,
    pageSize: 20,
  }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.latestPayrollPeriod, "2026-12");
  assert.equal(result.selectedPayrollPeriod, "2026-12");
  assert.equal(result.total, 1);
  const list = calls.find((call) => call.table === "workspace_payslips" && call.range);
  assert.ok(list.filters.some(([column, value]) => column === "organisation_id" && value === workspace));
  assert.ok(list.filters.some(([column, value]) => column === "employee_name" && value === "%Test%"));
  assert.ok(list.filters.some(([column, value]) => column === "employee_number" && value === "%E-%"));
  assert.ok(list.filters.some(([column, value]) => column === "payroll_period" && value === "2026-12"));
  assert.deepEqual(list.range, [0, 19]);
});

test("a requested payroll period is applied when employee filters are blank", async () => {
  calls = [];
  const response = await route.POST(request({
    workspace,
    period: "2026-11",
    employeeName: "",
    employeeNumber: "",
  }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.selectedPayrollPeriod, "2026-11");
  const list = calls.find((call) => call.table === "workspace_payslips" && call.range);
  assert.ok(list.filters.some(([column, value]) => column === "payroll_period" && value === "2026-11"));
  assert.ok(!list.filters.some(([column]) => column === "employee_name" || column === "employee_number"));
});

test("invalid payroll periods and unauthorized searches fail before payslip queries", async () => {
  calls = [];
  const invalid = await route.POST(request({ workspace, period: "2026-13" }));
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 0);

  authorized = false;
  const denied = await route.POST(request({ workspace, period: "" }));
  assert.equal(denied.status, 403);
  assert.equal(calls.length, 0);
  authorized = true;
});
