import { NextResponse } from "next/server";
import { isRecord } from "@/lib/admin/authorization";
import { enhancedWorkTrackerTemplate } from "@/lib/workTracker";
import {
  authorizeWorkTracker,
  isWorkTrackerDate,
  isWorkTrackerUuid,
  loadAllWorkTrackerRows,
  loadActiveWorkTrackerMembers,
  readWorkTrackerBody,
  workTrackerFailure,
} from "@/lib/workTrackerServer";

export const dynamic = "force-dynamic";

const trackerStatuses = ["Draft", "Active", "Completed", "Archived"] as const;
const periodTypes = ["Daily checklist", "Weekly tracker", "Monthly tracker", "Custom tracker"] as const;

function oneYearAfter(date: string) {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCFullYear(result.getUTCFullYear() + 1);
  return result.toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  const authorization = await authorizeWorkTracker(request);
  if ("response" in authorization) return authorization.response;
  const { context } = authorization;
  const workspaceId = context.membership.organisationId;
  const manager = context.membership.role === "client_administrator";

  const activeMembersResult = await loadActiveWorkTrackerMembers(context);
  if ("error" in activeMembersResult) return workTrackerFailure(activeMembersResult.error);
  const members = activeMembersResult.members;
  const activeUserIds = members.map(({ userId }) => userId);
  const { data: trackerRows, error: trackerError } = await loadAllWorkTrackerRows(context.admin
    .from("organisation_work_trackers")
    .select("id, organisation_id, name, description, period_type, start_date, end_date, owner_id, status, created_at, template_key")
    .eq("organisation_id", workspaceId)
    .order("start_date", { ascending: false }).order("id"));
  if (trackerError) return workTrackerFailure(trackerError);
  const ownedTrackerIds = manager
    ? []
    : (trackerRows ?? [])
      .filter(({ owner_id }) => owner_id === context.access.userId)
      .map(({ id }) => id);

  let visibleActionIds: string[] | null = null;
  if (!manager) {
    const { data: ownAssignments, error } = await loadAllWorkTrackerRows(context.admin
      .from("organisation_work_tracker_assignments")
      .select("action_id")
      .eq("organisation_id", workspaceId)
      .eq("assigned_user_id", context.access.userId)
      .order("action_id"));
    if (error) return workTrackerFailure(error);
    visibleActionIds = [...new Set((ownAssignments ?? []).map(({ action_id }) => action_id))];
  }

  const actionResult = visibleActionIds === null
    ? await loadAllWorkTrackerRows(context.admin
      .from("organisation_work_tracker_actions")
      .select("*")
      .eq("organisation_id", workspaceId)
      .order("target_date", { ascending: true }).order("id"))
    : visibleActionIds.length || ownedTrackerIds.length
      ? await loadAllWorkTrackerRows(context.admin
        .from("organisation_work_tracker_actions")
        .select("*")
        .eq("organisation_id", workspaceId)
        .or([
          visibleActionIds.length ? `id.in.(${visibleActionIds.join(",")})` : "",
          ownedTrackerIds.length ? `tracker_id.in.(${ownedTrackerIds.join(",")})` : "",
        ].filter(Boolean).join(","))
        .order("target_date", { ascending: true }).order("id"))
      : { data: [], error: null };
  if (actionResult.error) return workTrackerFailure(actionResult.error);
  const rawActions = actionResult.data ?? [];
  const permittedActionRows = manager
    ? rawActions
    : rawActions.filter((action) =>
      ownedTrackerIds.includes(action.tracker_id) ||
      visibleActionIds?.includes(action.id) === true,
    );
  const actionResultRows = permittedActionRows;
  const actionIds = [...new Set(actionResultRows.map((action) => action.id))];
  const { data: assignments, error: assignmentError } = actionIds.length
    ? await loadAllWorkTrackerRows(context.admin
      .from("organisation_work_tracker_assignments")
      .select("id, action_id, assigned_user_id, role_on_action, assignment_status, assigned_date, completed_date, notes")
      .eq("organisation_id", workspaceId)
      .in("action_id", actionIds)
      .in("assigned_user_id", activeUserIds)
      .order("id"))
    : { data: [], error: null };
  if (assignmentError) return workTrackerFailure(assignmentError);
  const trackerNames = new Map((trackerRows ?? []).map((tracker) => [tracker.id, tracker.name]));
  const assignmentsByAction = new Map<string, typeof assignments>();
  for (const assignment of assignments ?? []) {
    const existing = assignmentsByAction.get(assignment.action_id) ?? [];
    existing.push(assignment);
    assignmentsByAction.set(assignment.action_id, existing);
  }
  const linkedTaskIds = [...new Set(actionResultRows
    .map(({ linked_task_id }) => linked_task_id)
    .filter((id): id is string => Boolean(id)))];
  const linkedFolderIds = [...new Set(actionResultRows
    .map(({ document_folder_id }) => document_folder_id)
    .filter((id): id is string => Boolean(id)))];
  let taskQuery = linkedTaskIds.length
    ? context.admin.from("organisation_tasks")
      .select("id,title").eq("organisation_id", workspaceId).in("id", linkedTaskIds)
    : null;
  if (taskQuery && !manager) {
    taskQuery = taskQuery.or(
      `created_by.eq.${context.access.userId},assigned_to.eq.${context.access.userId}`,
    );
  }
  const [linkedTasksResult, linkedFoldersResult, actionDocumentsResult] = await Promise.all([
    taskQuery ?? Promise.resolve({ data: [], error: null }),
    linkedFolderIds.length
      ? context.admin.from("workspace_document_folders")
        .select("id,parent_id,name").eq("organisation_id", workspaceId).in("id", linkedFolderIds)
      : Promise.resolve({ data: [], error: null }),
    actionIds.length
      ? context.admin.from("organisation_work_tracker_action_documents")
        .select("action_id,document_id,document_version_id")
        .eq("organisation_id", workspaceId).in("action_id", actionIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (linkedTasksResult.error) return workTrackerFailure(linkedTasksResult.error);
  if (linkedFoldersResult.error) return workTrackerFailure(linkedFoldersResult.error);
  if (actionDocumentsResult.error) return workTrackerFailure(actionDocumentsResult.error);
  const linkedDocumentIds = [...new Set((actionDocumentsResult.data ?? []).map(({ document_id }) => document_id))];
  const linkedVersionIds = [...new Set((actionDocumentsResult.data ?? []).map(({ document_version_id }) => document_version_id))];
  const [linkedDocumentsResult, linkedVersionsResult] = await Promise.all([
    linkedDocumentIds.length
      ? context.admin.from("workspace_documents")
        .select("id,folder_id,display_name,updated_at")
        .eq("organisation_id", workspaceId).in("id", linkedDocumentIds)
      : Promise.resolve({ data: [], error: null }),
    linkedVersionIds.length
      ? context.admin.from("workspace_document_versions")
        .select("id,document_id,content_type,created_at,status")
        .eq("organisation_id", workspaceId).in("id", linkedVersionIds).eq("status", "ready")
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (linkedDocumentsResult.error) return workTrackerFailure(linkedDocumentsResult.error);
  if (linkedVersionsResult.error) return workTrackerFailure(linkedVersionsResult.error);
  const documentFolderIds = [...new Set((linkedDocumentsResult.data ?? [])
    .map(({ folder_id }) => folder_id)
    .filter((id): id is string => Boolean(id)))];
  const linkedDocumentFoldersResult = documentFolderIds.length
    ? await context.admin.from("workspace_document_folders")
      .select("id,name").eq("organisation_id", workspaceId).in("id", documentFolderIds)
    : { data: [], error: null };
  if (linkedDocumentFoldersResult.error) return workTrackerFailure(linkedDocumentFoldersResult.error);
  const linkedTaskNames = new Map((linkedTasksResult.data ?? []).map(({ id, title }) => [id, title]));
  const linkedFolderNames = new Map((linkedFoldersResult.data ?? []).map(({ id, name }) => [id, name]));
  for (const folder of linkedDocumentFoldersResult.data ?? []) linkedFolderNames.set(folder.id, folder.name);
  const linkedDocuments = new Map((linkedDocumentsResult.data ?? []).map((document) => [document.id, document]));
  const linkedVersions = new Map((linkedVersionsResult.data ?? []).map((version) => [version.id, version]));
  const documentsByAction = new Map<string, Array<{
    id: string;
    version_id: string;
    display_name: string;
    folder_name: string | null;
    content_type: string | null;
    updated_at: string;
  }>>();
  for (const link of actionDocumentsResult.data ?? []) {
    const document = linkedDocuments.get(link.document_id);
    const version = linkedVersions.get(link.document_version_id);
    if (!document || !version) continue;
    const existing = documentsByAction.get(link.action_id) ?? [];
    existing.push({
      id: document.id,
      version_id: version.id,
      display_name: document.display_name,
      folder_name: document.folder_id ? linkedFolderNames.get(document.folder_id) ?? null : null,
      content_type: version.content_type,
      updated_at: document.updated_at,
    });
    documentsByAction.set(link.action_id, existing);
  }
  const actions = actionResultRows.map((action) => ({
    ...action,
    tracker_name: trackerNames.get(action.tracker_id) ?? "",
    linked_task_title: action.linked_task_id ? linkedTaskNames.get(action.linked_task_id) ?? null : null,
    document_folder_name: action.document_folder_id ? linkedFolderNames.get(action.document_folder_id) ?? null : null,
    linked_documents: documentsByAction.get(action.id) ?? [],
    assignments: assignmentsByAction.get(action.id) ?? [],
  }));
  const { data: activityRows, error: activityError } = actionIds.length
    ? await loadAllWorkTrackerRows(context.admin
      .from("organisation_work_tracker_activity")
      .select("id, action_id, actor_id, event_type, summary, details, created_at")
      .eq("organisation_id", workspaceId)
      .in("action_id", actionIds)
      .order("created_at", { ascending: false }).order("id"))
    : { data: [], error: null };
  if (activityError) return workTrackerFailure(activityError);
  const actorIds = [...new Set((activityRows ?? []).map(({ actor_id }) => actor_id))];
  const { data: actorProfiles, error: actorProfilesError } = actorIds.length
    ? await loadAllWorkTrackerRows(context.admin.from("profiles").select("id, display_name").in("id", actorIds))
    : { data: [], error: null };
  if (actorProfilesError) return workTrackerFailure(actorProfilesError);
  const actorNames = new Map((actorProfiles ?? []).map(({ id, display_name }) => [
    id,
    display_name || "Workspace user",
  ]));
  const activity = (activityRows ?? []).map((event) => ({
    ...event,
    actor_name: actorNames.get(event.actor_id) ?? "Workspace user",
  }));
  const visibleTrackerIds = new Set(actions.map(({ tracker_id }) => tracker_id));
  const actionTrackerById = new Map(actionResultRows.map(({ id, tracker_id }) => [id, tracker_id]));
  const templateTrackerIds = new Set((activityRows ?? [])
    .filter((event) => event.event_type === "created_from_template" &&
      isRecord(event.details) && event.details.template === "enhanced-work-tracker")
    .map((event) => actionTrackerById.get(event.action_id))
    .filter((id): id is string => Boolean(id)));
  const trackers = (trackerRows ?? [])
    .filter((tracker) => manager || ownedTrackerIds.includes(tracker.id) || visibleTrackerIds.has(tracker.id))
    .map((tracker) => ({
      ...tracker,
      template_key: tracker.template_key ?? (templateTrackerIds.has(tracker.id) ? "enhanced-work-tracker" : null),
    }));
  const { data: trackerEvents, error: trackerEventsError } = trackers.length
    ? await loadAllWorkTrackerRows(context.admin.from("organisation_work_tracker_events")
      .select("id,tracker_id,actor_id,event_type,summary,details,created_at")
      .eq("organisation_id", workspaceId)
      .in("tracker_id", trackers.map(({ id }) => id))
      .order("created_at", { ascending: false }).order("id"))
    : { data: [], error: null };
  if (trackerEventsError) return workTrackerFailure(trackerEventsError);

  return NextResponse.json(
    {
      workspaceId,
      role: context.membership.role,
      trackers,
      actions,
      members,
      activity,
      trackerEvents: trackerEvents ?? [],
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const body = await readWorkTrackerBody(request);
  if (!body) return NextResponse.json({ error: "Provide valid Work Tracker details." }, { status: 400 });
  const authorization = await authorizeWorkTracker(request, body, {
    managerOnly: false,
mutation: true,
  });
  if ("response" in authorization) return authorization.response;
  const { context } = authorization;
  const workspaceId = context.membership.organisationId;
  const membersResult = await loadActiveWorkTrackerMembers(context);
  if ("error" in membersResult) return workTrackerFailure(membersResult.error);
  const memberIds = new Set(membersResult.members.map(({ userId }) => userId));

  const today = new Date().toISOString().slice(0, 10);
  const isTemplate = body.template === "enhanced-work-tracker";
  const name = body.name;
  const description = isTemplate
    ? "Action register created from the Enhanced Work Tracker template. Original responsibility notes are retained; assign active Workspace members to each action."
    : body.description;
  const periodType = isTemplate ? "Custom tracker" : body.periodType;
  const startDate = isTemplate
    ? (isWorkTrackerDate(body.startDate) ? body.startDate : today)
    : body.startDate;
  const endDate = isTemplate
    ? (isWorkTrackerDate(body.endDate)
      ? body.endDate
      : oneYearAfter(isWorkTrackerDate(startDate) ? startDate : today))
    : body.endDate;
  const isManager = context.membership.role === "client_administrator";
  const ownerId = isManager ? body.ownerId : context.access.userId;
  const status = isTemplate ? "Draft" : isManager ? body.status : "Active";

  if (
    typeof name !== "string" || !name.trim() || name.trim().length > 120 ||
    typeof description !== "string" || description.length > 2000 ||
    !periodTypes.includes(periodType as (typeof periodTypes)[number]) ||
    !isWorkTrackerDate(startDate) || !isWorkTrackerDate(endDate) || startDate > endDate ||
    !isWorkTrackerUuid(ownerId) || !memberIds.has(ownerId) ||
    !trackerStatuses.includes(status as (typeof trackerStatuses)[number])
  ) {
    return NextResponse.json({ error: "Check the tracker name, dates, status and active Workspace owner." }, { status: 400 });
  }

  if (isTemplate) {
    const requestKey = body.requestKey;
    if (!isWorkTrackerUuid(requestKey) ||
        (body.allowDuplicate !== undefined && typeof body.allowDuplicate !== "boolean")) {
      return NextResponse.json({ error: "Provide a valid template request key and duplicate confirmation." }, { status: 400 });
    }
    const rows = enhancedWorkTrackerTemplate.map((action) => ({
      actionNumber: action.actionNumber,
      workstream: action.workstream,
      title: action.title,
      originalTiming: action.originalTiming,
      priority: action.priority,
      status: action.status,
      progressPercent: action.progressPercent,
      dependenciesNotes: [
        `Original responsible person text: ${action.originalAssignees} | Original status: ${action.originalStatus ?? action.status}`,
        action.notes,
      ].filter(Boolean).join(" | "),
    }));
    const { data: created, error } = await context.admin.rpc("create_enhanced_work_tracker", {
      p_organisation_id: workspaceId,
      p_owner_id: ownerId,
      p_actor_id: context.access.userId,
      p_name: name.trim(),
      p_description: description.trim(),
      p_start_date: startDate,
      p_end_date: endDate,
      p_actions: rows,
      p_request_key: requestKey,
      p_allow_duplicate: body.allowDuplicate === true,
    });
    if (error) return workTrackerFailure(error);
    if (!isRecord(created) || !isRecord(created.tracker) ||
        typeof created.tracker.id !== "string" ||
        typeof created.actionCount !== "number") {
      return workTrackerFailure();
    }
    if (created.duplicate === true) {
      if (!isManager) {
        return NextResponse.json({ workspaceId, duplicate: true });
      }
      return NextResponse.json({
        workspaceId,
        duplicate: true,
        tracker: created.tracker,
        actionCount: created.actionCount,
        workstreamCount: created.workstreamCount,
      });
    }
    if (!isManager) {
      const { data: templateActions, error: templateActionsError } = await context.admin
        .from("organisation_work_tracker_actions")
        .select("id")
        .eq("organisation_id", workspaceId)
        .eq("tracker_id", created.tracker.id);
      if (templateActionsError) return workTrackerFailure(templateActionsError);
      const actionIds = (templateActions ?? []).map(({ id }) => id);
      if (actionIds.length) {
        const { error: assignmentError } = await context.admin
          .from("organisation_work_tracker_assignments")
          .upsert(actionIds.map((actionId) => ({
            organisation_id: workspaceId,
            action_id: actionId,
            assigned_user_id: context.access.userId,
            role_on_action: "Contributor",
            assignment_status: "Not Started",
          })), { onConflict: "organisation_id,action_id,assigned_user_id" });
        if (assignmentError) return workTrackerFailure(assignmentError);
      }
    }
    return NextResponse.json({
      workspaceId,
      tracker: created.tracker,
      actionCount: created.actionCount,
      workstreamCount: created.workstreamCount,
      replayed: created.replayed === true,
    }, { status: 201 });
  }

  const { data: tracker, error: trackerError } = await context.admin
    .from("organisation_work_trackers")
    .insert({
      organisation_id: workspaceId,
      name: name.trim(),
      description: description.trim(),
      period_type: periodType,
      start_date: startDate,
      end_date: endDate,
      owner_id: ownerId,
      status,
      created_by: context.access.userId,
    })
    .select("id, organisation_id, name, description, period_type, start_date, end_date, owner_id, status, created_at, template_key")
    .single();
  if (trackerError || !tracker) return workTrackerFailure(trackerError ?? undefined);
  const { error: eventError } = await context.admin.from("organisation_work_tracker_events").insert({
    organisation_id: workspaceId,
    tracker_id: tracker.id,
    actor_id: context.access.userId,
    event_type: "tracker_created",
    summary: "Created a Workspace tracker",
    details: {},
  });
  if (eventError) return workTrackerFailure(eventError);
  return NextResponse.json({ workspaceId, tracker }, { status: 201 });
}

export async function PATCH(request: Request) {
  const body = await readWorkTrackerBody(request);
  if (!body) return NextResponse.json({ error: "Provide valid Work Tracker details." }, { status: 400 });
  const authorization = await authorizeWorkTracker(request, body, {
    managerOnly: false,
        mutation: true,
  });
  if ("response" in authorization) return authorization.response;
  if (!isWorkTrackerUuid(body.trackerId)) return NextResponse.json({ error: "Provide a valid tracker." }, { status: 400 });
  const { context } = authorization;
  const isManager = context.membership.role === "client_administrator";
  const editableFields = ["name", "description", "startDate", "endDate", "status"];
  if (!editableFields.some((field) => body[field] !== undefined)) {
    return NextResponse.json({ error: "Provide tracker details to update." }, { status: 400 });
  }
  if (
    (body.name !== undefined && (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 120)) ||
    (body.description !== undefined && body.description !== null && (typeof body.description !== "string" || body.description.length > 2000)) ||
    (body.startDate !== undefined && !isWorkTrackerDate(body.startDate)) ||
    (body.endDate !== undefined && !isWorkTrackerDate(body.endDate)) ||
    (body.status !== undefined && !trackerStatuses.includes(body.status as (typeof trackerStatuses)[number]))
  ) {
    return NextResponse.json({ error: "Check the tracker name, description, dates and status." }, { status: 400 });
  }
  const { data: existing, error: existingError } = await context.admin
    .from("organisation_work_trackers")
    .select("id,owner_id,name,description,start_date,end_date,status")
    .eq("organisation_id", context.membership.organisationId)
    .eq("id", body.trackerId)
    .maybeSingle();
  if (existingError) return workTrackerFailure(existingError);
  if (!existing) return NextResponse.json({ error: "Tracker was not found in this Workspace." }, { status: 404 });
  if (!isManager && existing.owner_id !== context.access.userId) {
    return NextResponse.json({ error: "Members can only edit trackers owned by themselves." }, { status: 403 });
  }
  if (!isManager && body.status !== undefined) {
    return NextResponse.json({ error: "Only a Workspace Manager can change tracker status." }, { status: 403 });
  }
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.name !== undefined) updates.name = body.name.trim();
  if (body.description !== undefined) updates.description = typeof body.description === "string" ? body.description.trim() || null : null;
  if (body.startDate !== undefined) updates.start_date = body.startDate;
  if (body.endDate !== undefined) updates.end_date = body.endDate;
  if (body.status !== undefined) updates.status = body.status;
  const startDate = typeof updates.start_date === "string" ? updates.start_date : existing.start_date;
  const endDate = typeof updates.end_date === "string" ? updates.end_date : existing.end_date;
  if (startDate > endDate) return NextResponse.json({ error: "Tracker start date must be on or before its target date." }, { status: 400 });
  const { data, error } = await context.admin
    .from("organisation_work_trackers")
    .update(updates)
    .eq("organisation_id", context.membership.organisationId)
    .eq("id", body.trackerId)
    .select("id,organisation_id,name,description,period_type,start_date,end_date,owner_id,status,created_at,template_key")
    .maybeSingle();
  if (error) return workTrackerFailure(error);
  if (!data) return NextResponse.json({ error: "Tracker was not found in this Workspace." }, { status: 404 });
  const statusChanged = body.status !== undefined && body.status !== existing.status;
  const { error: eventError } = await context.admin.from("organisation_work_tracker_events").insert({
    organisation_id: context.membership.organisationId,
    tracker_id: body.trackerId,
    actor_id: context.access.userId,
    event_type: statusChanged
      ? body.status === "Archived" ? "tracker_archived" : body.status === "Active" && existing.status === "Archived" ? "tracker_restored" : "tracker_updated"
      : "tracker_updated",
    summary: statusChanged ? `Changed tracker status to ${body.status}` : "Updated tracker details",
    details: { updatedFields: Object.keys(updates).filter((key) => key !== "updated_at") },
  });
  if (eventError) return workTrackerFailure(eventError);
  return NextResponse.json({ workspaceId: context.membership.organisationId, tracker: data });
}
