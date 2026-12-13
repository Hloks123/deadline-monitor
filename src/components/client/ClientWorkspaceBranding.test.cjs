/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const test = require("node:test");
const ts = require("typescript");

const workspaceId = "65648708-cf21-4de2-855f-814256f58e88";
const originalFlag = process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = "false";

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "next/image") {
    return {
      __esModule: true,
      default: ({ alt, ...props }) => React.createElement("img", { alt, ...props }),
    };
  }
  if (request === "@/components/client/useClientWorkspaceData") {
    return {
      __esModule: true,
      default: () => ({ role: "client_administrator", authOrganisationId: workspaceId }),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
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
const Branding = require("./ClientWorkspaceBranding.tsx").default;
Module._load = originalLoad;

test.after(() => {
  if (originalFlag === undefined) delete process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED;
  else process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED = originalFlag;
});

test("Team and Access branding remains visible when task capabilities are disabled", () => {
  const html = renderToStaticMarkup(React.createElement(Branding, { workspaceId }));
  assert.match(html, /Workspace branding/);
});
