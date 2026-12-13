import { NextResponse } from "next/server";
import { isRecord, readJson, requireSameOrigin } from "@/lib/admin/authorization";
import { isCalendarDate, isUuid } from "@/lib/clientWorkApi";
import {
  authorizeTaskWorkspace,
  areActiveTaskWorkspaceMembers,
  recordTaskActivity,
  taskDocumentFoldersEnabled,
} from "@/lib/taskWorkspaceServer";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ taskId: string }> };

function failure(message = "The task workspace could not be updated.") {
  return NextResponse.json({ error: message }, { status: 500 });
}

function publicAttachment(row: Record<string, unknown>) {
  return {
    id: row.id,
    file_name: row.file_name,
    content_type: row.content_type,
    file_size: row.file_size,
    sha256: row.sha256,
    document_id: row.document_id,
    document_version_id: row.document_version_id,
    created_at: row.created_at,
    uploaded_by: row.uploaded_by,
  };
}

export async function GET(request: Request, { params }: RouteContext) {
  const { taskId } = await params;
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const workspaceId = context.membership.organisationId;

  const [checklists, comments, activities, attachments, subtasks] = await Promise.all([
    context.admin.from("organisation_task_workspace_checklist_items")
      .select("*").eq("organisation_id", workspaceId).eq("task_id", taskId)
      .order("sort_order").order("created_at"),
    context.admin.from("organisation_task_workspace_comments")
      .select("*").eq("organisation_id", workspaceId).eq("task_id", taskId)
      .order("created_at"),
    context.admin.from("organisation_task_workspace_activity")
      .select("*").eq("organisation_id", workspaceId).eq("task_id", taskId)
      .order("created_at", { ascending: false }).limit(200),
    context.admin.from("organisation_task_workspace_attachments")
      .select("*").eq("organisation_id", workspaceId).eq("task_id", taskId)
      .is("deleted_at", null).order("created_at", { ascending: false }),
    context.admin.from("organisation_tasks").select("*")
      .eq("organisation_id", workspaceId).filter("parent_task_id", "eq", taskId)
      .order("created_at"),
  ]);
  if (checklists.error || comments.error || activities.error || attachments.error || subtasks.error) {
    return failure("Task workspace data is unavailable. Verify its Development migration.");
  }

  const visibleSubtasks = (subtasks.data ?? []).filter((item) =>
    context.canEdit || item.assigned_to === context.access.userId || item.created_by === context.access.userId,
  );
  const activityRows = activities.data ?? [];
  const commentRows = comments.data ?? [];
  const attachmentRows = attachments.data ?? [];
  const linkedDocumentIds = attachmentRows
    .map((row) => row.document_id)
    .filter((id): id is string => typeof id === "string");
  const documentsResult = linkedDocumentIds.length
    ? await context.admin.from("workspace_documents")
      .select("id, display_name, category, archived_at")
      .eq("organisation_id", workspaceId).in("id", linkedDocumentIds)
    : { data: [], error: null };
  if (documentsResult.error) return failure();
  const documentMap = new Map((documentsResult.data ?? []).map((document) => [document.id, document]));

  const documentFolderId = typeof context.task.document_folder_id === "string"
    ? context.task.document_folder_id
    : null;
  let documentFolder: Record<string, unknown> | null = null;
  let folderDocuments: Array<Record<string, unknown>> = [];
  if (documentFolderId && taskDocumentFoldersEnabled) {
    const folderResult = await context.admin.from("workspace_document_folders")
      .select("id, name, parent_id, archived_at")
      .eq("organisation_id", workspaceId).eq("id", documentFolderId).maybeSingle();
    if (folderResult.error) return failure("Task document folder data is unavailable.");
    documentFolder = folderResult.data;
    const folderDocumentRows: Array<Record<string, unknown>> = [];
    for (let offset = 0; ; offset += 1000) {
      const { data: page, error: folderDocumentsError } = await context.admin.from("workspace_documents")
        .select("id, display_name, category, archived_at")
        .eq("organisation_id", workspaceId).eq("folder_id", documentFolderId)
        .is("archived_at", null).order("display_name").range(offset, offset + 999);
      if (folderDocumentsError) return failure("Task document folder data is unavailable.");
      folderDocumentRows.push(...(page ?? []));
      if (!page || page.length < 1000) break;
    }
    const folderDocumentIds = folderDocumentRows.map((document) => document.id);
    if (folderDocumentIds.length) {
      const folderVersions: Array<Record<string, unknown>> = [];
      for (let start = 0; start < folderDocumentIds.length; start += 200) {
        const { data: page, error: folderVersionsError } = await context.admin
          .from("workspace_document_versions")
          .select("id, document_id, version_number, original_filename, content_type, size_bytes")
          .eq("organisation_id", workspaceId).in("document_id", folderDocumentIds.slice(start, start + 200))
          .eq("status", "ready").order("version_number", { ascending: false });
        if (folderVersionsError) return failure("Task folder document versions are unavailable.");
        folderVersions.push(...(page ?? []));
      }
      const latestVersions = new Map<string, Record<string, unknown>>();
      for (const version of folderVersions) {
        if (typeof version.document_id === "string" && !latestVersions.has(version.document_id)) {
          latestVersions.set(version.document_id, version);
        }
      }
      folderDocuments = folderDocumentRows.flatMap((document) => {
        if (typeof document.id !== "string") return [];
        const version = latestVersions.get(document.id);
        return [{
          ...document,
          document_id: document.id,
          version_id: version?.id ?? null,
          original_filename: version?.original_filename ?? null,
          content_type: version?.content_type ?? null,
          size_bytes: version?.size_bytes ?? null,
        }];
      });
    }
  }

  const actorIds = [...new Set([
    ...activityRows.map((row) => row.actor_id),
    ...commentRows.map((row) => row.author_id),
    ...attachmentRows.map((row) => row.uploaded_by),
  ].filter((id): id is string => typeof id === "string"))];
  const profilesResult = actorIds.length
    ? await context.admin.from("profiles").select("id, display_name").in("id", actorIds)
    : { data: [], error: null };
  if (profilesResult.error) return failure();
  const profileMap = new Map((profilesResult.data ?? []).map((profile) => [profile.id, profile.display_name ?? "Workspace user"]));

  const task = context.task;
  return NextResponse.json({
    task: {
      id: task.id,
      organisation_id: task.organisation_id,
      created_by: task.created_by,
      assigned_to: task.assigned_to,
      title: task.title,
      description: task.description,
      due_date: task.due_date,
      priority: task.priority,
      status: task.status,
      response_note: task.response_note,
      created_at: task.created_at,
      updated_at: task.updated_at,
      progress_percent: task.progress_percent ?? 0,
      requires_completion_evidence: task.requires_completion_evidence ?? false,
      voice_note_available: typeof task.voice_note_path === "string",
      document_folder_id: documentFolderId,
    },
    checklists: checklists.data ?? [],
    comments: commentRows.map((row) => ({
      ...row,
      author_name: profileMap.get(row.author_id) ?? "Workspace user",
    })),
    activity: activityRows.map((row) => ({
      ...row,
      actor_name: profileMap.get(row.actor_id) ?? "Workspace user",
    })),
    attachments: attachmentRows.map((row) => ({
      ...publicAttachment(row),
      uploaded_by_name: profileMap.get(row.uploaded_by) ?? "Workspace user",
      linked_document: typeof row.document_id === "string"
        ? documentMap.get(row.document_id) ?? null
        : null,
    })),
    documentFolder,
    folderDocuments,
    subtasks: visibleSubtasks.map((item) => ({
      id: item.id,
      organisation_id: item.organisation_id,
      parent_task_id: item.parent_task_id,
      created_by: item.created_by,
      assigned_to: item.assigned_to,
      title: item.title,
      description: item.description,
      due_date: item.due_date,
      priority: item.priority,
      status: item.status,
      progress_percent: item.progress_percent ?? 0,
      created_at: item.created_at,
      updated_at: item.updated_at,
      voice_note_available: typeof item.voice_note_path === "string",
    })),
    canEdit: context.canEdit,
    workspaceId,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId } = await params;
  const body = await readJson(request);
  if (!isRecord(body) || (body.action !== "progress" && body.action !== "document_folder")) {
    return NextResponse.json({ error: "Choose a valid task workspace update." }, { status: 400 });
  }
  if (body.action === "progress" &&
      (typeof body.progress !== "number" || !Number.isInteger(body.progress) || body.progress < 0 || body.progress > 100)) {
    return NextResponse.json({ error: "Enter progress from 0 to 100." }, { status: 400 });
  }
  if (body.action === "document_folder" &&
      !(body.folderId === null || (typeof body.folderId === "string" && isUuid(body.folderId)))) {
    return NextResponse.json({ error: "Choose an available Workspace document folder." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const workspaceId = context.membership.organisationId;
  if (body.action === "document_folder") {
    if (!taskDocumentFoldersEnabled) {
      return NextResponse.json({ error: "Task document folders are disabled until the additive Development migration is verified." }, { status: 503 });
    }
    if (!context.canEdit) return NextResponse.json({ error: "Only the authorised task manager can change its document folder." }, { status: 403 });
    const folderId = body.folderId as string | null;
    if (folderId) {
      const { data: folder, error: folderError } = await context.admin.from("workspace_document_folders")
        .select("id").eq("organisation_id", workspaceId).eq("id", folderId).is("archived_at", null).maybeSingle();
      if (folderError) return failure("The document folder could not be verified.");
      if (!folder) return NextResponse.json({ error: "Choose an active folder in this Workspace." }, { status: 404 });
    }
    const { error } = await context.admin.from("organisation_tasks")
      .update({ document_folder_id: folderId })
      .eq("organisation_id", workspaceId)
      .eq("id", taskId);
    if (error) return failure("The task document folder was not saved.");
    const activityError = await recordTaskActivity(context, "document_folder_changed", folderId
      ? "The task document folder was changed."
      : "The task document folder was cleared.", { folderId });
    if (activityError) return failure("The folder was saved, but its activity event could not be recorded.");
    return NextResponse.json({ document_folder_id: folderId });
  }

  const { error } = await context.admin.from("organisation_tasks")
    .update({ progress_percent: body.progress })
    .eq("organisation_id", context.membership.organisationId)
    .eq("id", taskId);
  if (error) return failure("Progress was not saved.");
  const activityError = await recordTaskActivity(context, "progress_changed", `Progress updated to ${body.progress}%.`);
  if (activityError) return failure("Progress was saved, but its activity event could not be recorded.");
  return NextResponse.json({ progress: body.progress });
}

export async function POST(request: Request, { params }: RouteContext) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { taskId } = await params;
  const body = await readJson(request);
  if (!isRecord(body) || typeof body.operation !== "string") {
    return NextResponse.json({ error: "Choose a valid task workspace action." }, { status: 400 });
  }
  const result = await authorizeTaskWorkspace(request, taskId);
  if ("response" in result) return result.response;
  const { context } = result;
  const workspaceId = context.membership.organisationId;

  if (body.operation === "folder_document_uploaded") {
    if (!taskDocumentFoldersEnabled) {
      return NextResponse.json({ error: "Task document folders are disabled until the additive Development migration is verified." }, { status: 503 });
    }
    if (!isUuid(body.versionId)) {
      return NextResponse.json({ error: "Choose an uploaded task-folder document version." }, { status: 400 });
    }
    const folderId = typeof context.task.document_folder_id === "string" ? context.task.document_folder_id : null;
    if (!folderId) return NextResponse.json({ error: "This task does not have a document folder." }, { status: 409 });
    const { data: version, error: versionError } = await context.admin.from("workspace_document_versions")
      .select("id, document_id").eq("organisation_id", workspaceId).eq("id", body.versionId)
      .eq("status", "ready").maybeSingle();
    if (versionError) return failure("The uploaded document version could not be verified.");
    if (!version) return NextResponse.json({ error: "The uploaded document version is unavailable." }, { status: 404 });
    const { data: document, error: documentError } = await context.admin.from("workspace_documents")
      .select("id, folder_id, archived_at").eq("organisation_id", workspaceId)
      .eq("id", version.document_id).maybeSingle();
    if (documentError) return failure("The uploaded document could not be verified.");
    if (!document || document.archived_at || document.folder_id !== folderId) {
      return NextResponse.json({ recorded: false }, { headers: { "Cache-Control": "no-store" } });
    }
    const activityError = await recordTaskActivity(context, "document_uploaded", "A document was uploaded to the task folder.", {
      documentId: document.id, versionId: version.id, folderId,
    });
    if (activityError) return failure("The document uploaded, but task activity could not be recorded.");
    return NextResponse.json({ recorded: true }, { status: 201 });
  }

  if (body.operation === "comment") {
    if (typeof body.comment !== "string" || !body.comment.trim() || body.comment.trim().length > 5000) {
      return NextResponse.json({ error: "Comments must contain 1 to 5,000 characters." }, { status: 400 });
    }
    const { data, error } = await context.admin.from("organisation_task_workspace_comments")
      .insert({
        organisation_id: workspaceId,
        task_id: taskId,
        author_id: context.access.userId,
        comment: body.comment.trim(),
      }).select("*").single();
    if (error || !data) return failure("The comment could not be saved.");
    const activityError = await recordTaskActivity(context, "comment_added", "A task comment was added.", { commentId: data.id });
    if (activityError) return failure("The comment was saved, but its activity event could not be recorded.");
    return NextResponse.json({ comment: data }, { status: 201 });
  }

  if (body.operation === "checklist_add") {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 500) {
      return NextResponse.json({ error: "Checklist items must contain 1 to 500 characters." }, { status: 400 });
    }
    const checklistEnhancementsEnabled = process.env.PHASE5_TASK_CHECKLIST_ENHANCEMENTS_ENABLED === "true";
    if (checklistEnhancementsEnabled) {
      if (typeof body.targetCompletionDate !== "string" || !isCalendarDate(body.targetCompletionDate)) {
        return NextResponse.json({ error: "A checklist target completion date is required." }, { status: 400 });
      }
      if (typeof body.checklistName !== "string" || !body.checklistName.trim() || body.checklistName.trim().length > 200 ||
          (body.stepInstructions !== undefined && (typeof body.stepInstructions !== "string" || body.stepInstructions.length > 2000))) {
        return NextResponse.json({ error: "Enter a checklist name and valid step instructions." }, { status: 400 });
      }
      if (body.responsiblePersonIds !== undefined &&
          (!Array.isArray(body.responsiblePersonIds) ||
           body.responsiblePersonIds.some((id) => typeof id !== "string" || !isUuid(id)))) {
        return NextResponse.json({ error: "Choose valid responsible Workspace users." }, { status: 400 });
      }
      const responsiblePersonIds = Array.isArray(body.responsiblePersonIds)
        ? body.responsiblePersonIds.filter(isUuid)
        : [];
      const responsibleUsers = await areActiveTaskWorkspaceMembers(context, responsiblePersonIds);
      if (responsibleUsers.unavailable) return failure("Workspace assignees could not be verified.");
      if (!responsibleUsers.valid) {
        return NextResponse.json({ error: "Choose active members of this Workspace." }, { status: 400 });
      }
    }
    const parentItemId = body.parentItemId === null || body.parentItemId === undefined
      ? null
      : typeof body.parentItemId === "string" ? body.parentItemId : false;
    if (parentItemId === false) return NextResponse.json({ error: "Choose a valid checklist item." }, { status: 400 });
    if (parentItemId) {
      const { data: parent, error: parentError } = await context.admin
        .from("organisation_task_workspace_checklist_items").select("id")
        .eq("organisation_id", workspaceId).eq("task_id", taskId).eq("id", parentItemId).maybeSingle();
      if (parentError) return failure();
      if (!parent) return NextResponse.json({ error: "Checklist item not found." }, { status: 404 });
    }
    const { data, error } = await context.admin.from("organisation_task_workspace_checklist_items")
      .insert({
        organisation_id: workspaceId,
        task_id: taskId,
        parent_item_id: parentItemId,
        title: body.title.trim(),
        created_by: context.access.userId,
        updated_by: context.access.userId,
        ...(checklistEnhancementsEnabled ? {
          checklist_name: body.checklistName,
          step_instructions: typeof body.stepInstructions === "string" ? body.stepInstructions.trim() : null,
          individual_target_date: body.targetCompletionDate,
          target_completion_date: body.targetCompletionDate,
          responsible_person_ids: Array.isArray(body.responsiblePersonIds) ? body.responsiblePersonIds : [],
        } : {}),
      }).select("*").single();
    if (error || !data) return failure("The checklist item could not be saved.");
    const activityError = await recordTaskActivity(context, "checklist_changed", "A checklist item was added.", { itemId: data.id });
    if (activityError) return failure("The checklist item was saved, but its activity event could not be recorded.");
    return NextResponse.json({ item: data }, { status: 201 });
  }

  if (body.operation === "create_subtask") {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 200 ||
        (body.description !== undefined && (typeof body.description !== "string" || body.description.length > 2000)) ||
        (body.dueDate !== undefined && !isCalendarDate(body.dueDate)) ||
        (body.priority !== undefined && !["low", "medium", "high", "none"].includes(String(body.priority)))) {
      return NextResponse.json({ error: "Enter a valid subtask title and description." }, { status: 400 });
    }
    const assignedTo = context.canEdit
      ? typeof body.assignedTo === "string" ? body.assignedTo : ""
      : context.access.userId;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(assignedTo)) {
      return NextResponse.json({ error: "Choose an active Workspace assignee." }, { status: 400 });
    }
    const { data: member, error: memberError } = await context.admin
      .from("organisation_memberships").select("user_id")
      .eq("organisation_id", workspaceId).eq("user_id", assignedTo)
      .eq("role", "client_user").eq("active", true).maybeSingle();
    if (memberError) return failure();
    if (!member) return NextResponse.json({ error: "Choose an active Workspace Member." }, { status: 400 });
    const { data: activeProfile, error: profileError } = await context.admin.from("profiles")
      .select("id").eq("id", assignedTo).eq("active", true).maybeSingle();
    if (profileError) return failure();
    if (!activeProfile) return NextResponse.json({ error: "Choose an active Workspace Member." }, { status: 400 });
    const { data, error } = await context.admin.from("organisation_tasks").insert({
      organisation_id: workspaceId,
      parent_task_id: taskId,
      created_by: context.access.userId,
      assigned_to: assignedTo,
      title: body.title.trim(),
      description: typeof body.description === "string" ? body.description.trim() : "",
      due_date: typeof body.dueDate === "string"
        ? body.dueDate
        : typeof context.task.due_date === "string"
          ? context.task.due_date
          : new Date().toISOString().slice(0, 10),
      priority: typeof body.priority === "string" && ["low", "medium", "high", "none"].includes(body.priority)
        ? body.priority
        : context.task.priority,
      status: context.canEdit ? "pending_acceptance" : "not_started",
      progress_percent: 0,
    }).select("*").single();
    if (error || !data) return failure("The subtask could not be created.");
    const { error: childActivityError } = await context.admin.from("organisation_task_workspace_activity")
      .insert({
        organisation_id: workspaceId,
        task_id: data.id,
        actor_id: context.access.userId,
        event_type: "created",
        summary: "Subtask created.",
      });
    const parentActivityError = await recordTaskActivity(context, "created", `Subtask created: ${body.title.trim()}.`, { subtaskId: data.id });
    if (childActivityError || parentActivityError) return failure("The subtask was created, but its activity event could not be recorded.");
    return NextResponse.json({ subtask: data }, { status: 201 });
  }

  return NextResponse.json({ error: "Unsupported task workspace action." }, { status: 400 });
}
