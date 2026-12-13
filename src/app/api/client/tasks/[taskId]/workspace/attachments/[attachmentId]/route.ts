import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeTaskWorkspace, recordTaskActivity } from "@/lib/taskWorkspaceServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const taskBucket = "workspace-task-attachments";
const documentBucket = "workspace-documents";
type RouteContext = { params: Promise<{ taskId: string; attachmentId: string }> };

function attachmentName(value: string) {
  return `attachment; filename*=UTF-8''${encodeURIComponent(value)}`;
}

export async function GET(request: Request, { params }: RouteContext) {
  const { taskId, attachmentId } = await params;
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const { data: item, error } = await context.admin.from("organisation_task_workspace_attachments")
    .select("*").eq("organisation_id", context.membership.organisationId)
    .eq("task_id", taskId).eq("id", attachmentId).is("deleted_at", null).maybeSingle();
  if (error) return NextResponse.json({ error: "Attachment could not be loaded." }, { status: 500 });
  if (!item) return NextResponse.json({ error: "Attachment not found." }, { status: 404 });

  let blob: Blob | null = null;
  let storageError: { message: string } | null = null;
  if (item.storage_path) {
    const stored = await context.admin.storage.from(taskBucket).download(item.storage_path);
    blob = stored.data;
    storageError = stored.error;
  } else if (item.document_version_id) {
    const { data: version, error: versionError } = await context.admin.from("workspace_document_versions")
      .select("storage_path, content_type, original_filename, status")
      .eq("organisation_id", context.membership.organisationId)
      .eq("document_id", item.document_id).eq("id", item.document_version_id)
      .eq("status", "ready").maybeSingle();
    if (versionError || !version || version.storage_path !== `${context.membership.organisationId}/${item.document_version_id}`) {
      return NextResponse.json({ error: "Linked document version is unavailable." }, { status: 404 });
    }
    const stored = await context.admin.storage.from(documentBucket).download(version.storage_path);
    blob = stored.data;
    storageError = stored.error;
    if (blob) {
      const { error: auditError } = await context.session.rpc("audit_workspace_document_download", {
        target_workspace: context.membership.organisationId,
        target_version: item.document_version_id,
      });
      if (auditError) return NextResponse.json({ error: "Linked document access could not be audited." }, { status: 500 });
    }
  }
  if (storageError || !blob) return NextResponse.json({ error: "Attachment file is unavailable." }, { status: 503 });
  const inline = item.content_type === "application/pdf" || item.content_type.startsWith("image/");
  return new Response(blob, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": item.content_type,
      "Content-Disposition": inline ? `inline; filename*=UTF-8''${encodeURIComponent(item.file_name)}` : attachmentName(item.file_name),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId, attachmentId } = await params;
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const { data: item, error } = await context.admin.from("organisation_task_workspace_attachments")
    .select("id, uploaded_by, storage_path").eq("organisation_id", context.membership.organisationId)
    .eq("task_id", taskId).eq("id", attachmentId).is("deleted_at", null).maybeSingle();
  if (error) return NextResponse.json({ error: "Attachment could not be loaded." }, { status: 500 });
  if (!item) return NextResponse.json({ error: "Attachment not found." }, { status: 404 });
  if (!context.canEdit && item.uploaded_by !== context.access.userId) {
    return NextResponse.json({ error: "You are not authorised to remove this attachment." }, { status: 403 });
  }
  const { error: updateError } = await context.admin.from("organisation_task_workspace_attachments")
    .update({ deleted_at: new Date().toISOString(), deleted_by: context.access.userId })
    .eq("organisation_id", context.membership.organisationId).eq("task_id", taskId).eq("id", attachmentId);
  if (updateError) return NextResponse.json({ error: "Attachment removal was not saved." }, { status: 500 });
  if (item.storage_path) {
    const { error: removeError } = await context.admin.storage.from(taskBucket).remove([item.storage_path]);
    if (removeError) {
      const { error: restoreError } = await context.admin.from("organisation_task_workspace_attachments")
        .update({ deleted_at: null, deleted_by: null })
        .eq("organisation_id", context.membership.organisationId)
        .eq("task_id", taskId).eq("id", attachmentId);
      return NextResponse.json({
        error: restoreError
          ? "Attachment removal was recorded, but private file cleanup and visibility restoration both failed."
          : "Private file cleanup failed; the attachment remains available so removal can be retried.",
      }, { status: 503 });
    }
  }
  const activityError = await recordTaskActivity(context, "document_removed", "A task attachment was removed.", { attachmentId });
  if (activityError) return NextResponse.json({ error: "Attachment was removed, but its activity event could not be recorded." }, { status: 500 });
  return NextResponse.json({ removed: true });
}
