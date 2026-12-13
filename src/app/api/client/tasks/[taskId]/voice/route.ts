import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  isUuid,
} from "@/lib/clientWorkApi";
import { sanitizeTaskFileName } from "@/lib/taskAttachmentValidation";

export const dynamic = "force-dynamic";

const taskCapabilitiesEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ taskId: string }> },
) {
  if (!taskCapabilitiesEnabled) {
    return NextResponse.json(
      { error: "Task voice notes are not enabled for this environment." },
      { status: 503 },
    );
  }
  const { taskId } = await params;
  if (!isUuid(taskId)) {
    return NextResponse.json({ error: "Task not found." }, { status: 404 });
  }
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;

  const { data: task, error: taskError } = await admin
    .from("organisation_tasks")
    .select("id, created_by, assigned_to, voice_note_path, voice_note_name, voice_note_content_type")
    .eq("organisation_id", membership.organisationId)
    .eq("id", taskId)
    .maybeSingle();
  if (taskError) {
    return NextResponse.json(
      { error: "The task voice note could not be loaded." },
      { status: 500 },
    );
  }
  if (!task) return NextResponse.json({ error: "Task not found." }, { status: 404 });
  const isManagerOwner =
    membership.role === "client_administrator" &&
    task.created_by === access.userId;
  const isAssignee =
    membership.role === "client_user" &&
    task.assigned_to === access.userId;
  if (!isManagerOwner && !isAssignee) {
    return NextResponse.json(
      { error: "You are not authorised to access this task voice note." },
      { status: 403 },
    );
  }
  if (
    typeof task.voice_note_path !== "string" ||
    typeof task.voice_note_name !== "string" ||
    typeof task.voice_note_content_type !== "string" ||
    !task.voice_note_path.startsWith(
      `${membership.organisationId}/voice/`,
    )
  ) {
    return NextResponse.json({ error: "Task voice note not found." }, { status: 404 });
  }

  const { data: recording, error: downloadError } = await admin.storage
    .from("workspace-task-attachments")
    .download(task.voice_note_path);
  if (downloadError || !recording) {
    return NextResponse.json(
      { error: "The task voice note could not be downloaded." },
      { status: 500 },
    );
  }
  const fileName = sanitizeTaskFileName(task.voice_note_name);
  return new NextResponse(recording, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Content-Length": String(recording.size),
      "Content-Type": task.voice_note_content_type,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
