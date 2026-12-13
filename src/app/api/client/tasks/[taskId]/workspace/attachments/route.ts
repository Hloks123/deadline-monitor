import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { isRecord, readJson, requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeTaskWorkspace, recordTaskActivity } from "@/lib/taskWorkspaceServer";
import { isUuid } from "@/lib/clientWorkApi";
import {
  MAX_TASK_PROOF_FILE_BYTES,
  sanitizeTaskFileName,
  validateTaskEvidenceFile,
} from "@/lib/taskAttachmentValidation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const bucket = "workspace-task-attachments";
const maxRequestBytes = MAX_TASK_PROOF_FILE_BYTES + 1024 * 1024;

function failure(message: string) {
  return NextResponse.json({ error: message }, { status: 500 });
}

export async function POST(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId } = await params;
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  const authorizationRequest = request;

  if (contentType.startsWith("application/json")) {
    const body = await readJson(request);
    if (!isRecord(body) || body.operation !== "link_document" || !isUuid(body.documentId)) {
      return NextResponse.json({ error: "Choose an existing Workspace document to link." }, { status: 400 });
    }
    const result = await authorizeTaskWorkspace(authorizationRequest, taskId);
    if ("response" in result) return result.response;
    const { context } = result;
    const workspaceId = context.membership.organisationId;
    const { data: document, error: documentError } = await context.admin.from("workspace_documents")
      .select("id, display_name, archived_at").eq("organisation_id", workspaceId)
      .eq("id", body.documentId).is("archived_at", null).maybeSingle();
    if (documentError) return failure("The document could not be verified.");
    if (!document) return NextResponse.json({ error: "Document not found in this Workspace." }, { status: 404 });
    const { data: version, error: versionError } = await context.admin.from("workspace_document_versions")
      .select("id, storage_path, original_filename, content_type, size_bytes, checksum, status, version_number")
      .eq("organisation_id", workspaceId).eq("document_id", body.documentId)
      .eq("status", "ready").order("version_number", { ascending: false }).limit(1).maybeSingle();
    if (versionError) return failure("The document version could not be verified.");
    if (!version || version.storage_path !== `${workspaceId}/${version.id}`) {
      return NextResponse.json({ error: "The document has no available version." }, { status: 404 });
    }
    if (!sanitizeTaskFileName(version.original_filename) ||
        !["application/pdf", "application/msword",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "application/vnd.ms-excel",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "image/jpeg", "image/png", "image/gif", "image/webp"].includes(version.content_type)) {
      return NextResponse.json({ error: "Only supported PDF, Office, or image documents can be linked." }, { status: 400 });
    }
    const id = randomUUID();
    const { data, error } = await context.admin.from("organisation_task_workspace_attachments")
      .insert({
        id,
        organisation_id: workspaceId,
        task_id: taskId,
        uploaded_by: context.access.userId,
        file_name: sanitizeTaskFileName(version.original_filename),
        content_type: version.content_type,
        file_size: version.size_bytes,
        sha256: version.checksum,
        document_id: document.id,
        document_version_id: version.id,
        storage_path: null,
      }).select("*").single();
    if (error?.code === "23505") {
      return NextResponse.json({ error: "This document version is already linked to the task." }, { status: 409 });
    }
    if (error || !data) return failure("The document could not be linked to this task.");
    const activityError = await recordTaskActivity(context, "document_linked", "An existing Workspace document was linked.", { attachmentId: id });
    if (activityError) return failure("The document was linked, but its activity event could not be recorded.");
    return NextResponse.json({ attachment: { id: data.id, file_name: data.file_name, document_id: data.document_id } }, { status: 201 });
  }

  if (!contentType.startsWith("multipart/form-data")) {
    return NextResponse.json({ error: "Upload one supported task document." }, { status: 400 });
  }
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxRequestBytes)) {
    return NextResponse.json({ error: "Task attachment exceeds the 10 MB limit." }, { status: 413 });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid task attachment upload." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size < 1 || file.size > MAX_TASK_PROOF_FILE_BYTES) {
    return NextResponse.json({ error: "Upload one supported file up to 10 MB." }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const validated = validateTaskEvidenceFile(file.name, file.type, bytes);
  if (!validated) {
    return NextResponse.json({ error: "File content must match a supported PDF, Office document, or image." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(authorizationRequest, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const workspaceId = context.membership.organisationId;
  const id = randomUUID();
  const path = `${workspaceId}/${taskId}/attachments/${id}`;
  const { error: uploadError } = await context.admin.storage.from(bucket).upload(path, bytes, {
    contentType: validated.contentType,
    upsert: false,
  });
  if (uploadError) return failure("The private task attachment could not be uploaded.");
  const { data, error } = await context.admin.from("organisation_task_workspace_attachments")
    .insert({
      id,
      organisation_id: workspaceId,
      task_id: taskId,
      uploaded_by: context.access.userId,
      file_name: validated.fileName,
      content_type: validated.contentType,
      file_size: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      storage_path: path,
      document_id: null,
      document_version_id: null,
    }).select("*").single();
  if (error || !data) {
    const { error: cleanupError } = await context.admin.storage.from(bucket).remove([path]);
    if (cleanupError) {
      console.error("Task upload metadata failed and private object cleanup is pending.", { code: cleanupError.name });
    }
    return failure(cleanupError
      ? "Attachment metadata failed and uploaded-file cleanup also failed."
      : "The attachment could not be recorded.");
  }
  const activityError = await recordTaskActivity(context, "document_uploaded", `Uploaded ${validated.fileName}.`, { attachmentId: id });
  if (activityError) return failure("The attachment was saved, but its activity event could not be recorded.");
  return NextResponse.json({
    attachment: {
      id: data.id,
      file_name: data.file_name,
      content_type: data.content_type,
      file_size: data.file_size,
      created_at: data.created_at,
    },
  }, { status: 201 });
}
