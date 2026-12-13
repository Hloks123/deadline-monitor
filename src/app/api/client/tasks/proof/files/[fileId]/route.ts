import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  isUuid,
} from "@/lib/clientWorkApi";

export const dynamic = "force-dynamic";

const taskCapabilitiesEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ fileId: string }> },
) {
  if (!taskCapabilitiesEnabled) {
    return NextResponse.json(
      { error: "Task evidence is not enabled for this environment." },
      { status: 503 },
    );
  }
  const { fileId } = await params;
  if (!isUuid(fileId)) {
    return NextResponse.json({ error: "Evidence file not found." }, { status: 404 });
  }
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;

  const { data: file, error: fileError } = await admin
    .from("organisation_task_proof_files")
    .select("id, task_id, submission_id, storage_path, file_name, content_type")
    .eq("organisation_id", membership.organisationId)
    .eq("id", fileId)
    .maybeSingle();
  if (fileError) {
    return NextResponse.json(
      { error: "The evidence file could not be loaded." },
      { status: 500 },
    );
  }
  if (!file) return NextResponse.json({ error: "Evidence file not found." }, { status: 404 });

  const { data: task, error: taskError } = await admin
    .from("organisation_tasks")
    .select("created_by, assigned_to")
    .eq("organisation_id", membership.organisationId)
    .eq("id", file.task_id)
    .maybeSingle();
  if (taskError) {
    return NextResponse.json(
      { error: "The evidence file could not be loaded." },
      { status: 500 },
    );
  }
  const isManagerOwner =
    membership.role === "client_administrator" &&
    task?.created_by === access.userId;
  const isAssignee =
    membership.role === "client_user" &&
    task?.assigned_to === access.userId;
  if (!task || (!isManagerOwner && !isAssignee)) {
    return NextResponse.json(
      { error: "You are not authorised to access this evidence file." },
      { status: 403 },
    );
  }

  const expectedPrefix =
    `${membership.organisationId}/${file.task_id}/${file.submission_id}/`;
  if (
    typeof file.storage_path !== "string" ||
    !file.storage_path.startsWith(expectedPrefix)
  ) {
    return NextResponse.json({ error: "Evidence file not found." }, { status: 404 });
  }
  const { data: evidence, error: downloadError } = await admin.storage
    .from("workspace-task-attachments")
    .download(file.storage_path);
  if (downloadError || !evidence) {
    return NextResponse.json(
      { error: "The evidence file could not be downloaded." },
      { status: 500 },
    );
  }

  const safeName = file.file_name.replace(/[\u0000-\u001f\u007f"\\/]/g, "_");
  return new NextResponse(evidence, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      "Content-Length": String(evidence.size),
      "Content-Type": file.content_type,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
