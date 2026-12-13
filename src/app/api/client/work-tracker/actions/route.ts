import { NextResponse } from "next/server";
import {
  workTrackerPriorities,
  workTrackerStatuses,
} from "@/lib/workTracker";
import {
  authorizeWorkTracker,
  isWorkTrackerDate,
  isWorkTrackerTime,
  isWorkTrackerUuid,
  loadActiveWorkTrackerMembers,
  readWorkTrackerBody,
  type WorkTrackerContext,
  workTrackerFailure,
} from "@/lib/workTrackerServer";

export const dynamic = "force-dynamic";

const assignmentRoles = ["Lead", "Contributor", "Reviewer"] as const;
const assignmentStatuses = ["Not Started", "In Progress", "Waiting", "On Hold", "Under Review", "Completed"] as const;

async function removeIncompleteAction(context: WorkTrackerContext, actionId: string) {
  const { error } = await context.admin
    .from("organisation_work_tracker_actions")
    .delete()
    .eq("organisation_id", context.membership.organisationId)
    .eq("id", actionId);
  if (error) {
    console.error("Could not remove an incomplete Work Tracker action.", { code: error.code });
    return false;
  }
  return true;
}

async function validateLinks(
  context: WorkTrackerContext,
  taskId: unknown,
  folderId: unknown,
) {
  if (taskId !== undefined && taskId !== null && taskId !== "" && !isWorkTrackerUuid(taskId)) return false;
  if (folderId !== undefined && folderId !== null && folderId !== "" && !isWorkTrackerUuid(folderId)) return false;
  const workspaceId = context.membership.organisationId;
  if (taskId) {
    const { data, error } = await context.admin
      .from("organisation_tasks").select("id")
      .eq("organisation_id", workspaceId).eq("id", taskId).maybeSingle();
    if (error || !data) return false;
  }
  if (folderId) {
    const { data, error } = await context.admin
      .from("workspace_document_folders").select("id")
      .eq("organisation_id", workspaceId).eq("id", folderId).maybeSingle();
    if (error || !data) return false;
  }
  return true;
}

async function resolveLinkedDocuments(context: WorkTrackerContext, value: unknown) {
  if (value === undefined) return { documentIds: null, versions: [] as Array<{ document_id: string; id: string }> };
  if (!Array.isArray(value) || value.length > 50 ||
      !value.every((id) => isWorkTrackerUuid(id))) {
    return false;
  }
  const documentIds = [...new Set(value as string[])];
  if (!documentIds.length) return { documentIds, versions: [] };
  const workspaceId = context.membership.organisationId;
  const { data: documents, error: documentError } = await context.admin
    .from("workspace_documents").select("id")
    .eq("organisation_id", workspaceId)
    .in("id", documentIds);
  if (documentError) return { error: documentError };
  if ((documents ?? []).length !== documentIds.length) return false;
  const { data: versions, error: versionError } = await context.admin
    .from("workspace_document_versions").select("id,document_id,created_at")
    .eq("organisation_id", workspaceId).eq("status", "ready")
    .in("document_id", documentIds).order("created_at", { ascending: false });
  if (versionError) return { error: versionError };
  const latest = new Map<string, { document_id: string; id: string }>();
  for (const version of versions ?? []) {
    if (!latest.has(version.document_id)) latest.set(version.document_id, version);
  }
  if (latest.size !== documentIds.length) return false;
  return { documentIds, versions: [...latest.values()] };
}

async function replaceActionDocuments(
  context: WorkTrackerContext,
  actionId: string,
  actorId: string,
  linked: { documentIds: string[] | null; versions: Array<{ document_id: string; id: string }> },
) {
  if (linked.documentIds === null) return { added: 0, removed: 0 };
  const workspaceId = context.membership.organisationId;
  const { data: existing, error: existingError } = await context.admin
    .from("organisation_work_tracker_action_documents")
    .select("document_id")
    .eq("organisation_id", workspaceId).eq("action_id", actionId);
  if (existingError) return null;
  const existingIds = new Set((existing ?? []).map(({ document_id }) => document_id));
  const desiredIds = new Set(linked.documentIds);
  const rows = linked.versions.map((version) => ({
    organisation_id: workspaceId,
    action_id: actionId,
    document_id: version.document_id,
    document_version_id: version.id,
    created_by: actorId,
  }));
  if (rows.length) {
    const { error } = await context.admin.from("organisation_work_tracker_action_documents")
      .upsert(rows, { onConflict: "organisation_id,action_id,document_id" });
    if (error) return null;
  }
  const removedIds = [...existingIds].filter((id) => !desiredIds.has(id));
  if (removedIds.length) {
    const { error } = await context.admin.from("organisation_work_tracker_action_documents")
      .delete().eq("organisation_id", workspaceId).eq("action_id", actionId)
      .in("document_id", removedIds);
    if (error) return null;
  }
  return {
    added: [...desiredIds].filter((id) => !existingIds.has(id)).length,
    removed: removedIds.length,
  };
}

export async function POST(request: Request) {
  const body = await readWorkTrackerBody(request);
  if (!body) return NextResponse.json({ error: "Provide valid action details." }, { status: 400 });
  const authorization = await authorizeWorkTracker(request, body, {
    managerOnly: false,
mutation: true,
  });
  if ("response" in authorization) return authorization.response;
  const { context } = authorization;
  const workspaceId = context.membership.organisationId;
  const isManager = context.membership.role === "client_administrator";
  const membersResult = await loadActiveWorkTrackerMembers(context);
  if ("error" in membersResult) return workTrackerFailure(membersResult.error);
  const activeMemberIds = new Set(membersResult.members.map(({ userId }) => userId));
  if (body.assignedUserIds !== undefined && !Array.isArray(body.assignedUserIds)) {
    return NextResponse.json({ error: "Action assignments must be a list of active Workspace members." }, { status: 400 });
  }
  const requestedAssignedUserIds = Array.isArray(body.assignedUserIds)
    ? [...new Set(body.assignedUserIds)]
    : [];
  if (!isManager && requestedAssignedUserIds.length > 0) {
    return NextResponse.json({ error: "Only a Workspace Manager can assign actions to other members." }, { status: 403 });
  }
  const assignedUserIds = isManager
    ? requestedAssignedUserIds
    : [context.access.userId];
  if (!isManager && body.reviewRequired === true) {
    return NextResponse.json({ error: "Only a Workspace Manager can require action review." }, { status: 403 });
  }
  const priority = body.priority ?? "None";
  const status = body.status ?? "Not Started";
  const progressPercent = status === "Completed" ? 100 : body.progressPercent ?? 0;

  if (
    !isWorkTrackerUuid(body.trackerId) ||
    typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 500 ||
    (body.workstream !== undefined && (typeof body.workstream !== "string" || body.workstream.length > 200)) ||
    (body.originalTiming !== undefined && (typeof body.originalTiming !== "string" || body.originalTiming.length > 500)) ||
    (body.nextAction !== undefined && (typeof body.nextAction !== "string" || body.nextAction.length > 2000)) ||
    (body.dependenciesNotes !== undefined && (typeof body.dependenciesNotes !== "string" || body.dependenciesNotes.length > 4000)) ||
    !workTrackerPriorities.includes(priority as (typeof workTrackerPriorities)[number]) ||
    !workTrackerStatuses.includes(status as (typeof workTrackerStatuses)[number]) ||
    !Number.isInteger(progressPercent) || Number(progressPercent) < 0 || Number(progressPercent) > 100 ||
    (body.targetDate !== undefined && body.targetDate !== null && body.targetDate !== "" && !isWorkTrackerDate(body.targetDate)) ||
    (body.targetTime !== undefined && body.targetTime !== null && body.targetTime !== "" && !isWorkTrackerTime(body.targetTime)) ||
    (body.dateAssigned !== undefined && body.dateAssigned !== null && body.dateAssigned !== "" && !isWorkTrackerDate(body.dateAssigned)) ||
    (body.actualCompletion !== undefined && body.actualCompletion !== null && body.actualCompletion !== "" && !isWorkTrackerDate(body.actualCompletion)) ||
    !assignedUserIds.every((userId) => isWorkTrackerUuid(userId) && activeMemberIds.has(userId)) ||
    assignedUserIds.length > 50 ||
    (body.reviewRequired !== undefined && typeof body.reviewRequired !== "boolean")
  ) {
    return NextResponse.json({ error: "Check the action details, dates, status and active Workspace assignments." }, { status: 400 });
  }
  const { data: tracker, error: trackerError } = await context.admin
    .from("organisation_work_trackers")
    .select("id, owner_id")
    .eq("organisation_id", workspaceId)
    .eq("id", body.trackerId)
    .maybeSingle();
  if (trackerError) return workTrackerFailure(trackerError);
  if (!tracker) {
    return NextResponse.json(
      { error: "Tracker was not found in this Workspace." },
      { status: 404 },
    );
  }
  if (!isManager && tracker.owner_id !== context.access.userId) {
    return NextResponse.json(
      { error: "Members can only create actions in trackers they own." },
      { status: 403 },
    );
  }
  if (!(await validateLinks(context, body.linkedTaskId, body.documentFolderId))) {
    return NextResponse.json({ error: "Linked tasks and document folders must belong to this Workspace." }, { status: 400 });
  }
  const linkedDocuments = await resolveLinkedDocuments(context, body.linkedDocumentIds);
  if (linkedDocuments === false) return NextResponse.json({ error: "Select only available documents from this Workspace." }, { status: 400 });
  if ("error" in linkedDocuments) return workTrackerFailure(linkedDocuments.error);

  const { data: action, error: actionError } = await context.admin
    .from("organisation_work_tracker_actions")
    .insert({
      organisation_id: workspaceId,
      tracker_id: body.trackerId,
      action_number: typeof body.actionNumber === "string" ? body.actionNumber.slice(0, 40) : null,
      workstream: typeof body.workstream === "string" ? body.workstream.trim() || null : null,
      title: body.title.trim(),
      original_timing: typeof body.originalTiming === "string" ? body.originalTiming.trim() || null : null,
      target_date: body.targetDate || null,
      target_time: body.targetTime || null,
      priority,
      status,
      progress_percent: progressPercent,
      date_assigned: isWorkTrackerDate(body.dateAssigned) ? body.dateAssigned : null,
      actual_completion: status === "Completed"
        ? (isWorkTrackerDate(body.actualCompletion) ? body.actualCompletion : new Date().toISOString().slice(0, 10))
        : null,
      linked_task_id: body.linkedTaskId || null,
      document_folder_id: body.documentFolderId || null,
      document_link: typeof body.documentLink === "string" ? body.documentLink.slice(0, 2000) || null : null,
      dependencies_notes: typeof body.dependenciesNotes === "string" ? body.dependenciesNotes.trim() || null : null,
      next_action: typeof body.nextAction === "string" ? body.nextAction.trim() || null : null,
      review_required: body.reviewRequired === true,
      created_by: context.access.userId,
      updated_by: context.access.userId,
    })
    .select("*")
    .single();
  if (actionError || !action) return workTrackerFailure(actionError ?? undefined);

  const documentChanges = await replaceActionDocuments(context, action.id, context.access.userId, linkedDocuments);
  if (!documentChanges) {
    const removed = await removeIncompleteAction(context, action.id);
    return NextResponse.json({
      error: removed
        ? "The linked documents could not be saved; the incomplete action was removed."
        : "The linked documents could not be saved and the incomplete action could not be removed. Contact support before retrying.",
    }, { status: 500 });
  }

  if (assignedUserIds.length) {
    const { error: assignmentError } = await context.admin
      .from("organisation_work_tracker_assignments")
      .insert(assignedUserIds.map((assignedUserId) => ({
        organisation_id: workspaceId,
        action_id: action.id,
        assigned_user_id: assignedUserId,
        role_on_action: "Contributor",
        assignment_status: "Not Started",
      })));
    if (assignmentError) {
      const removed = await removeIncompleteAction(context, action.id);
      return NextResponse.json({
        error: removed
          ? "The assignments could not be saved; the incomplete action was removed."
          : "The assignments could not be saved and the incomplete action could not be removed. Contact support before retrying.",
      }, { status: 500 });
    }
  }

  const { error: activityError } = await context.admin
    .from("organisation_work_tracker_activity")
    .insert({
      organisation_id: workspaceId,
      action_id: action.id,
      actor_id: context.access.userId,
      event_type: "action_created",
      summary: "Created a Work Tracker action",
      details: { assignedUserIds, linkedDocumentCount: linkedDocuments.documentIds?.length ?? 0 },
    });
  if (activityError) {
    const removed = await removeIncompleteAction(context, action.id);
    return NextResponse.json({
      error: removed
        ? "The action history could not be saved; the incomplete action was removed."
        : "The action history could not be saved and the incomplete action could not be removed. Contact support before retrying.",
    }, { status: 500 });
  }
  return NextResponse.json({ workspaceId, action }, { status: 201 });
}

export async function PATCH(request: Request) {
  const body = await readWorkTrackerBody(request);
  if (!body) return NextResponse.json({ error: "Provide valid action details." }, { status: 400 });
  const assigning = body.operation === "assign";
  const editing = body.operation === "update";
  const authorization = await authorizeWorkTracker(request, body, {
    managerOnly: assigning,
    mutation: true,
  });
  if ("response" in authorization) return authorization.response;
  const { context } = authorization;
  const workspaceId = context.membership.organisationId;
  const isManager = context.membership.role === "client_administrator";
  if (!isWorkTrackerUuid(body.actionId)) {
    return NextResponse.json({ error: "Provide a valid action." }, { status: 400 });
  }
  const { data: action, error: actionError } = await context.admin
    .from("organisation_work_tracker_actions")
    .select("*")
    .eq("organisation_id", workspaceId)
    .eq("id", body.actionId)
    .maybeSingle();
  if (actionError) return workTrackerFailure(actionError);
  if (!action) return NextResponse.json({ error: "Action was not found in this Workspace." }, { status: 404 });

  if (assigning) {
    if (context.membership.role !== "client_administrator") {
      return NextResponse.json({ error: "Only the Workspace Manager can assign actions." }, { status: 403 });
    }
    const membersResult = await loadActiveWorkTrackerMembers(context);
    if ("error" in membersResult) return workTrackerFailure(membersResult.error);
    const activeMemberIds = new Set(membersResult.members.map(({ userId }) => userId));
    const assignments = Array.isArray(body.assignments) ? body.assignments : null;
    if (
      !assignments ||
      assignments.length > 50 ||
      !assignments.every((assignment) =>
        typeof assignment === "object" && assignment !== null &&
        "userId" in assignment && isWorkTrackerUuid(assignment.userId) && activeMemberIds.has(assignment.userId) &&
        "role" in assignment && assignmentRoles.includes(assignment.role as (typeof assignmentRoles)[number])
      )
    ) {
      return NextResponse.json({ error: "Assign only active Workspace members with a valid action role." }, { status: 400 });
    }
    const uniqueAssignments = [...new Map(assignments.map((item) => [item.userId, item])).values()];
    const desiredIds = uniqueAssignments.map(({ userId }) => userId);
    const { data: existing, error: existingError } = await context.admin
      .from("organisation_work_tracker_assignments")
      .select("assigned_user_id")
      .eq("organisation_id", workspaceId)
      .eq("action_id", action.id);
    if (existingError) return workTrackerFailure(existingError);
    if (uniqueAssignments.length) {
      const { error } = await context.admin.from("organisation_work_tracker_assignments")
        .upsert(uniqueAssignments.map(({ userId, role }) => ({
          organisation_id: workspaceId,
          action_id: action.id,
          assigned_user_id: userId,
          role_on_action: role,
        })), { onConflict: "organisation_id,action_id,assigned_user_id" });
      if (error) return workTrackerFailure(error);
    }
    const removedUserIds = [...new Set((existing ?? [])
      .map(({ assigned_user_id }) => assigned_user_id)
      .filter((userId) => !desiredIds.includes(userId)))];
    if (removedUserIds.length) {
      const { error } = await context.admin
        .from("organisation_work_tracker_assignments")
        .delete()
        .eq("organisation_id", workspaceId)
        .eq("action_id", action.id)
        .in("assigned_user_id", removedUserIds);
      if (error) return workTrackerFailure(error);
    }
    const { error: activityError } = await context.admin
      .from("organisation_work_tracker_activity")
      .insert({
        organisation_id: workspaceId,
        action_id: action.id,
        actor_id: context.access.userId,
        event_type: "assignments_changed",
        summary: "Updated Work Tracker action assignments",
        details: { assignedUserIds: desiredIds, removedUserIds },
      });
    if (activityError) return workTrackerFailure(activityError);
    return NextResponse.json({ workspaceId, actionId: action.id, assignedUserIds: desiredIds });
  }

  if (editing) {
    if (!isManager) {
      if (body.reviewRequired !== undefined) {
        return NextResponse.json({ error: "Only a Workspace Manager can change review requirements." }, { status: 403 });
      }
      if (action.created_by !== context.access.userId) {
        return NextResponse.json({ error: "Members can edit only actions they created." }, { status: 403 });
      }
      const { data: tracker, error: trackerError } = await context.admin
        .from("organisation_work_trackers")
        .select("id,owner_id")
        .eq("organisation_id", workspaceId)
        .eq("id", action.tracker_id)
        .maybeSingle();
      if (trackerError) return workTrackerFailure(trackerError);
      if (!tracker || tracker.owner_id !== context.access.userId) {
        return NextResponse.json({ error: "Members can edit actions only in trackers they own." }, { status: 403 });
      }
    }
    const editableFields = [
      "title", "workstream", "originalTiming", "targetDate", "targetTime",
      "priority", "status", "progressPercent", "dateAssigned", "actualCompletion",
      "linkedTaskId", "documentFolderId", "documentLink", "dependenciesNotes",
      "nextAction", "reviewRequired", "linkedDocumentIds",
    ];
    if (!editableFields.some((field) => body[field] !== undefined)) {
      return NextResponse.json({ error: "Provide at least one action field to update." }, { status: 400 });
    }
    if (
      (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 500)) ||
      (body.workstream !== undefined && body.workstream !== null && (typeof body.workstream !== "string" || body.workstream.length > 200)) ||
      (body.originalTiming !== undefined && body.originalTiming !== null && (typeof body.originalTiming !== "string" || body.originalTiming.length > 500)) ||
      (body.targetDate !== undefined && body.targetDate !== null && body.targetDate !== "" && !isWorkTrackerDate(body.targetDate)) ||
      (body.targetTime !== undefined && body.targetTime !== null && body.targetTime !== "" && !isWorkTrackerTime(body.targetTime)) ||
      (body.priority !== undefined && !workTrackerPriorities.includes(body.priority as (typeof workTrackerPriorities)[number])) ||
      (body.status !== undefined && !workTrackerStatuses.includes(body.status as (typeof workTrackerStatuses)[number])) ||
      (body.progressPercent !== undefined && (!Number.isInteger(body.progressPercent) || Number(body.progressPercent) < 0 || Number(body.progressPercent) > 100)) ||
      (body.dateAssigned !== undefined && body.dateAssigned !== null && body.dateAssigned !== "" && !isWorkTrackerDate(body.dateAssigned)) ||
      (body.actualCompletion !== undefined && body.actualCompletion !== null && body.actualCompletion !== "" && !isWorkTrackerDate(body.actualCompletion)) ||
      (body.dependenciesNotes !== undefined && body.dependenciesNotes !== null && (typeof body.dependenciesNotes !== "string" || body.dependenciesNotes.length > 4000)) ||
      (body.nextAction !== undefined && body.nextAction !== null && (typeof body.nextAction !== "string" || body.nextAction.length > 2000)) ||
      (body.documentLink !== undefined && body.documentLink !== null && (typeof body.documentLink !== "string" || body.documentLink.length > 2000)) ||
      (body.reviewRequired !== undefined && typeof body.reviewRequired !== "boolean")
    ) {
      return NextResponse.json({ error: "Check the action details, dates, status, progress and links." }, { status: 400 });
    }
    if (!(await validateLinks(context, body.linkedTaskId, body.documentFolderId))) {
      return NextResponse.json({ error: "Linked tasks and document folders must belong to this Workspace." }, { status: 400 });
    }
    const linkedDocuments = await resolveLinkedDocuments(context, body.linkedDocumentIds);
    if (linkedDocuments === false) return NextResponse.json({ error: "Select only available documents from this Workspace." }, { status: 400 });
    if ("error" in linkedDocuments) return workTrackerFailure(linkedDocuments.error);
    const updates: Record<string, unknown> = {
      updated_by: context.access.userId,
      updated_at: new Date().toISOString(),
    };
    if (typeof body.title === "string") updates.title = body.title.trim();
    if (body.workstream !== undefined) updates.workstream = typeof body.workstream === "string" ? body.workstream.trim() || null : null;
    if (body.originalTiming !== undefined) updates.original_timing = typeof body.originalTiming === "string" ? body.originalTiming.trim() || null : null;
    if (body.targetDate !== undefined) updates.target_date = body.targetDate || null;
    if (body.targetTime !== undefined) updates.target_time = body.targetTime || null;
    if (body.priority !== undefined) updates.priority = body.priority;
    if (body.status !== undefined) updates.status = body.status;
    if (body.progressPercent !== undefined) updates.progress_percent = body.progressPercent;
    if (body.dateAssigned !== undefined) updates.date_assigned = body.dateAssigned || null;
    if (body.actualCompletion !== undefined) updates.actual_completion = body.actualCompletion || null;
    if (body.linkedTaskId !== undefined) updates.linked_task_id = body.linkedTaskId || null;
    if (body.documentFolderId !== undefined) updates.document_folder_id = body.documentFolderId || null;
    if (body.documentLink !== undefined) updates.document_link = typeof body.documentLink === "string" ? body.documentLink.trim() || null : null;
    if (body.dependenciesNotes !== undefined) updates.dependencies_notes = typeof body.dependenciesNotes === "string" ? body.dependenciesNotes.trim() || null : null;
    if (body.nextAction !== undefined) updates.next_action = typeof body.nextAction === "string" ? body.nextAction.trim() || null : null;
    if (body.reviewRequired !== undefined) updates.review_required = body.reviewRequired;
    if (body.status === "Completed") {
      updates.progress_percent = 100;
      updates.actual_completion = body.actualCompletion || new Date().toISOString().slice(0, 10);
    } else if (body.status !== undefined && action.status === "Completed") {
      updates.actual_completion = null;
      if (body.progressPercent === undefined) updates.progress_percent = 0;
    }
    const { data: updated, error: updateError } = await context.admin
      .from("organisation_work_tracker_actions")
      .update(updates)
      .eq("organisation_id", workspaceId)
      .eq("id", action.id)
      .select("*")
      .maybeSingle();
    if (updateError) return workTrackerFailure(updateError);
    if (!updated) return NextResponse.json({ error: "Action was not found in this Workspace." }, { status: 404 });
    const documentChanges = await replaceActionDocuments(context, action.id, context.access.userId, linkedDocuments);
    if (!documentChanges) {
      return NextResponse.json({ error: "Action details were updated, but linked documents could not be saved. Refresh before retrying." }, { status: 500 });
    }
    if (body.status !== undefined) {
      const completed = body.status === "Completed";
      const today = new Date().toISOString().slice(0, 10);
      const assignmentStatus = assignmentStatuses.includes(body.status as (typeof assignmentStatuses)[number])
        ? body.status
        : completed ? "Completed" : body.status === "On Hold" ? "On Hold" : "In Progress";
      let assignmentUpdate = context.admin
          .from("organisation_work_tracker_assignments")
          .update({
          assignment_status: assignmentStatus,
          completed_date: completed ? today : null,
          updated_at: new Date().toISOString(),
        })
        .eq("organisation_id", workspaceId)
        .eq("action_id", action.id);
      if (!isManager) {
        assignmentUpdate = assignmentUpdate.eq("assigned_user_id", context.access.userId);
      }
      const { error: assignmentError } = await assignmentUpdate;
      if (assignmentError) return workTrackerFailure(assignmentError);
    }
    const { error: activityError } = await context.admin
      .from("organisation_work_tracker_activity")
      .insert({
        organisation_id: workspaceId,
        action_id: action.id,
        actor_id: context.access.userId,
        event_type: "action_updated",
        summary: "Updated a Work Tracker action",
        details: {
          updatedFields: [
            ...Object.keys(updates).filter((key) => !["updated_by", "updated_at"].includes(key)),
            ...(linkedDocuments.documentIds === null ? [] : ["linkedDocumentIds"]),
          ],
          ...(linkedDocuments.documentIds === null ? {} : { linkedDocuments: documentChanges }),
        },
      });
    if (activityError) return NextResponse.json({ error: "Action updated, but its activity event could not be recorded." }, { status: 500 });
    return NextResponse.json({ workspaceId, action: updated });
  }

  if (!workTrackerStatuses.includes(body.status as (typeof workTrackerStatuses)[number])) {
    return NextResponse.json({ error: "Select a valid action status." }, { status: 400 });
  }
  if (context.membership.role !== "client_administrator") {
    const { data: assignment, error: assignmentError } = await context.admin
      .from("organisation_work_tracker_assignments")
      .select("id")
      .eq("organisation_id", workspaceId)
      .eq("action_id", action.id)
      .eq("assigned_user_id", context.access.userId)
      .maybeSingle();
    if (assignmentError) return workTrackerFailure(assignmentError);
    if (!assignment) {
      return NextResponse.json({ error: "Only assigned Workspace members can update this action." }, { status: 403 });
    }
  }

  const status = body.status as (typeof workTrackerStatuses)[number];
  const completed = status === "Completed";
  const today = new Date().toISOString().slice(0, 10);
  const updates = {
    status,
    progress_percent: completed ? 100 : action.status === "Completed" ? 0 : action.progress_percent,
    actual_completion: completed
      ? today
      : action.status === "Completed" ? null : action.actual_completion,
    updated_by: context.access.userId,
    updated_at: new Date().toISOString(),
  };
  const { data: updated, error: updateError } = await context.admin
    .from("organisation_work_tracker_actions")
    .update(updates)
    .eq("organisation_id", workspaceId)
    .eq("id", action.id)
    .select("id, status, progress_percent, actual_completion")
    .single();
  if (updateError || !updated) return workTrackerFailure(updateError ?? undefined);
  const assignmentStatus = assignmentStatuses.includes(status as (typeof assignmentStatuses)[number])
    ? status
    : completed ? "Completed" : status === "On Hold" ? "On Hold" : "In Progress";
  const ownAssignmentFilter = context.membership.role === "client_administrator"
    ? context.admin.from("organisation_work_tracker_assignments").update({
      assignment_status: assignmentStatus,
      completed_date: completed ? today : null,
      updated_at: new Date().toISOString(),
    }).eq("organisation_id", workspaceId).eq("action_id", action.id)
    : context.admin.from("organisation_work_tracker_assignments").update({
      assignment_status: assignmentStatus,
      completed_date: completed ? today : null,
      updated_at: new Date().toISOString(),
    }).eq("organisation_id", workspaceId).eq("action_id", action.id)
      .eq("assigned_user_id", context.access.userId);
  const { error: assignmentUpdateError } = await ownAssignmentFilter;
  if (assignmentUpdateError) return workTrackerFailure(assignmentUpdateError);
  const { error: activityError } = await context.admin
    .from("organisation_work_tracker_activity")
    .insert({
      organisation_id: workspaceId,
      action_id: action.id,
      actor_id: context.access.userId,
      event_type: "status_changed",
      summary: `Marked action ${status.toLowerCase()}`,
      details: { previousStatus: action.status, status },
    });
  if (activityError) return workTrackerFailure(activityError);
  return NextResponse.json({ workspaceId, action: updated });
}
