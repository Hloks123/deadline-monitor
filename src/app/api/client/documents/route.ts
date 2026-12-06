import { NextResponse } from "next/server";
import { invalidRequest, isRecord, readJson, requireSameOrigin, safeBackendFailure } from "@/lib/admin/authorization";
import { requireDocumentWorkspace } from "@/lib/documents/server";
import { parseDocumentUploadInput, validDocumentId } from "@/lib/documents/uploadValidation";

export const dynamic = "force-dynamic";
const tables = {
  documents: "workspace_documents",
  versions: "workspace_document_versions",
  links: "workspace_document_record_links",
  requirements: "workspace_required_documents",
  audit: "workspace_document_audit_events",
  batches: "workspace_document_upload_batches",
  results: "workspace_document_upload_results",
} as const;

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const workspace = query.get("workspace");
  const kind = query.get("kind");
  const offsetText = query.get("offset") ?? "0";
  const cursor = query.get("cursor");
  if (!kind || !Object.hasOwn(tables, kind) ||
      (kind === "audit" ? (query.has("offset") || (cursor !== null && !validDocumentId(cursor))) : cursor !== null) ||
      !/^\d+$/.test(offsetText) ||
      !Number.isSafeInteger(Number(offsetText)) || Number(offsetText) > 1000000) {
    return invalidRequest("Choose a valid document list.");
  }
  const access = await requireDocumentWorkspace(workspace);
  if ("response" in access) return access.response;
  const table = tables[kind as keyof typeof tables];
  const offset = Number(offsetText);
  if (kind === "audit") {
    let audit = access.supabase.from("workspace_document_audit_events")
      .select("*").eq("organisation_id", access.workspace).order("id");
    if (cursor) audit = audit.gt("id", cursor);
    const { data, error } = await audit.limit(101);
    if (error) return safeBackendFailure();
    const items = data.slice(0, 100);
    return NextResponse.json({ items, nextCursor: data.length > 100 ? items[items.length - 1].id : null }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  let list = access.supabase.from(table)
    .select("*", { count: "exact" }).eq("organisation_id", access.workspace)
    .order(kind === "links" ? "document_id" : "id");
  if (kind === "links") list = list.order("record_id");
  const { data, error, count } = await list.range(offset, offset + 99);
  if (error || count === null) return safeBackendFailure();
  return NextResponse.json({ items: data, nextOffset: offset + data.length < count ? offset + data.length : null }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readJson(request);
  if (!isRecord(body) || JSON.stringify(body).length > 32000 || !validDocumentId(body.workspace)) {
    return invalidRequest("Enter a valid document operation.");
  }
  const access = await requireDocumentWorkspace(body.workspace);
  if ("response" in access) return access.response;
  let name: string;
  let args: Record<string, unknown>;
  if (body.operation === "metadata") {
    const metadata = parseDocumentUploadInput(body.metadata);
    if (!metadata || !metadata.documentId || typeof body.renewal !== "string" ||
        !["none", "pending", "renewed"].includes(body.renewal)) {
      return invalidRequest("Enter valid document details.");
    }
    name = "update_workspace_document_metadata";
    args = {
      target_workspace: body.workspace, target_document: metadata.documentId, new_folder: metadata.folderId,
      new_name: metadata.displayName, new_category: metadata.category, new_issue_date: metadata.issueDate,
      new_expiry_date: metadata.expiryDate, new_responsible: metadata.responsibleId, new_renewal: body.renewal,
    };
  } else if (body.operation === "archive" || body.operation === "restore") {
    if (!validDocumentId(body.documentId)) return invalidRequest("Choose a document.");
    name = "set_workspace_document_archived";
    args = { target_workspace: body.workspace, target_document: body.documentId, archive_document: body.operation === "archive" };
  } else if (body.operation === "link" || body.operation === "unlink") {
    if (!validDocumentId(body.documentId) || !validDocumentId(body.recordId)) return invalidRequest("Choose a document and monitored record.");
    name = "set_workspace_document_record_link";
    args = { target_workspace: body.workspace, target_document: body.documentId, target_record: body.recordId, link_record: body.operation === "link" };
  } else if (body.operation === "requirement") {
    if (!(body.requirementId === null || validDocumentId(body.requirementId)) ||
        !(body.documentId === null || validDocumentId(body.documentId)) ||
        typeof body.name !== "string" || body.name.trim().length > 200 ||
        typeof body.remove !== "boolean" || (!body.remove && !body.name.trim()) ||
        (body.remove && !body.requirementId)) return invalidRequest("Enter a valid required-document entry.");
    name = "set_workspace_required_document";
    args = {
      target_workspace: body.workspace, target_requirement: body.requirementId,
      requirement_name: body.name.trim(), linked_document: body.documentId, remove_requirement: body.remove,
    };
  } else if (body.operation === "uploadResult") {
    if (!validDocumentId(body.batchId) || !validDocumentId(body.idempotencyKey) ||
        typeof body.filename !== "string" || !body.filename.trim() || body.filename.trim().length > 255 ||
        !["pending", "uploaded", "failed", "skipped", "cancelled"].includes(String(body.status)) ||
        !(body.versionId === null || validDocumentId(body.versionId)) ||
        !(body.errorCode === null || (typeof body.errorCode === "string" && /^[a-z0-9_-]{1,80}$/.test(body.errorCode))) ||
        (body.status === "uploaded" && !validDocumentId(body.versionId))) {
      return invalidRequest("Enter a valid upload history result.");
    }
    name = "record_workspace_document_upload_result";
    args = {
      target_workspace: body.workspace, target_batch: body.batchId, request_key: body.idempotencyKey,
      filename: body.filename.trim(), result_status: body.status, target_version: body.versionId,
      safe_error_code: body.errorCode,
    };
  } else {
    return invalidRequest("Choose a valid document operation.");
  }
  const { data, error } = await access.supabase.rpc(name, args);
  if (error?.code === "42501") return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
  if (error?.code === "22023" || error?.code === "23514" || error?.code === "23503") {
    return invalidRequest("The selected document, folder, member or record is unavailable.");
  }
  if (error) return safeBackendFailure();
  return NextResponse.json({ ok: true, result: data });
}

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readJson(request);
  if (!isRecord(body) || body.operation !== "createBatch" || !validDocumentId(body.workspace) ||
      !validDocumentId(body.batchId)) return invalidRequest("Enter a valid upload batch.");
  const access = await requireDocumentWorkspace(body.workspace);
  if ("response" in access) return access.response;
  const { data, error } = await access.supabase.rpc("create_workspace_document_upload_batch", {
    target_workspace: body.workspace, requested_batch: body.batchId,
  });
  if (error?.code === "42501") return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
  if (error?.code === "23505") return NextResponse.json({ error: "Upload batch already exists." }, { status: 409 });
  if (error) return safeBackendFailure();
  return NextResponse.json({ id: data }, { status: 201 });
}
