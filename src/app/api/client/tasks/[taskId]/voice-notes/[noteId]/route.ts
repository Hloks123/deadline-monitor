import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { isUuid } from "@/lib/clientWorkApi";
import { authorizeTaskWorkspace } from "@/lib/taskWorkspaceServer";

export const dynamic = "force-dynamic";
const bucket = "workspace-task-attachments";
const disabled = () => NextResponse.json({ error: "Voice Notes are awaiting Development schema activation." }, { status: 503 });
const fail = () => NextResponse.json({ error: "Voice Note operation failed." }, { status: 500 });
type Params = { params: Promise<{ taskId: string; noteId: string }> };

async function lookup(request: Request, params: Params["params"]) {
  const { taskId, noteId } = await params;
  if (!isUuid(noteId)) return { response: NextResponse.json({ error: "Voice Note not found." }, { status: 404 }) };
  const auth = await authorizeTaskWorkspace(request, taskId);
  if ("response" in auth) return auth;
  const { admin, membership } = auth.context;
  const { data, error } = await admin.from("organisation_task_voice_notes")
    .select("id,created_by,storage_path,content_type,file_name,deleted_at")
    .eq("id", noteId).eq("task_id", taskId).eq("organisation_id", membership.organisationId).maybeSingle();
  if (error) return { response: fail() };
  if (!data || !data.storage_path.startsWith(`${membership.organisationId}/voice-notes/${taskId}/${noteId}/`)) {
    return { response: NextResponse.json({ error: "Voice Note not found." }, { status: 404 }) };
  }
  return { context: auth.context, note: data, taskId };
}

export async function GET(request: Request, { params }: Params) {
  if (process.env.NEXT_PUBLIC_PHASE5_VOICE_NOTES_ENABLED !== "true") return disabled();
  const result = await lookup(request, params);
  if ("response" in result) return result.response;
  if (result.note.deleted_at) {
    return NextResponse.json(
      { error: "Voice Note not found." },
      { status: 404 }
    );
  }
  const { admin } = result.context;
  const { data, error } = await admin.storage.from(bucket).download(result.note.storage_path);
  if (error || !data) return fail();
  return new NextResponse(data, { headers: {
    "Content-Type": result.note.content_type, "Content-Length": String(data.size),
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(result.note.file_name)}`,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}

export async function DELETE(request: Request, { params }: Params) {
  if (process.env.NEXT_PUBLIC_PHASE5_VOICE_NOTES_ENABLED !== "true") return disabled();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const result = await lookup(request, params);
  if ("response" in result) return result.response;
  const { admin, membership, access } = result.context;
  if (result.note.created_by !== access.userId) {
    return NextResponse.json({ error: "Only the creator can delete this Voice Note." }, { status: 403 });
  }
  // Hide the recording before attempting permanent deletion.
  const { error: hideError } = await admin
    .from("organisation_task_voice_notes")
    .update({ deleted_at: result.note.deleted_at ?? new Date().toISOString() })
    .eq("id", result.note.id)
    .eq("task_id", result.taskId)
    .eq("organisation_id", membership.organisationId)
    .eq("created_by", access.userId);

  if (hideError) return fail();

  const removed = await admin.storage
    .from(bucket)
    .remove([result.note.storage_path]);

  if (removed.error) {
    return NextResponse.json(
      { error: "Recording hidden. Storage cleanup requires retry." },
      { status: 503 }
    );
  }

  const { error: deleteError } = await admin
    .from("organisation_task_voice_notes")
    .delete()
    .eq("id", result.note.id)
    .eq("task_id", result.taskId)
    .eq("organisation_id", membership.organisationId)
    .eq("created_by", access.userId);

  if (deleteError) return NextResponse.json(
    { error: "Recording hidden. Metadata cleanup requires retry." }, { status: 503 },
  );
  return NextResponse.json({ deleted: true });
}
