import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
const app = process.env.DOCUMENT_PILOT_APP_URL ?? "http://localhost:3307";
if (url !== "http://127.0.0.1:55421" || !publishable || !service ||
    process.env.DOCUMENT_PILOT_DISPOSABLE !== "dm-phase4-recovery") {
  throw new Error("This pilot requires the explicitly designated disposable local stack.");
}
const bindings = JSON.parse(execFileSync("docker", [
  "inspect", "supabase_db_dm-phase4-recovery", "--format", "{{json .HostConfig.PortBindings}}",
], { encoding: "utf8" }));
const apiBindings = JSON.parse(execFileSync("docker", [
  "inspect", "supabase_kong_dm-phase4-recovery", "--format", "{{json .HostConfig.PortBindings}}",
], { encoding: "utf8" }));
if (bindings["5432/tcp"]?.[0]?.HostPort !== "55422" || apiBindings["8000/tcp"]?.[0]?.HostPort !== "55421") {
  throw new Error("The disposable containers are not bound to the expected ports.");
}
const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const suffix = randomUUID().slice(0, 8);
async function workspace(name) {
  const { data, error } = await admin.from("organisations")
    .insert({ name: `${name} ${suffix}`, status: "active", service_package: "starter" }).select("id").single();
  if (error || !data) throw new Error("Could not create fictional Workspace.");
  return data.id;
}
async function user(name, organisation, role) {
  const email = `document-recovery-${name}-${suffix}@example.test`;
  const password = randomBytes(32).toString("base64url");
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error("Could not create fictional account.");
  if (organisation && role) {
    const membership = await admin.from("organisation_memberships").insert({
      organisation_id: organisation, user_id: data.user.id, role, active: true,
    });
    if (membership.error) throw new Error("Could not create fictional membership.");
  }
  const jar = new Map();
  const client = createServerClient(url, publishable, {
    cookies: {
      getAll: () => [...jar].map(([cookieName, value]) => ({ name: cookieName, value })),
      setAll: (cookies) => cookies.forEach(({ name: cookieName, value }) =>
        value ? jar.set(cookieName, value) : jar.delete(cookieName)),
    },
  });
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error || !jar.size) throw new Error("Could not sign into fictional account.");
  return { id: data.user.id, client, cookie: [...jar].map(([cookieName, value]) => `${cookieName}=${value}`).join("; ") };
}
const metadata = {
  folderId: null, documentId: null, displayName: "Fictional file", category: "Test",
  issueDate: null, expiryDate: null, responsibleId: null, recordIds: [], allowDuplicate: false,
};
const text = "fictional recovery test";
const requestMetadata = {
  ...metadata, filename: "fictional.txt", size: Buffer.byteLength(text), contentType: "text/plain",
  checksum: createHash("sha256").update(text).digest("hex"),
};
async function upload(actor, workspaceId, requestKey, payload = text, filename = "fictional.txt", uploadMetadata = metadata) {
  const form = new FormData();
  form.set("file", new Blob([payload], { type: "text/plain" }), filename);
  form.set("idempotencyKey", requestKey);
  form.set("metadata", JSON.stringify(uploadMetadata));
  const response = await fetch(`${app}/api/client/documents/upload?workspace=${workspaceId}`, {
    method: "POST", headers: { Cookie: actor.cookie, Origin: app }, body: form,
  });
  return { status: response.status, result: await response.json() };
}
async function download(actor, workspaceId, versionId) {
  const response = await fetch(`${app}/api/client/documents/download?workspace=${workspaceId}&version=${versionId}`,
    { headers: { Cookie: actor.cookie } });
  return { status: response.status, body: await response.text() };
}
async function update(actor, body) {
  const response = await fetch(`${app}/api/client/documents`, {
    method: "PATCH", headers: { Cookie: actor.cookie, Origin: app, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, result: await response.json() };
}
async function createBatch(actor, workspaceId, batchId) {
  const response = await fetch(`${app}/api/client/documents`, {
    method: "POST", headers: { Cookie: actor.cookie, Origin: app, "Content-Type": "application/json" },
    body: JSON.stringify({ operation: "createBatch", workspace: workspaceId, batchId }),
  });
  return { status: response.status, result: await response.json() };
}
async function list(actor, workspaceId, kind) {
  const response = await fetch(`${app}/api/client/documents?workspace=${workspaceId}&kind=${kind}`,
    { headers: { Cookie: actor.cookie } });
  return { status: response.status, result: await response.json() };
}
const a = await workspace("Fictional recovery A");
const b = await workspace("Fictional recovery B");
const manager = await user("manager", a, "client_administrator");
const member = await user("member", a, "client_user");
const unrelated = await user("unrelated", b, "client_user");
const administrator = await user("administrator", null, null);
assert.ifError((await admin.from("platform_roles").insert({ user_id: administrator.id, role: "administrator" })).error);
assert.equal((await list(administrator, a, "documents")).status, 403);
assert.equal((await createBatch(administrator, a, randomUUID())).status, 403);
const key = randomUUID();
const reservation = await admin.rpc("reserve_workspace_document_upload", {
  target_workspace: a, actor: manager.id, request_key: key, request_metadata: requestMetadata,
});
assert.ifError(reservation.error);
const old = reservation.data;
assert.equal(old.state, "uploading");
assert.ifError((await admin.storage.from("workspace-documents").upload(old.path, text, { contentType: "text/plain" })).error);
assert.ok((await manager.client.storage.from("workspace-documents").download(old.path)).error);
assert.ok((await unrelated.client.storage.from("workspace-documents").download(old.path)).error);
assert.notEqual((await fetch(`${url}/storage/v1/object/public/workspace-documents/${old.path}`)).status, 200);
const expired = await admin.from("workspace_document_upload_staging")
  .update({ lease_started_at: new Date(Date.now() - 6 * 60 * 1000).toISOString() })
  .eq("organisation_id", a).eq("idempotency_key", key);
assert.ifError(expired.error);
const first = await upload(manager, a, key);
assert.equal(first.status, 201, JSON.stringify(first.result));
assert.ok((await admin.storage.from("workspace-documents").download(old.path)).error);
const batchId = randomUUID();
assert.equal((await createBatch(manager, a, batchId)).status, 201);
assert.equal((await createBatch(manager, a, batchId)).status, 201);
const history = {
  workspace: a, operation: "uploadResult", batchId, idempotencyKey: key,
  filename: "fictional.txt", status: "pending", versionId: null, errorCode: null,
};
assert.equal((await update(manager, history)).status, 200);
assert.equal((await update(manager, { ...history, status: "uploaded", versionId: first.result.versionId })).status, 200);
assert.equal((await update(manager, { ...history, status: "failed", errorCode: "interrupted" })).status, 200);
const durableResults = await list(manager, a, "results");
assert.equal(durableResults.result.items.find((item) => item.idempotency_key === key)?.status, "uploaded");
const current = await download(member, a, first.result.versionId);
assert.equal(current.status, 200);
assert.equal(current.body, text);
const memberUpload = await upload(member, a, randomUUID(), `fictional member upload ${randomUUID()}`, "member-upload.txt");
assert.equal(memberUpload.status, 201, JSON.stringify(memberUpload.result));
assert.equal((await download(manager, a, memberUpload.result.versionId)).status, 200);

// Model an old request that finishes its storage write after an earlier cleanup, then crashes.
assert.ifError((await admin.storage.from("workspace-documents").upload(old.path, text, { contentType: "text/plain" })).error);
assert.ok((await member.client.storage.from("workspace-documents").download(old.path)).error);
const retry = await upload(manager, a, key);
assert.equal(retry.status, 200);
assert.equal(retry.result.reused, true);
assert.equal(retry.result.versionId, first.result.versionId);
assert.ok((await admin.storage.from("workspace-documents").download(old.path)).error);
assert.equal((await download(manager, a, first.result.versionId)).body, text);
assert.equal((await download(unrelated, a, first.result.versionId)).status, 403);
assert.equal((await download(unrelated, b, first.result.versionId)).status, 404);
const raceText = `fictional duplicate race ${randomUUID()}`;
const race = await Promise.all([
  upload(manager, a, randomUUID(), raceText, "race-a.txt"),
  upload(manager, a, randomUUID(), raceText, "race-b.txt"),
]);
assert.equal(race.filter((result) => result.status === 201).length, 1, JSON.stringify(race));
assert.equal(race.filter((result) => result.status === 409).length, 1, JSON.stringify(race));
const versionRaceText = `fictional version race ${randomUUID()}`;
const versionMetadata = { ...metadata, documentId: first.result.documentId };
const versionRace = await Promise.all([
  upload(manager, a, randomUUID(), versionRaceText, "version-race.txt", versionMetadata),
  upload(manager, a, randomUUID(), versionRaceText, "version-race.txt", versionMetadata),
]);
assert.equal(versionRace.filter((result) => result.status === 201).length, 1, JSON.stringify(versionRace));
assert.equal(versionRace.filter((result) => result.status === 409).length, 1, JSON.stringify(versionRace));

const edit = await update(member, {
  workspace: a, operation: "metadata", renewal: "pending",
  metadata: { ...metadata, documentId: first.result.documentId, responsibleId: member.id, expiryDate: "2030-01-01" },
});
assert.equal(edit.status, 200, JSON.stringify(edit.result));
assert.equal((await update(unrelated, { workspace: a, operation: "archive", documentId: first.result.documentId })).status, 403);
assert.equal((await update(member, {
  workspace: a, operation: "metadata", renewal: "none",
  metadata: { ...metadata, documentId: first.result.documentId, responsibleId: unrelated.id },
})).status, 400);
const requirement = await update(member, { workspace: a, operation: "requirement", requirementId: null,
  documentId: null, name: "Fictional certificate", remove: false });
assert.equal(requirement.status, 200, JSON.stringify(requirement.result));
const requirements = await list(manager, a, "requirements");
assert.equal(requirements.status, 200);
assert.ok(requirements.result.items.some((item) => item.id === requirement.result.result && item.document_id === null));
assert.equal((await update(manager, { workspace: a, operation: "requirement",
  requirementId: requirement.result.result, documentId: first.result.documentId,
  name: "Fictional certificate", remove: false })).status, 200);
const record = await admin.from("organisation_records").insert({
  organisation_id: a, name: "Fictional monitored record", category: "COIDA",
  expiry_date: "2030-01-01", status: "Current", risk: "Low", escalation_level: "Normal",
}).select("id").single();
assert.ifError(record.error);
assert.equal((await update(member, { workspace: a, operation: "link",
  documentId: first.result.documentId, recordId: record.data.id })).status, 200);
assert.ok((await list(member, a, "links")).result.items.some((item) => item.record_id === record.data.id));
assert.equal((await update(manager, { workspace: a, operation: "unlink",
  documentId: first.result.documentId, recordId: record.data.id })).status, 200);
assert.equal((await update(member, { workspace: a, operation: "archive", documentId: first.result.documentId })).status, 200);
assert.equal((await update(manager, { workspace: a, operation: "restore", documentId: first.result.documentId })).status, 200);
const audit = await list(manager, a, "audit");
for (const action of ["metadata_updated", "link_created", "link_removed", "archived", "restored"]) {
  assert.ok(audit.result.items.some((item) => item.entity_id === first.result.documentId && item.action === action), action);
}
assert.equal((await list(unrelated, a, "documents")).status, 403);
assert.equal((await download(member, a, first.result.versionId)).body, text);
assert.ifError((await admin.from("organisation_memberships").insert({
  organisation_id: a, user_id: administrator.id, role: "client_user", active: true,
})).error);
const adminDocuments = await list(administrator, a, "documents");
assert.equal(adminDocuments.status, 200);
assert.ok(adminDocuments.result.items.every((item) => item.organisation_id === a));
assert.equal((await list(administrator, b, "documents")).status, 403);
assert.ifError((await admin.from("organisation_memberships").update({ active: false })
  .eq("organisation_id", a).eq("user_id", administrator.id)).error);
assert.equal((await list(administrator, a, "documents")).status, 403);
console.log("PASS: recovery, retry history, concurrent duplicate/version fencing, private downloads, explicit Administrator membership and Workspace isolation");
