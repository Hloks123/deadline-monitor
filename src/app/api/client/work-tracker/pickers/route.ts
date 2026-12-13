import { NextResponse } from "next/server";
import {
  authorizeWorkTracker,
  loadAllWorkTrackerRows,
  workTrackerFailure,
} from "@/lib/workTrackerServer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authorization = await authorizeWorkTracker(request);
  if ("response" in authorization) return authorization.response;
  const { context } = authorization;
  const workspaceId = context.membership.organisationId;
  const manager = context.membership.role === "client_administrator";

  let taskQuery = context.admin.from("organisation_tasks")
    .select("id,title,assigned_to,due_date,status")
    .eq("organisation_id", workspaceId)
    .order("title")
    .order("id");
  if (!manager) {
    taskQuery = taskQuery.or(
      `created_by.eq.${context.access.userId},assigned_to.eq.${context.access.userId}`,
    );
  }
  const [taskResult, folderResult, documentResult] = await Promise.all([
    loadAllWorkTrackerRows(taskQuery),
    loadAllWorkTrackerRows(context.admin.from("workspace_document_folders")
      .select("id,parent_id,name,archived_at")
      .eq("organisation_id", workspaceId).is("archived_at", null).order("name").order("id")),
    loadAllWorkTrackerRows(context.admin.from("workspace_documents")
      .select("id,folder_id,display_name,category,updated_at")
      .eq("organisation_id", workspaceId).is("archived_at", null).order("display_name").order("id")),
  ]);
  if (taskResult.error) return workTrackerFailure(taskResult.error);
  if (folderResult.error) return workTrackerFailure(folderResult.error);
  if (documentResult.error) return workTrackerFailure(documentResult.error);
  const documentIds = (documentResult.data ?? []).map(({ id }) => id);
  const { data: versions, error: versionError } = documentIds.length
    ? await loadAllWorkTrackerRows(context.admin.from("workspace_document_versions")
      .select("id,document_id,content_type,created_at")
      .eq("organisation_id", workspaceId).in("document_id", documentIds)
      .eq("status", "ready").order("created_at", { ascending: false }))
    : { data: [], error: null };
  if (versionError) return workTrackerFailure(versionError);
  const latestVersion = new Map<string, { id: string; content_type: string; created_at: string }>();
  for (const version of versions ?? []) {
    if (!latestVersion.has(version.document_id)) {
      latestVersion.set(version.document_id, version);
    }
  }

  return NextResponse.json({
    workspaceId,
    tasks: taskResult.data ?? [],
    folders: folderResult.data ?? [],
    documents: (documentResult.data ?? []).flatMap((document) => {
      const latest = latestVersion.get(document.id);
      if (!latest) return [];
      return [{
        id: document.id,
        folder_id: document.folder_id,
        display_name: document.display_name,
        category: document.category,
        updated_at: document.updated_at,
        content_type: latest.content_type,
        version_id: latest.id,
      }];
    }),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
