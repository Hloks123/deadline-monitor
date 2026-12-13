import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeTaskWorkspace } from "@/lib/taskWorkspaceServer";
import { sanitizeTaskFileName, validateTaskVoiceFile } from "@/lib/taskAttachmentValidation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const bucket = "workspace-task-attachments";
const maxSize = 10 * 1024 * 1024;
const allowed = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/wav"]);
const disabled = () => NextResponse.json({ error: "Voice Notes are awaiting Development schema activation." }, { status: 503 });
const fail = () => NextResponse.json({ error: "Voice Note operation failed." }, { status: 500 });

export async function GET(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  if (process.env.NEXT_PUBLIC_PHASE5_VOICE_NOTES_ENABLED !== "true") return disabled();
  const { taskId } = await params;
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { admin, membership } = result.context;
  const { data, error } = await admin.from("organisation_task_voice_notes")
    .select("id,created_by,file_name,content_type,size_bytes,created_at")
    .eq("organisation_id", membership.organisationId).eq("task_id", taskId).is("deleted_at", null)
    .order("created_at", { ascending: false }).limit(100);
  if (error) {
    console.error("[Voice Notes GET] Database query failed", {
      source: "voice-note metadata",
      code: /^[A-Z0-9]{5}$/.test(error.code) ? error.code : "unknown",
    });
    return fail();
  }
  return NextResponse.json({ notes: data ?? [] }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  if (process.env.NEXT_PUBLIC_PHASE5_VOICE_NOTES_ENABLED !== "true") return disabled();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId } = await params;
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { admin, membership, access } = result.context;
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxSize + 1024 * 1024)) {
    return NextResponse.json({ error: "Voice Note exceeds 10 MB." }, { status: 413 });
  }
  let form: FormData;
  try { form = await request.formData(); } catch { return NextResponse.json({ error: "Invalid upload." }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File) || file.size < 1 || file.size > maxSize) {
    return NextResponse.json({ error: "Select an audio file up to 10 MB." }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = validateTaskVoiceFile(file.name, file.type, bytes);
  if (!checked || !allowed.has(checked.contentType)) {
    return NextResponse.json({ error: "Unsupported audio format or file signature." }, { status: 400 });
  }
  const id = randomUUID();
  const fileName = sanitizeTaskFileName(file.name);
  const path = `${membership.organisationId}/voice-notes/${taskId}/${id}/${fileName}`;
  const uploaded = await admin.storage.from(bucket).upload(path, bytes, { contentType: checked.contentType, upsert: false });
  if (uploaded.error) return fail();
  const { data, error } = await admin.from("organisation_task_voice_notes").insert({
    id, organisation_id: membership.organisationId, task_id: taskId, created_by: access.userId,
    file_name: fileName, content_type: checked.contentType, size_bytes: file.size, storage_path: path,
  }).select("id,created_by,file_name,content_type,size_bytes,created_at").single();
  if (error || !data) {
    await admin.storage.from(bucket).remove([path]);
    return fail();
  }
  return NextResponse.json({ note: data }, { status: 201 });
}
