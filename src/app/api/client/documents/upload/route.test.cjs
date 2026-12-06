/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
globalThis.AsyncLocalStorage = require("node:async_hooks").AsyncLocalStorage;
const { NextResponse } = require("next/server");
const { getCloneableBody } = require("next/dist/server/body-streams");
const { NodeNextRequest } = require("next/dist/server/base-http/node");
const { NextRequestAdapter } = require("next/dist/server/web/spec-extension/adapters/next-request");
const { unstable_doesMiddlewareMatch } = require("next/experimental/testing/server");

const workspace = "65648708-cf21-4de2-855f-814256f58e88";
const actor = "0b111111-1111-4111-8111-111111111111";
const documentId = "0b222222-2222-4222-8222-222222222222";
const versionId = "0b333333-3333-4333-8333-333333333333";
const key = "0b444444-4444-4444-8444-444444444444";
const leaseId = "0b555555-5555-4555-8555-555555555555";
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) request = path.resolve(__dirname, "..", "..", "..", "..", "..", `${request.slice(2)}.ts`);
  return resolve.call(this, request, parent, isMain, options);
};
const load = Module._load;
let calls = [];
let uploaded = [];
let reservationState = "ready";
let signedIn = true;
Module._load = function (request, parent, isMain) {
  if (request === "@/lib/admin/authorization") return {
    invalidRequest: (message) => NextResponse.json({ error: message }, { status: 400 }),
    adminServiceUnavailable: () => NextResponse.json({ error: "unavailable" }, { status: 503 }),
    safeBackendFailure: () => NextResponse.json({ error: "backend" }, { status: 500 }),
    requireSameOrigin: (req) => req.headers.get("origin") === new URL(req.url).origin
      ? null : NextResponse.json({ error: "origin" }, { status: 403 }),
  };
  if (request === "server-only") return {};
  if (request === "@/lib/supabase/server") return {
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: signedIn ? { id: actor } : null }, error: null }) },
      rpc: async (_name, args) => ({ data: args.target_organisation_id === workspace, error: null }),
    }),
  };
  if (request === "@/lib/documents/uploadRecovery") return { recoverAbandonedDocumentUploads: async () => "ok" };
  if (request === "@/lib/supabase/admin") return {
    createAdminClient: () => ({ rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "reserve_workspace_document_upload" && reservationState === "uploading") {
        return { data: { state: "uploading", leaseId, versionId, path: `${workspace}/${versionId}`, cleanupPaths: [] }, error: null };
      }
      if (name === "finalize_workspace_document_upload") return { data: { documentId, versionId }, error: null };
      return { data: { state: "ready", documentId, versionId }, error: null };
    }, storage: { from: () => ({ upload: async (objectPath, bytes) => {
      uploaded.push({ objectPath, size: bytes.length });
      return { error: null };
    } }) } }),
  };
  if (request === "@/lib/supabase/proxy") return { updateSession: () => NextResponse.next() };
  return load.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { POST } = require("./route.ts");
const { config } = require("../../../../../proxy.ts");
Module._load = load;

async function upload(size, options = {}) {
  calls = [];
  const server = http.createServer(async (req, res) => {
    try {
      if (options.forceProxy || unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: req.url })) {
        const clone = getCloneableBody(req);
        clone.cloneBodyStream().resume();
        await clone.finalize();
      }
      const next = new NodeNextRequest(req);
      next.url = `http://localhost:${server.address().port}${req.url}`;
      const response = await POST(NextRequestAdapter.fromNodeNextRequest(next, new AbortController().signal));
      res.writeHead(response.status, { "content-type": "application/json" });
      res.end(await response.text());
    } catch (error) {
      res.writeHead(500);
      res.end(String(error));
    }
  });
  await new Promise((resolveListen) => server.listen(0, "localhost", resolveListen));
  try {
    const origin = `http://localhost:${server.address().port}`;
    const form = new FormData();
    form.set("file", new File([new Uint8Array(size).fill(65)], "fictional.txt", { type: "text/plain" }));
    form.set("idempotencyKey", key);
    form.set("metadata", JSON.stringify({ folderId: options.folderId || null, documentId: options.documentId || null, displayName: "fictional.txt", category: "", issueDate: null, expiryDate: "2027-01-01", responsibleId: null, recordIds: [], allowDuplicate: false }));
    const response = await fetch(`${origin}/api/client/documents/upload?workspace=${options.workspace || workspace}`, {
      method: "POST", headers: { origin: options.origin || origin }, body: form,
    });
    return { status: response.status, body: await response.json(), calls };
  } finally { await new Promise((resolveClose) => server.close(resolveClose)); }
}

test("proxy truncation reproduces the reported error for uploads over 10 MiB", async () => {
  const small = await upload(1024);
  assert.equal(small.status, 200, JSON.stringify(small.body));
  const large = await upload(10 * 1024 * 1024 + 1024, { forceProxy: true });
  assert.equal(large.status, 400);
  assert.equal(large.body.error, "Invalid upload request.");
  assert.equal(large.calls.length, 0);
});

test("upload route bypasses proxy body cloning but other routes retain proxy", () => {
  for (const url of ["/api/client/documents/upload", `/api/client/documents/upload?workspace=${workspace}`]) {
    assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url }), false);
  }
  for (const url of ["/client/work", "/api/client/documents", "/api/client/documents/upload-other"]) {
    assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url }), true);
  }
});

test("the upload handler accepts the full allowed size and preserves request metadata", async () => {
  const result = await upload(50 * 1024 * 1024);
  assert.equal(result.status, 200);
  assert.equal(result.calls.length, 1);
  assert.equal(result.calls[0].args.request_metadata.expiryDate, "2027-01-01");
  assert.equal(result.calls[0].args.request_metadata.size, 50 * 1024 * 1024);
  assert.equal(result.calls[0].args.request_key, key);
});

test("oversized, cross-Workspace and cross-origin uploads remain rejected", async () => {
  assert.equal((await upload(50 * 1024 * 1024 + 1024 * 1024)).status, 413);
  const denied = await upload(16, { workspace: documentId });
  assert.equal(denied.status, 403);
  assert.equal(denied.calls.length, 0);
  const crossOrigin = await upload(16, { origin: "http://example.test" });
  assert.equal(crossOrigin.status, 403);
  assert.equal(crossOrigin.calls.length, 0);
  signedIn = false;
  try {
    const unauthenticated = await upload(16);
    assert.equal(unauthenticated.status, 401);
    assert.equal(unauthenticated.calls.length, 0);
  } finally { signedIn = true; }
});

test("finalization and an idempotent retry keep version metadata and upload only once", async () => {
  uploaded = []; reservationState = "uploading";
  try {
    const first = await upload(32, { documentId, folderId: leaseId });
    assert.equal(first.status, 201);
    assert.equal(first.calls[0].args.request_metadata.documentId, documentId);
    assert.equal(first.calls[0].args.request_metadata.expiryDate, "2027-01-01");
    assert.equal(first.calls[0].args.request_metadata.folderId, leaseId);
    reservationState = "ready";
    const retry = await upload(32, { documentId, folderId: leaseId });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.reused, true);
    assert.equal(retry.calls[0].args.request_key, key);
    assert.deepEqual(uploaded, [{ objectPath: `${workspace}/${versionId}`, size: 32 }]);
  } finally { reservationState = "ready"; }
});
