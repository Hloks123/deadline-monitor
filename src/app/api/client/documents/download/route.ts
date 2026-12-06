import { NextResponse } from "next/server";
import { invalidRequest, safeBackendFailure } from "@/lib/admin/authorization";
import { requireDocumentWorkspace } from "@/lib/documents/server";
import { validDocumentId } from "@/lib/documents/uploadValidation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const search = new URL(request.url).searchParams;
  const workspace = search.get("workspace");
  const version = search.get("version");
  if (!validDocumentId(workspace) || !validDocumentId(version)) return invalidRequest("Select a valid document version.");
  const access = await requireDocumentWorkspace(workspace);
  if ("response" in access) return access.response;
  const { supabase } = access;
  const { data, error } = await supabase.from("workspace_document_versions")
    .select("id, storage_path, original_filename, content_type")
    .eq("organisation_id", workspace).eq("id", version).eq("status", "ready").maybeSingle();
  if (error) return safeBackendFailure();
  if (!data || data.storage_path !== `${workspace}/${version}`) {
    return NextResponse.json({ error: "Document version unavailable." }, { status: 404 });
  }
  const { data: blob, error: storageError } = await supabase.storage.from("workspace-documents").download(data.storage_path);
  if (storageError || !blob) return NextResponse.json({ error: "Document could not be downloaded." }, { status: 503 });
  const { error: auditError } = await supabase.rpc("audit_workspace_document_download", {
    target_workspace: workspace, target_version: version,
  });
  if (auditError) return safeBackendFailure();
  return new Response(blob, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": data.content_type,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(data.original_filename)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
