/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const versionId = "3d111111-1111-4111-8111-111111111111";
const payslipId = "2d111111-1111-4111-8111-111111111111";
let authorized = true;
let selectedWorkspace = workspace;
let queried = [];
let downloaded = [];

const originalLoad = Module._load;
process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "true";
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/payslipServer") {
    return {
      payslipToolsEnabled: () => true,
      authorizePayrollOperation: async () => authorized
        ? { context: { membership: { organisationId: selectedWorkspace }, admin: makeAdmin() } }
        : { response: NextResponse.json({ error: "Payroll denied." }, { status: 403 }) },
    };
  }
  if (request === "@/lib/clientWorkApi") {
    return { isUuid: (value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value) };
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
const route = require(path.join(__dirname, "versions", "[versionId]", "route.ts"));
Module._load = originalLoad;

function makeAdmin() {
  return {
    from(table) {
      const state = { table, filters: [] };
      const query = {
        select() { return query; },
        eq(column, value) { state.filters.push([column, value]); return query; },
        is(column, value) { state.filters.push([column, value]); return query; },
        maybeSingle() {
          queried.push(state);
          if (table === "workspace_payslip_versions") return Promise.resolve({
            data: { id: versionId, payslip_id: payslipId, storage_path: `${workspace}/${versionId}`, original_filename: "payslip-2026-12-1.pdf", content_type: "application/pdf", version_number: 1 },
            error: null,
          });
          return Promise.resolve({
            data: {
              id: payslipId,
              employee_name: "Test Employee",
              employee_number: "EMP-1",
              payroll_period: "2026-12",
            },
            error: null,
          });
        },
      };
      return query;
    },
    storage: {
      from(bucket) {
        return {
          download: async (storagePath) => {
            downloaded.push({ bucket, storagePath });
            return { data: new Blob([Buffer.from("%PDF-fictional")]), error: null };
          },
        };
      },
    },
  };
}

function request(workspaceId = workspace, disposition = "inline") {
  return new Request(
    `http://localhost/api/client/payslips/versions/${versionId}?workspace=${workspaceId}&disposition=${disposition}`,
  );
}

test("saved payslip download is denied without payroll permission", async () => {
  authorized = false;
  queried = [];
  downloaded = [];
  const response = await route.GET(request(), { params: Promise.resolve({ versionId }) });
  assert.equal(response.status, 403);
  assert.equal(queried.length, 0);
  assert.equal(downloaded.length, 0);
  authorized = true;
});

test("saved payslip download refuses a different Workspace before storage access", async () => {
  selectedWorkspace = "39c6786d-9b20-438f-8e64-a079682a0648";
  queried = [];
  downloaded = [];
  const response = await route.GET(request(), { params: Promise.resolve({ versionId }) });
  assert.equal(response.status, 403);
  assert.equal(queried.length, 0);
  assert.equal(downloaded.length, 0);
  selectedWorkspace = workspace;
});

test("authorized payslip preview streams only from the private payroll bucket", async () => {
  queried = [];
  downloaded = [];
  const response = await route.GET(request(), { params: Promise.resolve({ versionId }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(response.headers.get("content-disposition"), /^inline;/);
  assert.match(response.headers.get("content-disposition"), /EMP-1_Test_Employee_2026-12\.pdf/);
  assert.deepEqual(downloaded, [{
    bucket: "workspace-payslips",
    storagePath: `${workspace}/${versionId}`,
  }]);
  assert.ok(queried.every((query) => query.filters.some(([column, value]) =>
    column === "organisation_id" && value === workspace)));
});
