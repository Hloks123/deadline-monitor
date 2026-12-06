/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { loadDocumentList } = require("./clientData.ts");
const { isDocumentAuditEvent, mapDocumentAuditEvent } = require("./workspaceAudit.ts");

test("Workspace audit fetches all scoped pages and maps recorded document actions", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  const calls = [];
  const event = { id: "event", actor_id: "member", entity_type: "document", entity_id: "doc",
    action: "version_uploaded", created_at: "2026-01-02T10:00:00Z" };
  global.fetch = async (url) => {
    calls.push(url);
    return { ok: true, json: async () => calls.length === 1
      ? { items: [event], nextCursor: "event" }
      : { items: [{ ...event, id: "next", entity_type: "folder", entity_id: "folder", action: "archive" }], nextCursor: null } };
  };
  const events = await loadDocumentList("workspace-a", "audit", isDocumentAuditEvent);
  assert.equal(events.length, 2);
  assert.ok(calls.every((url) => url.includes("workspace=workspace-a") && url.includes("kind=audit")));
  assert.ok(calls[1].includes("cursor=event"));
  const names = new Map([["doc", "Fictional file"]]);
  const folders = new Map([["folder", "Fictional folder"]]);
  const users = new Map([["member", "Member"]]);
  assert.equal(mapDocumentAuditEvent(events[0], names, folders, users).action, "Version uploaded");
  assert.equal(mapDocumentAuditEvent(events[0], names, folders, users).item, "Fictional file");
  assert.equal(mapDocumentAuditEvent(events[1], names, folders, users).action, "Deleted");
  assert.equal(mapDocumentAuditEvent(events[1], names, folders, users).item, "Fictional folder");
});

test("failed or malformed audit responses do not become empty histories", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async () => ({ ok: false, json: async () => ({ items: [], nextCursor: null }) });
  await assert.rejects(loadDocumentList("workspace-a", "audit", isDocumentAuditEvent));
  global.fetch = async () => ({ ok: true, json: async () => ({ items: [{}], nextCursor: null }) });
  await assert.rejects(loadDocumentList("workspace-a", "audit", isDocumentAuditEvent));
});
