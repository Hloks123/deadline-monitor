import { NextResponse } from "next/server";
import { isRecord, readJson, requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeTaskWorkspace, recordTaskActivity } from "@/lib/taskWorkspaceServer";
import {
  checklistPackagesEnabled,
  isChecklistPackageDate,
  isChecklistPackageStatus,
  isChecklistStepTitle,
} from "@/lib/taskChecklistPackages";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ taskId: string; checklistId: string; stepId: string }> };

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
  const { taskId, checklistId, stepId } = await params;
  const body = await readJson(request);
  if (!isRecord(body) ||
      (body.title !== undefined && !isChecklistStepTitle(body.title)) ||
      (body.deadline !== undefined && !isChecklistPackageDate(body.deadline)) ||
      (body.instructions !== undefined && (typeof body.instructions !== "string" || body.instructions.length > 2000)) ||
      (body.status !== undefined && !isChecklistPackageStatus(body.status)) ||
      !["title", "deadline", "instructions", "status"].some((key) => body[key] !== undefined)) {
    return NextResponse.json({ error: "Enter a valid checklist step update." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const patch: Record<string, unknown> = {
    updated_by: context.access.userId,
    updated_at: new Date().toISOString(),
  };
  if (typeof body.title === "string") patch.title = body.title.trim();
  if (typeof body.deadline === "string") patch.deadline = body.deadline;
  if (typeof body.instructions === "string") patch.instructions = body.instructions.trim();
  if (typeof body.status === "string") {
    patch.status = body.status;
    patch.completed_at = body.status === "Completed" ? new Date().toISOString() : null;
    if (body.status === "Reopened") patch.reopened_at = new Date().toISOString();
  }
  const { data, error } = await context.admin
    .from("organisation_task_workspace_checklist_package_steps")
    .update(patch).eq("organisation_id", context.membership.organisationId)
    .eq("task_id", taskId).eq("checklist_id", checklistId).eq("id", stepId)
    .select("*").maybeSingle();
  if (error) return NextResponse.json({ error: "The checklist step could not be updated." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Checklist step not found." }, { status: 404 });
  const activityError = await recordTaskActivity(context, "checklist_changed", "A task checklist step was updated.", {
    checklistId, stepId, status: data.status,
  });
  if (activityError) return NextResponse.json({ error: "Step updated, but its activity event could not be recorded." }, { status: 500 });
  return NextResponse.json({ step: data });
}
