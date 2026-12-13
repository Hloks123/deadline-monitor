import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { authorizeClientWork, isUuid } from "@/lib/clientWorkApi";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  MAX_TASK_PROOF_FILES,
  MAX_TASK_PROOF_FILE_BYTES,
  MAX_TASK_PROOF_TOTAL_BYTES,
  sanitizeTaskFileName,
  validateTaskEvidenceFile,
} from "@/lib/taskAttachmentValidation";

export const dynamic = "force-dynamic";

const taskAttachmentBucket = "workspace-task-attachments";
const taskCapabilitiesEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";
const taskWorkspaceEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED === "true";
type AdminClient = NonNullable<ReturnType<typeof createAdminClient>>;

function unavailable() {
  return NextResponse.json(
    { error: "Task evidence features are not enabled for this environment." },
    { status: 503 },
  );
}

function backendFailure() {
  return NextResponse.json(
    { error: "The task evidence request could not be completed." },
    { status: 500 },
  );
}

function participantError() {
  return NextResponse.json(
    { error: "You are not authorised to access this task." },
    { status: 403 },
  );
}

export async function GET(request: Request) {
  if (!taskCapabilitiesEnabled) return unavailable();
  const taskId = new URL(request.url).searchParams.get("taskId") ?? "";
  if (!isUuid(taskId)) {
    return NextResponse.json({ error: "Choose a valid task." }, { status: 400 });
  }
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;

  const { data: task, error: taskError } = await admin
    .from("organisation_tasks")
    .select("id, created_by, assigned_to, requires_completion_evidence")
    .eq("organisation_id", membership.organisationId)
    .eq("id", taskId)
    .maybeSingle();
  if (taskError) return backendFailure();
  if (!task) return NextResponse.json({ error: "Task not found." }, { status: 404 });
  const isManagerOwner =
    membership.role === "client_administrator" &&
    task.created_by === access.userId;
  const isAssignee =
    membership.role === "client_user" &&
    task.assigned_to === access.userId;
  if (!isManagerOwner && !isAssignee) return participantError();

  const { data: submissions, error: submissionsError } = await admin
    .from("organisation_task_proof_submissions")
    .select("id, status, rejection_reason, submitted_by, reviewed_by, reviewed_at, created_at")
    .eq("organisation_id", membership.organisationId)
    .eq("task_id", taskId)
    .order("created_at", { ascending: false });
  if (submissionsError) return backendFailure();
  const submissionIds = (submissions ?? []).map(({ id }) => id);
  const { data: files, error: filesError } = submissionIds.length
    ? await admin
        .from("organisation_task_proof_files")
        .select("id, submission_id, file_name, content_type, file_size, created_at")
        .eq("organisation_id", membership.organisationId)
        .eq("task_id", taskId)
        .in("submission_id", submissionIds)
        .order("created_at", { ascending: true })
    : { data: [], error: null };
  if (filesError) return backendFailure();

  return NextResponse.json(
    {
      submissions: (submissions ?? []).map((submission) => ({
        ...submission,
        files: (files ?? []).filter(
          (file) => file.submission_id === submission.id,
        ),
      })),
      workspaceId: membership.organisationId,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!taskCapabilitiesEnabled) return unavailable();
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;
  if (membership.role !== "client_user") return participantError();

  const contentLength = request.headers.get("content-length");
  if (
    contentLength !== null &&
    (!/^\d+$/.test(contentLength) ||
      Number(contentLength) > MAX_TASK_PROOF_TOTAL_BYTES + 1024 * 1024)
  ) {
    return NextResponse.json(
      { error: "Evidence attachments exceed the upload limit." },
      { status: 413 },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid evidence submission." }, { status: 400 });
  }
  const taskIdField = form.get("taskId");
  if (typeof taskIdField !== "string" || !isUuid(taskIdField)) {
    return NextResponse.json({ error: "Choose a valid task." }, { status: 400 });
  }
  const rawFiles = form.getAll("files");
  if (
    rawFiles.length < 1 ||
    rawFiles.length > MAX_TASK_PROOF_FILES ||
    rawFiles.some((file) => !(file instanceof File))
  ) {
    return NextResponse.json(
      { error: `Attach between 1 and ${MAX_TASK_PROOF_FILES} supported files.` },
      { status: 400 },
    );
  }

  const { data: task, error: taskError } = await admin
    .from("organisation_tasks")
    .select("id, assigned_to, requires_completion_evidence, status")
    .eq("organisation_id", membership.organisationId)
    .eq("id", taskIdField)
    .maybeSingle();
  if (taskError) return backendFailure();
  if (
    !task ||
    task.assigned_to !== access.userId ||
    task.requires_completion_evidence !== true ||
    !["accepted", "in_progress"].includes(task.status)
  ) {
    return participantError();
  }

  const submissionId = randomUUID();
  const uploadedPaths: string[] = [];
  const fileMetadata: Array<{
    id: string;
    fileName: string;
    contentType: string;
    fileSize: number;
    sha256: string;
  }> = [];
  let totalBytes = 0;

  for (const rawFile of rawFiles) {
    const file = rawFile as File;
    if (
      file.size < 1 ||
      file.size > MAX_TASK_PROOF_FILE_BYTES ||
      totalBytes + file.size > MAX_TASK_PROOF_TOTAL_BYTES
    ) {
      await removeUploadedFiles(admin, uploadedPaths);
      return NextResponse.json(
        { error: "Each attachment must be 10 MB or smaller, with 25 MB total." },
        { status: 413 },
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const validated = validateTaskEvidenceFile(file.name, file.type, bytes);
    if (!validated || !sanitizeTaskFileName(file.name)) {
      await removeUploadedFiles(admin, uploadedPaths);
      return NextResponse.json(
        { error: "Use PDF, Word, Excel, JPEG, PNG, GIF, or WebP evidence files." },
        { status: 400 },
      );
    }

    const fileId = randomUUID();
    const storagePath =
      `${membership.organisationId}/${taskIdField}/${submissionId}/${fileId}`;
    const { error: uploadError } = await admin.storage
      .from(taskAttachmentBucket)
      .upload(storagePath, bytes, {
        contentType: validated.contentType,
        upsert: false,
      });
    if (uploadError) {
      await removeUploadedFiles(admin, [...uploadedPaths, storagePath]);
      return backendFailure();
    }
    uploadedPaths.push(storagePath);
    totalBytes += bytes.length;
    fileMetadata.push({
      id: fileId,
      fileName: validated.fileName,
      contentType: validated.contentType,
      fileSize: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }

  const { data, error } = await admin.rpc(
    "register_organisation_task_proof",
    {
      target_workspace: membership.organisationId,
      actor: access.userId,
      target_task: taskIdField,
      target_submission: submissionId,
      submitted_files: fileMetadata,
    },
  );
  if (error || !data) {
    await removeUploadedFiles(admin, uploadedPaths);
    if (error?.code === "40001") {
      return NextResponse.json(
        { error: "Evidence is already awaiting review or has been approved." },
        { status: 409 },
      );
    }
    if (error?.code === "42501") return participantError();
    return backendFailure();
  }

  if (taskWorkspaceEnabled) {
    const { error: activityError } = await admin.from("organisation_task_workspace_activity")
      .insert({
        organisation_id: membership.organisationId,
        task_id: taskIdField,
        actor_id: access.userId,
        event_type: "proof_submitted",
        summary: "Completion evidence submitted for review.",
        details: { submissionId },
      });
    if (activityError) {
      return NextResponse.json(
        { error: "Evidence was submitted, but its task activity event could not be recorded." },
        { status: 500 },
      );
    }
  }

  return NextResponse.json(
    { submission: data, workspaceId: membership.organisationId },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  if (!taskCapabilitiesEnabled) return unavailable();
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "Invalid proof review." }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid proof review." }, { status: 400 });
  }
  if (
    !isUuid(body.taskId) ||
    !isUuid(body.submissionId) ||
    (body.decision !== "approved" && body.decision !== "rejected") ||
    (body.decision === "rejected" &&
      (typeof body.reason !== "string" ||
        body.reason.trim().length < 1 ||
        body.reason.length > 1000)) ||
    (body.decision === "approved" && body.reason !== undefined)
  ) {
    return NextResponse.json(
      { error: "Provide a valid approval decision and rejection reason when required." },
      { status: 400 },
    );
  }

  const authorization = await authorizeClientWork(request, body, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;
  const { data, error } = await admin.rpc(
    "review_organisation_task_proof",
    {
      target_workspace: membership.organisationId,
      actor: access.userId,
      target_task: body.taskId,
      target_submission: body.submissionId,
      decision: body.decision,
      decision_reason:
        body.decision === "rejected" ? (body.reason as string).trim() : "",
    },
  );
  if (error || !data) {
    if (error?.code === "42501") return participantError();
    if (error?.code === "40001") {
      return NextResponse.json(
        { error: "This proof submission is no longer awaiting review." },
        { status: 409 },
      );
    }
    return backendFailure();
  }
  if (taskWorkspaceEnabled) {
    const { error: activityError } = await admin.from("organisation_task_workspace_activity")
      .insert({
        organisation_id: membership.organisationId,
        task_id: body.taskId,
        actor_id: access.userId,
        event_type: body.decision === "approved" ? "approved" : "rejected",
        summary: body.decision === "approved"
          ? "Completion evidence approved."
          : "Completion evidence rejected.",
        details: { submissionId: body.submissionId },
      });
    if (activityError) {
      return NextResponse.json(
        { error: "Evidence review was saved, but its task activity event could not be recorded." },
        { status: 500 },
      );
    }
  }
  return NextResponse.json(
    { review: data, workspaceId: membership.organisationId },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function removeUploadedFiles(
  admin: AdminClient,
  paths: string[],
) {
  if (paths.length === 0) return;
  const { error } = await admin.storage
    .from(taskAttachmentBucket)
    .remove(paths);
  if (error) {
    console.error("Could not remove unreferenced task evidence files.", {
      code: error.name,
    });
  }
}
