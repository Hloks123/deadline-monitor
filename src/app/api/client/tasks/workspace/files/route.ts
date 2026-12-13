import { NextResponse } from "next/server";
import { authorizeClientWork } from "@/lib/clientWorkApi";
import { taskWorkspaceEnabled, taskWorkspaceUnavailable } from "@/lib/taskWorkspaceServer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!taskWorkspaceEnabled) return taskWorkspaceUnavailable();
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { access, membership, admin } = authorization.context;
  let taskQuery = admin.from("organisation_tasks")
    .select("id, title, created_by, assigned_to")
    .eq("organisation_id", membership.organisationId);
  taskQuery = membership.role === "client_administrator"
    ? taskQuery.eq("created_by", access.userId)
    : taskQuery.eq("assigned_to", access.userId);
  const { data: tasks, error: taskError } = await taskQuery;
  if (taskError) return NextResponse.json({ error: "Task files could not be loaded." }, { status: 500 });
  const taskIds = (tasks ?? []).map((task) => task.id);
  if (taskIds.length === 0) return NextResponse.json({ files: [] }, { headers: { "Cache-Control": "no-store" } });
  const { data: attachments, error: attachmentError } = await admin.from("organisation_task_workspace_attachments")
    .select("id, task_id, file_name, content_type, file_size, created_at, uploaded_by, document_id, document_version_id")
    .eq("organisation_id", membership.organisationId).in("task_id", taskIds)
    .is("deleted_at", null).order("created_at", { ascending: false });
  if (attachmentError) return NextResponse.json({ error: "Task files could not be loaded." }, { status: 500 });
  const documentIds = [...new Set((attachments ?? []).map((file) => file.document_id).filter((id): id is string => typeof id === "string"))];
  const { data: documents, error: documentError } = documentIds.length
    ? await admin.from("workspace_documents").select("id, display_name").eq("organisation_id", membership.organisationId).in("id", documentIds)
    : { data: [], error: null };
  if (documentError) return NextResponse.json({ error: "Linked documents could not be loaded." }, { status: 500 });
  const documentNames = new Map((documents ?? []).map((item) => [item.id, item.display_name]));
  const taskNames = new Map((tasks ?? []).map((task) => [task.id, task.title]));
  return NextResponse.json({
    files: (attachments ?? []).map((file) => ({
      id: file.id,
      task_id: file.task_id,
      task_title: taskNames.get(file.task_id) ?? "Task",
      file_name: file.file_name,
      content_type: file.content_type,
      file_size: file.file_size,
      created_at: file.created_at,
      uploaded_by: file.uploaded_by,
      linked_document_name: file.document_id ? documentNames.get(file.document_id) ?? null : null,
    })),
  }, { headers: { "Cache-Control": "no-store" } });
}
