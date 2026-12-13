import { NextResponse } from "next/server";
import { isRecord, readJson, requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeTaskWorkspace, areActiveTaskWorkspaceMembers, recordTaskActivity } from "@/lib/taskWorkspaceServer";
import {
  checklistPackagesEnabled,
  isChecklistPackageDate,
  isChecklistPackageDescription,
  isChecklistPackageTitle,
  isChecklistResponsibleMemberList,
} from "@/lib/taskChecklistPackages";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ taskId: string; checklistId: string }> };

function disabled() {
  return NextResponse.json(
    { error: "Task checklist packages are disabled until the Development schema is verified." },
    { status: 503 },
  );
}

export async function PATCH(request: Request, { params }: RouteContext) {
  if (!checklistPackagesEnabled()) return disabled();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId, checklistId } = await params;
  const body = await readJson(request);
  if (!isRecord(body) ||
      (body.title !== undefined && !isChecklistPackageTitle(body.title)) ||
      (body.targetDate !== undefined && !isChecklistPackageDate(body.targetDate)) ||
      (body.description !== undefined && !isChecklistPackageDescription(body.description)) ||
      (body.responsiblePersonIds !== undefined && !isChecklistResponsibleMemberList(body.responsiblePersonIds)) ||
      !["title", "targetDate", "description", "responsiblePersonIds"].some((key) => body[key] !== undefined)) {
    return NextResponse.json({ error: "Enter a valid checklist package update." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const patch: Record<string, unknown> = {
    updated_by: context.access.userId,
    updated_at: new Date().toISOString(),
  };
  if (typeof body.title === "string") patch.title = body.title.trim();
  if (typeof body.targetDate === "string") patch.target_date = body.targetDate;
  if (typeof body.description === "string") patch.description = body.description.trim();
  if (Array.isArray(body.responsiblePersonIds)) {
    const members = await areActiveTaskWorkspaceMembers(context, body.responsiblePersonIds);
    if (members.unavailable) return NextResponse.json({ error: "Workspace assignees could not be verified." }, { status: 500 });
    if (!members.valid) return NextResponse.json({ error: "Choose active members of this Workspace." }, { status: 400 });
    patch.responsible_person_ids = body.responsiblePersonIds;
  }
  const { data, error } = await context.admin.from("organisation_task_workspace_checklists")
    .update(patch).eq("organisation_id", context.membership.organisationId)
    .eq("task_id", taskId).eq("id", checklistId).select("*").maybeSingle();
  if (error) return NextResponse.json({ error: "The checklist package could not be updated." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Checklist package not found." }, { status: 404 });
  const activityError = await recordTaskActivity(context, "checklist_changed", "A task checklist package was updated.", { checklistId });
  if (activityError) return NextResponse.json({ error: "Checklist updated, but its activity event could not be recorded." }, { status: 500 });
  return NextResponse.json({ checklist: data });
}
