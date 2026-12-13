import { NextResponse } from "next/server";
import { isRecord, readJson, requireSameOrigin } from "@/lib/admin/authorization";
import { isCalendarDate, isUuid } from "@/lib/clientWorkApi";
import {
  areActiveTaskWorkspaceMembers,
  authorizeTaskWorkspace,
  recordTaskActivity,
} from "@/lib/taskWorkspaceServer";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ taskId: string; itemId: string }> };

export async function PATCH(request: Request, { params }: RouteContext) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId, itemId } = await params;
  const body = await readJson(request);
  if (!isRecord(body) ||
      (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 500)) ||
      (body.isCompleted !== undefined && typeof body.isCompleted !== "boolean") ||
      (body.targetCompletionDate !== undefined && !isCalendarDate(body.targetCompletionDate)) ||
      (body.responsiblePersonIds !== undefined && (!Array.isArray(body.responsiblePersonIds) ||
        body.responsiblePersonIds.some((id) => !isUuid(id)))) ||
      (body.checklistName !== undefined && (typeof body.checklistName !== "string" || !body.checklistName.trim() || body.checklistName.trim().length > 200)) ||
      (body.stepInstructions !== undefined && (typeof body.stepInstructions !== "string" || body.stepInstructions.length > 2000)) ||
      (body.status !== undefined && !["Not Started", "In Progress", "Waiting", "Completed", "Blocked", "Skipped", "Reopened"].includes(String(body.status))) ||
      (body.progress !== undefined && (typeof body.progress !== "number" || !Number.isInteger(body.progress) || body.progress < 0 || body.progress > 100)) ||
      (body.title === undefined && body.isCompleted === undefined && body.targetCompletionDate === undefined &&
       body.checklistName === undefined && body.stepInstructions === undefined &&
       body.responsiblePersonIds === undefined && body.status === undefined && body.progress === undefined)) {
    return NextResponse.json({ error: "Enter a valid checklist update." }, { status: 400 });
  }
  if (body.status !== undefined && body.isCompleted !== undefined &&
      (body.status === "Completed") !== body.isCompleted) {
    return NextResponse.json({ error: "Checklist status and completion must agree." }, { status: 400 });
  }
  if (body.status === "Completed" && body.progress !== undefined && body.progress !== 100) {
    return NextResponse.json({ error: "Completed checklist items must have 100% progress." }, { status: 400 });
  }
  if (body.progress === 100 && body.status !== undefined && body.status !== "Completed") {
    return NextResponse.json({ error: "100% progress requires Completed status." }, { status: 400 });
  }
  if ((body.isCompleted === true && body.progress !== undefined && body.progress !== 100) ||
      (body.isCompleted === false && body.progress === 100)) {
    return NextResponse.json({ error: "Checklist progress and completion must agree." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const enhancementsEnabled = process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED === "true";
  const responsiblePersonIds = Array.isArray(body.responsiblePersonIds)
    ? body.responsiblePersonIds.filter(isUuid)
    : undefined;
  const enhancedFields = [
    "targetCompletionDate", "checklistName", "stepInstructions",
    "responsiblePersonIds", "status", "progress",
  ];
  if (!enhancementsEnabled && enhancedFields.some((field) => body[field] !== undefined)) {
    return NextResponse.json(
      { error: "Enhanced checklist features are disabled until the Development schema is verified." },
      { status: 503 },
    );
  }
  if (responsiblePersonIds) {
    const responsibleUsers = await areActiveTaskWorkspaceMembers(context, responsiblePersonIds);
    if (responsibleUsers.unavailable) {
      return NextResponse.json({ error: "Workspace assignees could not be verified." }, { status: 500 });
    }
    if (!responsibleUsers.valid) {
      return NextResponse.json({ error: "Choose active members of this Workspace." }, { status: 400 });
    }
  }
  const patch: Record<string, unknown> = {
    updated_by: context.access.userId,
    updated_at: new Date().toISOString(),
  };
  if (typeof body.title === "string") patch.title = body.title.trim();
  if (typeof body.isCompleted === "boolean") {
    patch.is_completed = body.isCompleted;
    patch.completed_at = body.isCompleted ? new Date().toISOString() : null;
    if (enhancementsEnabled) {
      patch.status = body.isCompleted ? "Completed" : "Reopened";
      patch.progress_percent = body.isCompleted ? 100 : 0;
      patch.reopened_at = body.isCompleted ? null : new Date().toISOString();
    }
  }
  if (enhancementsEnabled) {
    if (typeof body.targetCompletionDate === "string") patch.target_completion_date = body.targetCompletionDate;
    if (typeof body.checklistName === "string") patch.checklist_name = body.checklistName.trim();
    if (typeof body.stepInstructions === "string") patch.step_instructions = body.stepInstructions.trim() || null;
    if (responsiblePersonIds) patch.responsible_person_ids = responsiblePersonIds;
    if (typeof body.status === "string") {
      patch.status = body.status;
      patch.is_completed = body.status === "Completed";
      patch.completed_at = body.status === "Completed" ? new Date().toISOString() : null;
      if (body.status === "Completed") patch.progress_percent = 100;
      if (body.status === "Reopened") {
        patch.reopened_at = new Date().toISOString();
        patch.progress_percent = 0;
      }
    }
    if (typeof body.progress === "number") {
      patch.progress_percent = body.progress;
      if (body.progress === 100) {
        patch.status = "Completed";
        patch.is_completed = true;
        patch.completed_at = new Date().toISOString();
      } else if (body.progress < 100 && body.status === undefined && body.isCompleted === undefined) {
        patch.status = "In Progress";
        patch.is_completed = false;
        patch.completed_at = null;
        patch.reopened_at = new Date().toISOString();
      }
    }
  }
  const { data, error } = await context.admin
    .from("organisation_task_workspace_checklist_items")
    .update(patch).eq("organisation_id", context.membership.organisationId)
    .eq("task_id", taskId).eq("id", itemId).select("*").maybeSingle();
  if (error) return NextResponse.json({ error: "Checklist update failed." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Checklist item not found." }, { status: 404 });
  const activityError = await recordTaskActivity(context, "checklist_changed", "A checklist item was updated.", { itemId });
  if (activityError) return NextResponse.json({ error: "Checklist was updated, but its activity event could not be recorded." }, { status: 500 });
  return NextResponse.json({ item: data });
}
