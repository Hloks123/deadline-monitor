/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const workspaceId = "65648708-cf21-4de2-855f-814256f58e88";
const organization = {
  name: "Fictional Workspace Company",
  workspace_type: "company",
  branding_settings: {
    primaryColor: "#123456",
    accentColor: "#654321",
    logoStoragePath: `${workspaceId}/branding/company-logo`,
    includePreparerBranding: true,
  },
};
let role = "client_administrator";
let patchedSettings = null;
const preparer = {
  preparer_name: "Fictional Authorised Preparer",
  preparer_logo_path: `${workspaceId}/preparer/preparer-logo`,
};
const admin = {
  from(table) {
    const query = {
      select() {
        return this;
      },
      eq(column, value) {
        assert.ok(column === "id" || column === "organisation_id");
        assert.equal(value, workspaceId);
        return this;
      },
      async maybeSingle() {
        return {
          data: table === "organisations" ? organization : preparer,
          error: null,
        };
      },
      update(value) {
        patchedSettings = value.branding_settings;
        return this;
      },
      async then(resolve) {
        resolve({ data: null, error: null });
      },
    };
    return query;
  },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/clientWorkApi") {
    return {
      authorizeClientWork: async (request) => role === "client_user" && request.method === "PATCH"
        ? { response: NextResponse.json({ error: "Manager-only." }, { status: 403 }) }
        : ({
        context: {
          membership: { organisationId: workspaceId, role },
          admin,
        },
      }),
    };
  }
  if (request === "@/lib/admin/authorization") return { requireSameOrigin: () => null };
  if (request === "@/lib/taskAttachmentValidation") {
    return { sanitizeTaskFileName: () => true, validateTaskEvidenceFile: () => null };
  }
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
const preparerRoute = require("./preparer/route.ts");
Module._load = originalLoad;

test.after(() => {
  if (originalFlag === undefined) delete process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
  else process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = originalFlag;
});

test("authorised Workspace branding loads while task capabilities are disabled", async () => {
  const response = await route.GET(new Request(
    `https://deadline-monitor.test/api/client/branding?workspace=${workspaceId}`,
  ));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    branding: {
      companyName: "Fictional Workspace Company",
      primaryColor: "#123456",
      accentColor: "#654321",
      hasLogo: true,
      includePreparerBranding: true,
    },
  });
});

test("authorised preparer details load while task capabilities are disabled", async () => {
  const response = await preparerRoute.GET(new Request(
    `https://deadline-monitor.test/api/client/branding/preparer?workspace=${workspaceId}`,
  ));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    preparer: { name: "Fictional Authorised Preparer", hasLogo: true },
  });
});

test("only the Company Workspace Manager can persist preparer-branding preference", async () => {
  role = "client_administrator";
  const managerResponse = await route.PATCH(new Request(
    `https://deadline-monitor.test/api/client/branding?workspace=${workspaceId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ includePreparerBranding: true }),
    },
  ));
  assert.equal(managerResponse.status, 200);
  assert.equal(patchedSettings.includePreparerBranding, true);

  role = "client_user";
  const memberResponse = await route.PATCH(new Request(
    `https://deadline-monitor.test/api/client/branding?workspace=${workspaceId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ includePreparerBranding: false }),
    },
  ));
  assert.equal(memberResponse.status, 403);
});

test("non-Company Workspaces reject and do not expose preparer preference", async () => {
  role = "client_administrator";
  const previousType = organization.workspace_type;
  organization.workspace_type = "project";
  organization.branding_settings.includePreparerBranding = true;
  try {
    const getResponse = await route.GET(new Request(
      `https://deadline-monitor.test/api/client/branding?workspace=${workspaceId}`,
    ));
    assert.equal(getResponse.status, 200);
    assert.equal((await getResponse.json()).branding.includePreparerBranding, false);

    const patchResponse = await route.PATCH(new Request(
      `https://deadline-monitor.test/api/client/branding?workspace=${workspaceId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ includePreparerBranding: true }),
      },
    ));
    assert.equal(patchResponse.status, 403);
  } finally {
    organization.workspace_type = previousType;
  }
});
