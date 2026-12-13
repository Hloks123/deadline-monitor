import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeTaskWorkspace, recordTaskActivity } from "@/lib/taskWorkspaceServer";
import { checklistPackagesEnabled } from "@/lib/taskChecklistPackages";

export const dynamic = "force-dynamic";
const bucket = "workspace-task-attachments";
type RouteContext = { params: Promise<{ taskId: string; checklistId: string; attachmentId: string }> };

function disabled() {
  return NextResponse.json(
    { error: "Task checklist packages are disabled until the Development schema is verified." },
    { status: 503 },
  );
}

export async function GET(request: Request, { params }: RouteContext) {
  if (!checklistPackagesEnabled()) return disabled();
  const { taskId, checklistId, attachmentId } = await params;
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const { data: item, error } = await context.admin
    .from("organisation_task_workspace_checklist_package_attachments")
    .select("id, uploaded_by, file_name, content_type, storage_path")
    .eq("organisation_id", context.membership.organisationId).eq("task_id", taskId)
    .eq("checklist_id", checklistId).eq("id", attachmentId)
    .is("deleted_at", null).maybeSingle();
  if (error) return NextResponse.json({ error: "Checklist attachment could not be loaded." }, { status: 500 });
  if (!item) return NextResponse.json({ error: "Checklist attachment not found." }, { status: 404 });
  const expectedPath = `${context.membership.organisationId}/${taskId}/checklists/${checklistId}/${attachmentId}`;
  if (item.storage_path !== expectedPath) {
    return NextResponse.json({ error: "Checklist attachment storage could not be verified." }, { status: 503 });
  }
  const { data: blob, error: storageError } = await context.admin.storage.from(bucket).download(item.storage_path);
  if (storageError || !blob) return NextResponse.json({ error: "Checklist attachment file is unavailable." }, { status: 503 });
  const inline = item.content_type === "application/pdf" || item.content_type.startsWith("image/");
  return new Response(blob, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": item.content_type,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(item.file_name)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

export async function DELETE(request: Request, { params }: RouteContext) {
  if (!checklistPackagesEnabled()) return disabled();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId, checklistId, attachmentId } = await params;
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const workspaceId = context.membership.organisationId;
  const { data: item, error } = await context.admin
    .from("organisation_task_workspace_checklist_package_attachments")
    .select("id, uploaded_by, storage_path").eq("organisation_id", workspaceId)
    .eq("task_id", taskId).eq("checklist_id", checklistId).eq("id", attachmentId)
    .is("deleted_at", null).maybeSingle();
  if (error) return NextResponse.json({ error: "Checklist attachment could not be loaded." }, { status: 500 });
  if (!item) return NextResponse.json({ error: "Checklist attachment not found." }, { status: 404 });
  if (!context.canEdit && item.uploaded_by !== context.access.userId) {
    return NextResponse.json({ error: "You are not authorised to remove this attachment." }, { status: 403 });
  }
  const expectedPath = `${workspaceId}/${taskId}/checklists/${checklistId}/${attachmentId}`;
  if (item.storage_path !== expectedPath) {
    return NextResponse.json({ error: "Checklist attachment storage could not be verified." }, { status: 503 });
  }
  const { error: updateError } = await context.admin
    .from("organisation_task_workspace_checklist_package_attachments")
    .update({ deleted_at: new Date().toISOString(), deleted_by: context.access.userId })
    .eq("organisation_id", workspaceId).eq("task_id", taskId)
    .eq("checklist_id", checklistId).eq("id", attachmentId);
  if (updateError) return NextResponse.json({ error: "Checklist attachment removal was not saved." }, { status: 500 });
  const { error: removeError } = await context.admin.storage.from(bucket).remove([item.storage_path]);
  if (removeError) {
    const { error: restoreError } = await context.admin
      .from("organisation_task_workspace_checklist_package_attachments")
      .update({ deleted_at: null, deleted_by: null })
      .eq("organisation_id", workspaceId).eq("task_id", taskId)
      .eq("checklist_id", checklistId).eq("id", attachmentId);
    return NextResponse.json({
      error: restoreError
        ? "Attachment removal was recorded, but private-file cleanup and visibility restoration both failed."
        : "Private-file cleanup failed; the attachment remains available so removal can be retried.",
    }, { status: 503 });
  }
  const activityError = await recordTaskActivity(context, "checklist_changed", "A task checklist attachment was removed.", {
    checklistId, attachmentId,
  });
  if (activityError) return NextResponse.json({ error: "Attachment removed, but its activity event could not be recorded." }, { status: 500 });
  return NextResponse.json({ removed: true });
}
