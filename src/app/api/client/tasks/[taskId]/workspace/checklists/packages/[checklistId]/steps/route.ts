import { NextResponse } from "next/server";
import { isRecord, readJson, requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeTaskWorkspace, recordTaskActivity } from "@/lib/taskWorkspaceServer";
import { checklistPackagesEnabled, isChecklistPackageDate, isChecklistStepTitle } from "@/lib/taskChecklistPackages";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ taskId: string; checklistId: string }> };

function disabled() {
  return NextResponse.json(
    { error: "Task checklist packages are disabled until the Development schema is verified." },
    { status: 503 },
  );
}

export async function POST(request: Request, { params }: RouteContext) {
  if (!checklistPackagesEnabled()) return disabled();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId, checklistId } = await params;
  const body = await readJson(request);
  if (!isRecord(body) ||
      !isChecklistStepTitle(body.title) ||
      !isChecklistPackageDate(body.deadline) ||
      (body.instructions !== undefined && (typeof body.instructions !== "string" || body.instructions.length > 2000))) {
    return NextResponse.json({ error: "Enter a step title and its required deadline." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const { data: checklist, error: checklistError } = await context.admin
    .from("organisation_task_workspace_checklists").select("id")
    .eq("organisation_id", context.membership.organisationId).eq("task_id", taskId)
    .eq("id", checklistId).maybeSingle();
  if (checklistError) return NextResponse.json({ error: "The checklist package could not be verified." }, { status: 500 });
  if (!checklist) return NextResponse.json({ error: "Checklist package not found." }, { status: 404 });
  const { count, error: countError } = await context.admin
    .from("organisation_task_workspace_checklist_package_steps")
    .select("id", { count: "exact", head: true })
    .eq("organisation_id", context.membership.organisationId).eq("task_id", taskId)
    .eq("checklist_id", checklistId);
  if (countError) return NextResponse.json({ error: "Checklist steps could not be loaded." }, { status: 500 });
  const { data, error } = await context.admin
    .from("organisation_task_workspace_checklist_package_steps")
    .insert({
      organisation_id: context.membership.organisationId,
      task_id: taskId,
      checklist_id: checklistId,
      title: body.title.trim(),
      instructions: typeof body.instructions === "string" ? body.instructions.trim() : "",
      deadline: body.deadline,
      position: count ?? 0,
      created_by: context.access.userId,
      updated_by: context.access.userId,
    }).select("*").single();
  if (error || !data) return NextResponse.json({ error: "The checklist step could not be saved." }, { status: 500 });
  const activityError = await recordTaskActivity(context, "checklist_changed", "A task checklist step was added.", {
    checklistId, stepId: data.id,
  });
  if (activityError) return NextResponse.json({ error: "Step saved, but its activity event could not be recorded." }, { status: 500 });
  return NextResponse.json({ step: data }, { status: 201 });
}
