/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");

const workspaceId = "65648708-cf21-4de2-855f-814256f58e88";
let access = {
  status: "authorized",
  platformRoles: [],
  memberships: [{ organisationId: workspaceId, role: "client_administrator" }],
};
let adminCalls = 0;
const organization = {
  id: workspaceId,
  name: "Fictional Workspace Company",
  branding_settings: {
    primaryColor: "#123456",
    accentColor: "#654321",
    logoStoragePath: `${workspaceId}/branding/company-logo`,
    logoContentType: "image/png",
  },
};
const preparer = {
  preparer_name: "Fictional Authorised Preparer",
  preparer_logo_path: `${workspaceId}/preparer/preparer-logo`,
  preparer_logo_content_type: "image/png",
};
const logoBytes = new Uint8Array([1, 2, 3]);
const admin = {
  from(table) {
    const query = {
      select() { return this; },
      eq() { return this; },
      async maybeSingle() {
        adminCalls += 1;
        if (table === "organisations") return { data: organization, error: null };
        if (table === "organisation_document_branding") return { data: preparer, error: null };
        return { data: null, error: new Error("Unexpected table") };
      },
    };
    return query;
  },
  storage: {
    from(bucket) {
      assert.equal(bucket, "workspace-task-attachments");
      return {
        async download(assetPath) {
          assert.ok(assetPath.startsWith(`${workspaceId}/`));
          return { data: new Blob([logoBytes]), error: null };
        },
      };
    },
  },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/auth/workspace") return { getWorkspaceAccess: async () => access };
  if (request === "@/lib/supabase/admin") return { createAdminClient: () => admin };
  if (request === "@/lib/supabase/server") return { createClient: async () => ({}) };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  filename,
);
const originalFlag = process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "false";
const route = require("./route.ts");
Module._load = originalLoad;

test.after(() => {
  if (originalFlag === undefined) delete process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
  else process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = originalFlag;
});

test("report branding loads selected Workspace and preparer metadata when task capabilities are disabled", async () => {
  adminCalls = 0;
  const response = await route.GET(new Request(`https://deadline-monitor.test/api/reports/branding?workspace=${workspaceId}`));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    branding: {
      companyName: "Fictional Workspace Company",
      primaryColor: "#123456",
      accentColor: "#654321",
      hasLogo: true,
    },
    preparer: { name: "Fictional Authorised Preparer", hasLogo: true },
  });
  assert.equal(adminCalls, 2);
});

test("report branding rejects a Workspace outside the user's memberships", async () => {
  adminCalls = 0;
  access = {
    status: "authorized",
    platformRoles: [],
    memberships: [{ organisationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", role: "assistant_consultant" }],
  };
  const response = await route.GET(new Request(`https://deadline-monitor.test/api/reports/branding?workspace=${workspaceId}`));
  assert.equal(response.status, 403);
  assert.equal(adminCalls, 0);
  access = {
    status: "authorized",
    platformRoles: [],
    memberships: [{ organisationId: workspaceId, role: "client_administrator" }],
  };
});

test("report branding logo downloads remain Workspace-path scoped and private", async () => {
  const response = await route.GET(new Request(`https://deadline-monitor.test/api/reports/branding?workspace=${workspaceId}&asset=preparer`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), logoBytes);
});
