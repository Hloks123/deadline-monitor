import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { adminServiceUnavailable, invalidRequest, requireSameOrigin, safeBackendFailure } from "@/lib/admin/authorization";
import { requireDocumentWorkspace } from "@/lib/documents/server";
import { recoverAbandonedDocumentUploads } from "@/lib/documents/uploadRecovery";
import { MAX_DOCUMENT_BYTES, parseDocumentUploadInput, validDocumentId, validateDocumentFile } from "@/lib/documents/uploadValidation";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const bucket = "workspace-documents";

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const workspace = new URL(request.url).searchParams.get("workspace");
  if (!validDocumentId(workspace)) return invalidRequest("Select a valid Workspace.");
  const length = request.headers.get("content-length");
  if (!length || !/^\d+$/.test(length) || Number(length) > MAX_DOCUMENT_BYTES + 1024 * 1024) {
    return NextResponse.json({ error: "Upload size is unavailable or exceeds the limit." }, { status: 413 });
  }
  const access = await requireDocumentWorkspace(workspace);
  if ("response" in access) return access.response;

  let form: FormData;
  try { form = await request.formData(); } catch { return invalidRequest("Invalid upload request."); }
  const file = form.get("file");
  const key = form.get("idempotencyKey");
  const metadataValue = form.get("metadata");
  if (!(file instanceof File) || !validDocumentId(key) || typeof metadataValue !== "string" ||
      metadataValue.length > 20000 || file.size === 0 || file.size > MAX_DOCUMENT_BYTES) {
    return invalidRequest("Invalid file or upload details.");
  }
  let parsed: unknown;
  try { parsed = JSON.parse(metadataValue); } catch { return invalidRequest("Invalid upload details."); }
  const metadata = parseDocumentUploadInput(parsed);
  if (!metadata) return invalidRequest("Invalid document details.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let contentType: string;
  try { contentType = validateDocumentFile(file.name, bytes); } catch (error) {
    return invalidRequest(error instanceof Error ? error.message : "Invalid file.");
  }
  const requestMetadata = {
    ...metadata, filename: file.name, size: bytes.length, contentType,
    checksum: createHash("sha256").update(bytes).digest("hex"),
  };
  const admin = createAdminClient();
  if (!admin) return adminServiceUnavailable();
  const actor = access.userId;
  const recovery = await recoverAbandonedDocumentUploads(admin, workspace, actor);
  if (recovery === "denied") return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
  if (recovery === "failed") return NextResponse.json({ error: "Previous upload recovery failed. Retry later." }, { status: 503 });
  const { data: reservation, error: reservationError } = await admin.rpc("reserve_workspace_document_upload", {
    target_workspace: workspace, actor, request_key: key, request_metadata: requestMetadata,
  });
  if (reservationError?.code === "42501") return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
  if (reservationError?.code === "23505") return NextResponse.json({ error: "This upload key belongs to a different file or request." }, { status: 409 });
  if (reservationError || !reservation || typeof reservation !== "object") return safeBackendFailure();
  if (reservation.state === "ready" && validDocumentId(reservation.documentId) && validDocumentId(reservation.versionId)) {
    return NextResponse.json({ documentId: reservation.documentId, versionId: reservation.versionId, reused: true });
  }
  if (reservation.state === "busy") return NextResponse.json({ error: "This upload is already in progress. Retry later." }, { status: 409 });
  if (reservation.state !== "uploading" || !validDocumentId(reservation.leaseId) ||
      !validDocumentId(reservation.versionId) ||
      reservation.path !== `${workspace}/${reservation.versionId}` ||
      !Array.isArray(reservation.cleanupPaths) ||
      !reservation.cleanupPaths.every((item: unknown) => typeof item === "string" &&
        item.startsWith(`${workspace}/`) && validDocumentId(item.slice(workspace.length + 1)))) {
    return safeBackendFailure();
  }
  const lease = reservation.leaseId;
  const path = reservation.path;
  async function abortUpload() {
    const { data: canRemove, error: abortError } = await admin!.rpc("fail_workspace_document_upload", {
      target_workspace: workspace, actor, request_key: key, lease, attempt_version: reservation.versionId,
    });
    if (abortError || typeof canRemove !== "boolean") return false;
    if (!canRemove) return true;
    const { error } = await admin!.storage.from(bucket).remove([path]);
    return !error;
  }
  if (reservation.cleanupPaths.length) {
    const { error } = await admin.storage.from(bucket).remove(reservation.cleanupPaths);
    if (error) {
      await abortUpload();
      return NextResponse.json({ error: "Previous upload cleanup failed. Retry later." }, { status: 503 });
    }
    const { data: acknowledged, error: acknowledgeError } = await admin.rpc("ack_workspace_document_upload_cleanup", {
      target_workspace: workspace, actor, request_key: key, lease,
    });
    if (acknowledgeError || acknowledged !== true) {
      await abortUpload();
      return NextResponse.json({ error: "Previous upload cleanup could not be confirmed. Retry later." }, { status: 503 });
    }
  }
  const { error: uploadError } = await admin.storage.from(bucket).upload(path, bytes, {
    contentType, upsert: false,
  });
  if (uploadError) {
    const cleaned = await abortUpload();
    return NextResponse.json({ error: cleaned ? "Upload failed. Retry the file." : "Upload failed; cleanup is pending. Retry later." }, { status: 503 });
  }
  const { data: completed, error: completionError } = await admin.rpc("finalize_workspace_document_upload", {
    target_workspace: workspace, actor, request_key: key, lease,
  });
  if (completionError || !completed || typeof completed !== "object" ||
      !validDocumentId(completed.documentId) || !validDocumentId(completed.versionId)) {
    const cleaned = await abortUpload();
    if (completionError?.code === "42501") return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
    if (completionError?.code === "23505") return NextResponse.json({
      error: "A matching document was uploaded concurrently. Review the duplicate choice and retry.",
    }, { status: 409 });
    return NextResponse.json({
      error: cleaned ? "Upload could not be finalized. Retry the file." : "Upload finalization failed; cleanup is pending. Retry later.",
    }, { status: 503 });
  }
  return NextResponse.json({ documentId: completed.documentId, versionId: completed.versionId, reused: false }, { status: 201 });
}
