import { NextResponse } from "next/server";
import { invalidRequest, isRecord, readJson, requireSameOrigin, safeBackendFailure } from "@/lib/admin/authorization";
import { requireDocumentWorkspace } from "@/lib/documents/server";

export const dynamic = "force-dynamic";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const workspaceId = new URL(request.url).searchParams.get("workspace") ?? "";
  const context = await requireDocumentWorkspace(workspaceId);
  if ("response" in context) return context.response;
  const { data, error } = await context.supabase.from("workspace_document_folders")
    .select("id, parent_id, name, template_key, archived_at")
    .eq("organisation_id", workspaceId)
    .order("name");
  if (error) return safeBackendFailure();
  return NextResponse.json({ folders: data }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readJson(request);
  if (!isRecord(body) || typeof body.workspace !== "string" ||
      typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 200 ||
      !(body.parentId === null || (typeof body.parentId === "string" && uuid.test(body.parentId))) ||
      !(body.templateKey === null || (typeof body.templateKey === "string" && /^[a-z0-9/-]{1,150}$/.test(body.templateKey)))) {
    return invalidRequest("Enter a valid folder and Workspace.");
  }
  const context = await requireDocumentWorkspace(body.workspace);
  if ("response" in context) return context.response;
  const { data, error } = await context.supabase.rpc("create_workspace_document_folder", {
    target_workspace: body.workspace,
    target_parent: body.parentId,
    folder_name: body.name.trim(),
    selected_template_key: body.templateKey,
  });
  if (error?.code === "23505") {
    return NextResponse.json({ error: "A folder or template with this name already exists." }, { status: 409 });
  }
  if (error?.code === "42501") {
    return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
  }
  if (error) return safeBackendFailure();
  return NextResponse.json({ id: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readJson(request);
  if (!isRecord(body) || typeof body.workspace !== "string" ||
      typeof body.folderId !== "string" || !uuid.test(body.folderId) ||
      typeof body.operation !== "string" || !["rename", "move", "archive", "restore"].includes(body.operation) ||
      !(body.parentId === null || (typeof body.parentId === "string" && uuid.test(body.parentId))) ||
      !(body.name === null || (typeof body.name === "string" && body.name.trim().length > 0 && body.name.trim().length <= 200)) ||
      (body.operation === "rename" && typeof body.name !== "string")) {
    return invalidRequest("Enter a valid folder operation.");
  }
  const context = await requireDocumentWorkspace(body.workspace);
  if ("response" in context) return context.response;
  const { error } = await context.supabase.rpc("update_workspace_document_folder", {
    target_workspace: body.workspace,
    target_folder: body.folderId,
    operation: body.operation,
    new_name: body.name,
    new_parent: body.parentId,
  });
  if (error?.code === "23505") return NextResponse.json({
    error: body.operation === "restore"
      ? "The folder cannot be restored because a folder name or template is already in use."
      : "A folder with this name already exists.",
  }, { status: 409 });
  if (error?.code === "42501") return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
  if (error?.code === "22023" || error?.code === "P0001") {
    return invalidRequest(body.operation === "restore"
      ? "The folder cannot be restored. Restore its originally deleted parent first and check the 30-day recovery period."
      : "The folder operation could not be completed. Check that the folder and destination are available.");
  }
  if (error) return safeBackendFailure();
  return NextResponse.json({ ok: true });
}
