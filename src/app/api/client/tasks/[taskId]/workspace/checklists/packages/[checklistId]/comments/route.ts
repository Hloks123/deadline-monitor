import { NextResponse } from "next/server";
import { isRecord, readJson, requireSameOrigin } from "@/lib/admin/authorization";
import { isUuid } from "@/lib/clientWorkApi";
import { authorizeTaskWorkspace, recordTaskActivity } from "@/lib/taskWorkspaceServer";
import { checklistPackagesEnabled } from "@/lib/taskChecklistPackages";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ taskId: string; checklistId: string }> };

export async function POST(request: Request, { params }: RouteContext) {
  if (!checklistPackagesEnabled()) {
    return NextResponse.json(
      { error: "Task checklist packages are disabled until the Development schema is verified." },
      { status: 503 },
    );
  }
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId, checklistId } = await params;
  const body = await readJson(request);
  if (!isRecord(body) || typeof body.comment !== "string" ||
      !body.comment.trim() || body.comment.trim().length > 5000 ||
      (body.stepId !== undefined && !isUuid(body.stepId))) {
    return NextResponse.json({ error: "Enter a valid checklist step and a comment of 1 to 5,000 characters." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const stepId = typeof body.stepId === "string" ? body.stepId : null;
  if (stepId) {
    const { data: step, error: stepError } = await context.admin
      .from("organisation_task_workspace_checklist_package_steps")
      .select("id")
      .eq("organisation_id", context.membership.organisationId)
      .eq("task_id", taskId)
      .eq("checklist_id", checklistId)
      .eq("id", stepId)
      .maybeSingle();
    if (stepError) {
      return NextResponse.json({ error: "The checklist step could not be verified." }, { status: 500 });
    }
    if (!step) return NextResponse.json({ error: "Checklist step not found." }, { status: 404 });
  }
  const { data, error } = await context.admin
    .from("organisation_task_workspace_checklist_package_comments")
    .insert({
      organisation_id: context.membership.organisationId,
      task_id: taskId,
      checklist_id: checklistId,
      step_id: stepId,
      author_id: context.access.userId,
      comment: body.comment.trim(),
    }).select("*").single();
  if (error || !data) return NextResponse.json({ error: "The checklist comment could not be saved." }, { status: 500 });
  const activityError = await recordTaskActivity(context, "checklist_changed", "A task checklist comment was added.", {
    checklistId, stepId, commentId: data.id,
  });
  if (activityError) return NextResponse.json({ error: "Comment saved, but its activity event could not be recorded." }, { status: 500 });
  return NextResponse.json({ comment: data }, { status: 201 });
}
