/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const actor = "0b111111-1111-4111-8111-111111111111";
let payrollAccess = true;
let calls = [];
let storageCalls = [];
let rpcCalls = [];
let savedParent = null;
let listRows = [];
let versionRows = [];
let editVersion = null;
let rpcError = null;
let storageUploadError = null;

function makeAdmin() {
  return {
    from(table) {
      const state = { table, filters: [] };
      const query = {
        select(columns, options) { state.columns = columns; state.selectOptions = options; return query; },
        eq(column, value) { state.filters.push([column, value]); return query; },
        is(column, value) { state.filters.push([column, value]); return query; },
        in(column, value) { state.filters.push([column, value]); return query; },
        ilike(column, value) { state.filters.push([column, value]); return query; },
        order(column, options) {
          state.orders = [...(state.orders || []), [column, options]];
          return query;
        },
        range(from, to) { state.range = [from, to]; return query; },
        limit(value) { state.limit = value; return query; },
        or(value) { state.or = value; return query; },
        update(value) { state.update = value; return query; },
        maybeSingle() {
          calls.push(state);
          if (table === "organisation_memberships") {
            return Promise.resolve({ data: { payroll_access: payrollAccess }, error: null });
          }
          if (table === "organisations") {
            return Promise.resolve({
              data: {
                name: "Fictional Workspace Company",
                branding_settings: { primaryColor: "#123456", accentColor: "#ABCDEF" },
              },
              error: null,
            });
          }
          if (table === "workspace_payslips" && state.update) {
            return Promise.resolve({ data: { id: state.filters.find(([key]) => key === "id")?.[1] }, error: null });
          }
          if (table === "workspace_payslips") return Promise.resolve({ data: savedParent, error: null });
          if (table === "workspace_payslip_versions") return Promise.resolve({ data: editVersion, error: null });
          return Promise.resolve({ data: null, error: null });
        },
      };
      query.then = (resolve, reject) => {
        calls.push(state);
        const data = table === "workspace_payslips" ? listRows :
          table === "workspace_payslip_versions" ? versionRows : [];
        return Promise.resolve({ data, count: data.length, error: null }).then(resolve, reject);
      };
      return query;
    },
    storage: {
      from(bucket) {
        return {
          upload: async (storagePath, bytes, options) => {
            storageCalls.push({ bucket, method: "upload", storagePath, bytes, options });
            return storageUploadError
              ? { data: null, error: storageUploadError }
              : { data: { path: storagePath }, error: null };
          },
          remove: async (paths) => {
            storageCalls.push({ bucket, method: "remove", paths });
            return { error: null };
          },
          download: async () => ({ data: null, error: new Error("No logo configured.") }),
        };
      },
    },
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      if (rpcError) return { data: null, error: rpcError };
      return { data: args.issues.map((issue) => ({ version_id: issue.version_id })), error: null };
    },
  };
}

const originalLoad = Module._load;
process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "true";
process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED = "true";
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/payslipServer") {
    return {
      payslipToolsEnabled: () => true,
      authorizePayrollOperation: async (request, body) => {
        const selected = new URL(request.url).searchParams.get("workspace") ?? body?.workspace;
        if (selected !== workspace) {
          return { response: NextResponse.json({ error: "Workspace denied." }, { status: 403 }) };
        }
        const admin = makeAdmin();
        const { data } = await admin.from("organisation_memberships")
          .select("payroll_access").eq("organisation_id", workspace)
          .eq("user_id", actor).eq("active", true).maybeSingle();
        if (data?.payroll_access !== true) {
          return { response: NextResponse.json({ error: "Payroll denied." }, { status: 403 }) };
        }
        return {
          context: {
            access: { userId: actor },
            membership: { organisationId: workspace, role: "client_administrator" },
            admin,
          },
        };
      },
    };
  }
  if (request === "@/lib/clientWorkApi") {
    return {
      authorizeClientWork: async (request, body) => {
        const selected = new URL(request.url).searchParams.get("workspace") ?? body?.workspace;
        if (selected !== workspace) {
          return { response: NextResponse.json({ error: "Workspace denied." }, { status: 403 }) };
        }
        return {
          context: {
            access: { userId: actor },
            membership: { organisationId: workspace, role: "client_administrator" },
            admin: makeAdmin(),
          },
        };
      },
      isUuid: (value) => typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
    };
  }
  if (request === "@/lib/admin/authorization") return {
    invalidRequest: (message) => NextResponse.json({ error: message }, { status: 400 }),
    isRecord: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    readJson: (request) => request.json().catch(() => null),
    requireSameOrigin: () => null,
    safeBackendFailure: () => NextResponse.json({ error: "backend" }, { status: 500 }),
  };
  if (request === "@/lib/payslipDocuments") {
    return originalLoad.call(
      this,
      path.resolve(__dirname, "../../../../lib/payslipDocuments.ts"),
      parent,
      isMain,
    );
  }
  if (request === "@/lib/payslipFileNames") {
    return originalLoad.call(
      this,
      path.resolve(__dirname, "../../../../lib/payslipFileNames.ts"),
      parent,
      isMain,
    );
  }
  if (request === "server-only") return {};
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const route = require(path.join(__dirname, "route.ts"));
const searchRoute = require(path.join(__dirname, "search", "route.ts"));
const editRoute = require(path.join(__dirname, "[payslipId]", "edit", "route.ts"));
Module._load = originalLoad;

const slip = {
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
  deductions: [{ description: "Employee loan", amount: 500 }],
};

function request(selectedWorkspace = workspace, payslips = [slip], extra = {}) {
  return new Request(
    `http://localhost/api/client/payslips?workspace=${selectedWorkspace}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ design: "modern", includePreparer: false, payslips, ...extra }),
    },
  );
}

test("payslip generation denies users without explicit payroll permission", async () => {
  payrollAccess = false;
  calls = [];
  const response = await route.POST(request());
  assert.equal(response.status, 403);
  assert.equal(calls.some((call) => call.table === "organisations"), false);
  payrollAccess = true;
});

test("payslip generation fails closed for a different Workspace selection", async () => {
  const response = await route.POST(request("39c6786d-9b20-438f-8e64-a079682a0648"));
  assert.equal(response.status, 403);
  assert.equal(calls.some((call) => call.table === "organisations"), false);
});

test("an authorised payroll user receives a private individual PDF download", async () => {
  calls = [];
  storageCalls = [];
  rpcCalls = [];
  storageUploadError = null;
  const response = await route.POST(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.match(response.headers.get("content-disposition"), /filename="EMP-001_Fictional_Employee_2026-12\.pdf"/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.ok(bytes.toString("latin1").startsWith("%PDF-"));
  assert.ok(calls.some((call) => call.table === "organisation_memberships" &&
    call.filters.some(([column, value]) => column === "organisation_id" && value === workspace) &&
    call.filters.some(([column, value]) => column === "user_id" && value === actor)));
  assert.ok(storageCalls.some((call) => call.bucket === "workspace-payslips" && call.method === "upload"));
  assert.equal(rpcCalls[0].name, "save_workspace_payslip_versions_v2");
  assert.equal(rpcCalls[0].args.issues[0].employee_name, slip.employeeName);
  assert.equal(rpcCalls[0].args.issues[0].employee_number, slip.employeeNumber);
  assert.equal(rpcCalls[0].args.issues[0].payroll_period, slip.payrollPeriod);
  assert.deepEqual(rpcCalls[0].args.issues[0].payroll_data, {
    employee_name: slip.employeeName,
    employee_id: slip.employeeId,
    employee_number: slip.employeeNumber,
    income_tax_number: slip.incomeTaxNumber,
    payroll_period: slip.payrollPeriod,
    currency: slip.currency,
    department: slip.department,
    payment_date: slip.paymentDate,
    frequency: slip.frequency,
    earnings: slip.earnings,
    deductions: slip.deductions,
  });
  assert.match(rpcCalls[0].args.issues[0].checksum, /^[0-9a-f]{64}$/);
  assert.equal(rpcCalls[0].args.issues[0].income_tax_number, slip.incomeTaxNumber);
});

test("payslip storage failures log only a safe stage and backend code", async () => {
  storageCalls = [];
  storageUploadError = { statusCode: "403", message: "do not log this payload" };
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    const response = await route.POST(request());
    assert.equal(response.status, 500);
    assert.deepEqual(logged[0][1], {
      workspaceId: workspace,
      failureStage: "storage_upload",
      backendCode: "403",
      errorName: "Error",
    });
  } finally {
    console.error = originalError;
    storageUploadError = null;
  }
});

test("payslip metadata failures log their safe stage and backend code", async () => {
  rpcCalls = [];
  rpcError = { code: "42501", message: "do not log this payload" };
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    const response = await route.POST(request());
    assert.equal(response.status, 500);
    assert.deepEqual(logged[0][1], {
      workspaceId: workspace,
      failureStage: "metadata_rpc",
      backendCode: "42501",
      errorName: "Error",
    });
  } finally {
    console.error = originalError;
    rpcError = null;
  }
});

test("bulk payslip generation returns a private ZIP and invalid deductions are rejected", async () => {
  const response = await route.POST(request(workspace, [
    slip,
    { ...slip, employeeName: "Another Fictional Employee", employeeNumber: "EMP-002" },
  ]));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/zip");
  assert.equal(Buffer.from(await response.arrayBuffer()).readUInt32LE(0), 0x04034b50);

  const invalid = await route.POST(request(workspace, [{
    ...slip,
    deductions: [{ description: "Exceeds earnings", amount: 26000 }],
  }]));
  assert.equal(invalid.status, 400);
});

test("saved payslip search is payroll-authorised, Workspace-scoped and period-filtered", async () => {
  const paySlipId = "2d111111-1111-4111-8111-111111111111";
  listRows = [{ id: paySlipId, employee_name: slip.employeeName, employee_number: slip.employeeNumber, payroll_period: slip.payrollPeriod, created_at: "2026-12-09T10:00:00Z" }];
  versionRows = [{ id: "3d111111-1111-4111-8111-111111111111", payslip_id: paySlipId, version_number: 1, design: "modern", generated_at: "2026-12-09T10:00:00Z", generated_by: actor, original_filename: "payslip-2026-12-1.pdf" }];
  const response = await searchRoute.POST(new Request("http://localhost/api/client/payslips/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace, period: "2026-12", employeeName: "Fictional" }),
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const result = await response.json();
  assert.equal(result.payslips[0].versions[0].version_number, 1);
  assert.equal(result.total, 1);
  assert.equal(result.page, 1);
  assert.ok(calls.some((call) => call.table === "workspace_payslips" &&
    call.filters.some(([column, value]) => column === "organisation_id" && value === workspace) &&
    call.filters.some(([column, value]) => column === "payroll_period" && value === "2026-12") &&
    call.filters.some(([column, value]) => column === "employee_name" && value === "%Fictional%")));
  const listCall = calls.find((call) => call.table === "workspace_payslips" && call.range);
  assert.deepEqual(listCall.range, [0, 9]);
  assert.deepEqual(listCall.orders[0], ["created_at", { ascending: false }]);
  assert.deepEqual(listCall.selectOptions, { count: "exact" });
});

test("saved payslip search supports bounded pagination and allowlisted sorting", async () => {
  calls = [];
  listRows = [];
  versionRows = [];
  const response = await searchRoute.POST(new Request("http://localhost/api/client/payslips/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspace,
      search: "",
      period: "",
      page: 2,
      pageSize: 25,
      sortBy: "employee_name",
      sortDescending: false,
    }),
  }));
  assert.equal(response.status, 200);
  const listCall = calls.find((call) => call.table === "workspace_payslips" && call.range);
  assert.deepEqual(listCall.range, [25, 49]);
  assert.deepEqual(listCall.orders[0], ["employee_name", { ascending: true }]);

  const invalid = await searchRoute.POST(new Request("http://localhost/api/client/payslips/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspace,
      search: "",
      period: "",
      sortBy: "payroll_data",
    }),
  }));
  assert.equal(invalid.status, 400);
});

test("regeneration is saved as a new version of the same employee and period", async () => {
  const parentId = "4d111111-1111-4111-8111-111111111111";
  savedParent = {
    id: parentId,
    employee_name: slip.employeeName,
    employee_number: slip.employeeNumber,
    payroll_period: slip.payrollPeriod,
  };
  rpcCalls = [];
  const response = await route.POST(request(workspace, [slip], { versionOfPayslipId: parentId }));
  assert.equal(response.status, 200);
  assert.equal(rpcCalls[0].args.version_of, parentId);
  assert.equal(rpcCalls[0].name, "save_workspace_payslip_versions_v2");
  savedParent = null;
});

test("duplicate employee identifiers and employee-period slips return a conflict", async () => {
  storageCalls = [];
  rpcCalls = [];
  rpcError = { code: "23505" };
  const response = await route.POST(request(workspace, [{
    ...slip,
    employeeId: "0001234567890",
    incomeTaxNumber: "1234567890",
  }]));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /duplicate employee identifier/i);
  assert.ok(storageCalls.some((call) => call.method === "remove"));
  rpcError = null;
});

test("payroll-authorised users can load the latest version for editing", async () => {
  const payslipId = "6d111111-1111-4111-8111-111111111111";
  savedParent = { id: payslipId };
  editVersion = {
    design: "classic",
    payroll_data: {
      employee_name: slip.employeeName,
      employee_id: slip.employeeId,
      employee_number: slip.employeeNumber,
      income_tax_number: slip.incomeTaxNumber,
      payroll_period: slip.payrollPeriod,
      currency: slip.currency,
      department: slip.department,
      payment_date: slip.paymentDate,
      frequency: slip.frequency,
      earnings: slip.earnings,
      deductions: slip.deductions,
    },
  };
  const response = await editRoute.GET(
    new Request(`http://localhost/api/client/payslips/${payslipId}/edit?workspace=${workspace}`),
    { params: Promise.resolve({ payslipId }) },
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const result = await response.json();
  assert.deepEqual(result.payslip, slip);
  assert.equal(result.design, "classic");
  savedParent = null;
  editVersion = null;
});

test("duplicate employee-period entries cannot create accidental duplicate issue versions in one batch", async () => {
  storageCalls = [];
  rpcCalls = [];
  const response = await route.POST(request(workspace, [
    slip,
    { ...slip, employeeName: "A corrected name" },
  ]));
  assert.equal(response.status, 400);
  assert.equal(storageCalls.length, 0);
  assert.equal(rpcCalls.length, 0);
});

test("payslip listing denies users without specific payroll permission", async () => {
  payrollAccess = false;
  calls = [];
  const response = await route.GET(new Request(`http://localhost/api/client/payslips?workspace=${workspace}`));
  assert.equal(response.status, 403);
  assert.equal(calls.some((call) => call.table === "workspace_payslips"), false);
  payrollAccess = true;
});

test("saved payslip removal requires payroll permission and retains a soft-delete record", async () => {
  const payslipId = "5d111111-1111-4111-8111-111111111111";
  const deletionRequest = () => new Request(
    `http://localhost/api/client/payslips?workspace=${workspace}`,
    {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payslipId }),
    },
  );
  payrollAccess = false;
  calls = [];
  const denied = await route.DELETE(deletionRequest());
  assert.equal(denied.status, 403);
  assert.equal(calls.some((call) => call.table === "workspace_payslips"), false);
  payrollAccess = true;
  calls = [];
  const response = await route.DELETE(deletionRequest());
  assert.equal(response.status, 200);
  const deletion = calls.find((call) => call.table === "workspace_payslips" && call.update);
  assert.equal(deletion.update.deleted_by, actor);
  assert.ok(deletion.update.deleted_at);
  assert.ok(deletion.filters.some(([column, value]) => column === "organisation_id" && value === workspace));
  assert.ok(deletion.filters.some(([column, value]) => column === "id" && value === payslipId));
});
