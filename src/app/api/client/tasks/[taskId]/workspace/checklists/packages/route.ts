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
type RouteContext = { params: Promise<{ taskId: string }> };

function disabled() {
  return NextResponse.json(
    { error: "Task checklist packages are disabled until the Development schema is verified." },
    { status: 503 },
  );
}

function failure() {
  return NextResponse.json({ error: "Task checklist packages are unavailable." }, { status: 500 });
}

export async function GET(request: Request, { params }: RouteContext) {
  if (!checklistPackagesEnabled()) return disabled();
  const { taskId } = await params;
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const workspaceId = context.membership.organisationId;
  const { data: packages, error: packageError } = await context.admin
    .from("organisation_task_workspace_checklists")
    .select("*").eq("organisation_id", workspaceId).eq("task_id", taskId)
    .order("target_date").order("created_at");
  if (packageError) return failure();

  const packageIds = (packages ?? []).map((item) => item.id);
  if (!packageIds.length) {
    return NextResponse.json({ checklists: [] }, { headers: { "Cache-Control": "no-store" } });
  }
  const [stepsResult, commentsResult, attachmentsResult, historyResult] = await Promise.all([
    context.admin.from("organisation_task_workspace_checklist_package_steps")
      .select("*").eq("organisation_id", workspaceId).eq("task_id", taskId)
      .in("checklist_id", packageIds).order("position"),
    context.admin.from("organisation_task_workspace_checklist_package_comments")
      .select("*").eq("organisation_id", workspaceId).eq("task_id", taskId)
      .in("checklist_id", packageIds).order("created_at"),
    context.admin.from("organisation_task_workspace_checklist_package_attachments")
      .select("id, checklist_id, step_id, uploaded_by, file_name, content_type, file_size, sha256, created_at")
      .eq("organisation_id", workspaceId).eq("task_id", taskId)
      .in("checklist_id", packageIds).is("deleted_at", null).order("created_at"),
    context.admin.from("organisation_task_workspace_checklist_package_history")
      .select("*").eq("organisation_id", workspaceId).eq("task_id", taskId)
      .in("checklist_id", packageIds).order("changed_at", { ascending: false }),
  ]);
  if (stepsResult.error || commentsResult.error || attachmentsResult.error || historyResult.error) return failure();

  const steps = stepsResult.data ?? [];
  const comments = commentsResult.data ?? [];
  const attachments = attachmentsResult.data ?? [];
  const history = historyResult.data ?? [];
  const actorIds = [...new Set([
    ...comments.map((row) => row.author_id),
    ...attachments.map((row) => row.uploaded_by),
    ...history.map((row) => row.actor_id),
  ].filter((id): id is string => typeof id === "string"))];
  const { data: profiles, error: profileError } = actorIds.length
    ? await context.admin.from("profiles").select("id, display_name").in("id", actorIds)
    : { data: [], error: null };
  if (profileError) return failure();
  const profileNames = new Map((profiles ?? []).map((profile) => [profile.id, profile.display_name ?? "Workspace user"]));

  return NextResponse.json({
    checklists: (packages ?? []).map((item) => ({
      ...item,
      steps: steps.filter((step) => step.checklist_id === item.id),
      comments: comments.filter((comment) => comment.checklist_id === item.id).map((comment) => ({
        ...comment,
        author_name: profileNames.get(comment.author_id) ?? "Workspace user",
      })),
      attachments: attachments.filter((attachment) => attachment.checklist_id === item.id).map((attachment) => ({
        ...attachment,
        uploaded_by_name: profileNames.get(attachment.uploaded_by) ?? "Workspace user",
      })),
      history: history.filter((event) => event.checklist_id === item.id).map((event) => ({
        ...event,
        actor_name: profileNames.get(event.actor_id) ?? "Workspace user",
      })),
    })),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request, { params }: RouteContext) {
  if (!checklistPackagesEnabled()) return disabled();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId } = await params;
  const body = await readJson(request);
  if (!isRecord(body) ||
      !isChecklistPackageTitle(body.title) ||
      !isChecklistPackageDate(body.targetDate) ||
      (body.description !== undefined && !isChecklistPackageDescription(body.description)) ||
      (body.responsiblePersonIds !== undefined && !isChecklistResponsibleMemberList(body.responsiblePersonIds))) {
    return NextResponse.json({ error: "Enter a checklist name, target date, and valid optional details." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const responsiblePersonIds = body.responsiblePersonIds ?? [];
  const responsibleUsers = await areActiveTaskWorkspaceMembers(context, responsiblePersonIds);
  if (responsibleUsers.unavailable) return failure();
  if (!responsibleUsers.valid) {
    return NextResponse.json({ error: "Choose active members of this Workspace." }, { status: 400 });
  }
  const { data, error } = await context.admin
    .from("organisation_task_workspace_checklists")
    .insert({
      organisation_id: context.membership.organisationId,
      task_id: taskId,
      title: body.title.trim(),
      description: typeof body.description === "string" ? body.description.trim() : "",
      target_date: body.targetDate,
      responsible_person_ids: responsiblePersonIds,
      created_by: context.access.userId,
      updated_by: context.access.userId,
    }).select("*").single();
  if (error || !data) return failure();
  const activityError = await recordTaskActivity(context, "checklist_changed", "A task checklist package was created.", {
    checklistId: data.id,
  });
  if (activityError) return failure();
  return NextResponse.json({ checklist: data }, { status: 201 });
}
