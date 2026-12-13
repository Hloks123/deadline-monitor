import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeTaskWorkspace, recordTaskActivity } from "@/lib/taskWorkspaceServer";
import { isUuid } from "@/lib/clientWorkApi";
import {
  MAX_TASK_PROOF_FILE_BYTES,
  sanitizeTaskFileName,
  validateTaskEvidenceFile,
} from "@/lib/taskAttachmentValidation";
import { checklistPackagesEnabled } from "@/lib/taskChecklistPackages";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const bucket = "workspace-task-attachments";
const maxRequestBytes = MAX_TASK_PROOF_FILE_BYTES + 1024 * 1024;
type RouteContext = { params: Promise<{ taskId: string; checklistId: string }> };

function disabled() {
  return NextResponse.json(
    { error: "Task checklist packages are disabled until the Development schema is verified." },
    { status: 503 },
  );
}

export async function POST(request: Request, { params }: RouteContext) {
  if (!checklistPackagesEnabled()) return disabled();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId, checklistId } = await params;
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("multipart/form-data")) {
    return NextResponse.json({ error: "Upload one supported checklist attachment." }, { status: 400 });
  }
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxRequestBytes)) {
    return NextResponse.json({ error: "Checklist attachment exceeds the 10 MB limit." }, { status: 413 });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid checklist attachment upload." }, { status: 400 });
  }
  const file = form.get("file");
  const rawStepId = form.get("stepId");
  if (!(file instanceof File) || file.size < 1 || file.size > MAX_TASK_PROOF_FILE_BYTES ||
      (rawStepId !== null && (typeof rawStepId !== "string" || !isUuid(rawStepId)))) {
    return NextResponse.json({ error: "Upload one supported file up to 10 MB." }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const validated = validateTaskEvidenceFile(file.name, file.type, bytes);
  if (!validated) {
    return NextResponse.json({ error: "File content must match a supported PDF, Office document, or image." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const workspaceId = context.membership.organisationId;
  const { data: checklist, error: checklistError } = await context.admin
    .from("organisation_task_workspace_checklists").select("id")
    .eq("organisation_id", workspaceId).eq("task_id", taskId)
    .eq("id", checklistId).maybeSingle();
  if (checklistError) return NextResponse.json({ error: "Checklist package could not be verified." }, { status: 500 });
  if (!checklist) return NextResponse.json({ error: "Checklist package not found." }, { status: 404 });
  const stepId = typeof rawStepId === "string" ? rawStepId : null;
  if (stepId) {
    const { data: step, error: stepError } = await context.admin
      .from("organisation_task_workspace_checklist_package_steps").select("id")
      .eq("organisation_id", workspaceId).eq("task_id", taskId)
      .eq("checklist_id", checklistId).eq("id", stepId).maybeSingle();
    if (stepError) return NextResponse.json({ error: "Checklist step could not be verified." }, { status: 500 });
    if (!step) return NextResponse.json({ error: "Checklist step not found." }, { status: 404 });
  }

  const id = randomUUID();
  const path = `${workspaceId}/${taskId}/checklists/${checklistId}/${id}`;
  const { error: uploadError } = await context.admin.storage.from(bucket).upload(path, bytes, {
    contentType: validated.contentType,
    upsert: false,
  });
  if (uploadError) return NextResponse.json({ error: "The private checklist attachment could not be uploaded." }, { status: 500 });
  const { data, error } = await context.admin
    .from("organisation_task_workspace_checklist_package_attachments")
    .insert({
      id,
      organisation_id: workspaceId,
      task_id: taskId,
      checklist_id: checklistId,
      step_id: stepId,
      uploaded_by: context.access.userId,
      file_name: validated.fileName,
      content_type: validated.contentType,
      file_size: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      storage_path: path,
    }).select("id, file_name, content_type, file_size, created_at").single();
  if (error || !data) {
    const { error: cleanupError } = await context.admin.storage.from(bucket).remove([path]);
    if (cleanupError) {
      console.error("Checklist attachment metadata failed and private object cleanup is pending.", { code: cleanupError.name });
    }
    return NextResponse.json({
      error: cleanupError
        ? "Attachment metadata failed and private-file cleanup also failed."
        : "The checklist attachment could not be recorded.",
    }, { status: 500 });
  }
  const activityError = await recordTaskActivity(context, "checklist_changed", `Attached ${sanitizeTaskFileName(validated.fileName)} to a task checklist.`, {
    checklistId, stepId, attachmentId: id,
  });
  if (activityError) return NextResponse.json({ error: "Attachment saved, but its activity event could not be recorded." }, { status: 500 });
  return NextResponse.json({ attachment: data }, { status: 201 });
}
