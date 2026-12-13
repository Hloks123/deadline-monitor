import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  adminServiceUnavailable,
  invalidRequest,
  isRecord,
  readJson,
  requireSameOrigin,
  safeBackendFailure,
} from "@/lib/admin/authorization";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { getClientWorkspaceMemberships } from "@/lib/clientWorkspaceAuthorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  MAX_TASK_VOICE_NOTE_BYTES,
  validateTaskVoiceFile,
} from "@/lib/taskAttachmentValidation";

export const dynamic = "force-dynamic";

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const baseTaskSelect: string =
  "id, organisation_id, created_by, assigned_to, title, description, due_date, priority, status, response_note, responded_at, created_at, updated_at";
const taskCapabilitiesSelect: string =
  `${baseTaskSelect}, requires_completion_evidence, voice_note_path, voice_note_name, voice_note_content_type, voice_note_size`;
const taskAttachmentBucket = "workspace-task-attachments";
const maxVoiceRequestBytes = MAX_TASK_VOICE_NOTE_BYTES + 1024 * 1024;
const taskCapabilitiesEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";
const taskLifecycleEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_LIFECYCLE_ENABLED === "true";
const taskWorkspaceEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED === "true";
const taskSelect: string = taskCapabilitiesEnabled
  ? taskCapabilitiesSelect
  : baseTaskSelect;

function isCalendarDate(value: string) {
  if (!datePattern.test(value)) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function readWorkspaceId(
  request: Request,
  body?: Record<string, unknown>,
) {
  const searchParams =
    new URL(request.url).searchParams;

  const candidates: unknown[] = [
    searchParams.get("workspace"),
    searchParams.get("organisationId"),
    searchParams.get("organisation_id"),
    searchParams.get("organizationId"),
    searchParams.get("organization_id"),
    body?.workspace,
    body?.organisationId,
    body?.organisation_id,
    body?.organizationId,
    body?.organization_id,
  ];

  const selectedIds = [
    ...new Set(
      candidates
        .filter(
          (value): value is string =>
            typeof value === "string",
        )
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];

  if (selectedIds.length > 1) {
    return {
      error: invalidRequest(
        "Choose only one Workspace.",
      ),
    };
  }

  return {
    workspaceId: selectedIds[0] ?? "",
  };
}

async function getClientMembership(
  request: Request,
  body?: Record<string, unknown>,
  allowAdministratorRead = false,
) {
  const supabase = await createClient();
  const access =
    await getWorkspaceAccess(supabase);

  if (access.status !== "authorized") {
    return {
      response: NextResponse.json(
        {
          error:
            "Sign in with an active client account to continue.",
        },
        {
          status:
            access.status === "unauthenticated"
              ? 401
              : 403,
        },
      ),
    };
  }

  const memberships = getClientWorkspaceMemberships(access, {
    allowAdministrator: allowAdministratorRead,
  });
  if (memberships.length === 0) {
    return {
      response: NextResponse.json(
        {
          error:
            "You are not authorised to access client tasks.",
        },
        { status: 403 },
      ),
    };
  }

  const selection =
    readWorkspaceId(request, body);

  if ("error" in selection) {
    return {
      response: selection.error,
    };
  }

  let membership:
    | (typeof memberships)[number]
    | undefined;

  if (selection.workspaceId) {
    membership = memberships.find(
      ({ organisationId }) =>
        organisationId ===
        selection.workspaceId,
    );

    if (!membership) {
      return {
        response: NextResponse.json(
          {
            error:
              "You are not authorised to access this Workspace's tasks.",
          },
          { status: 403 },
        ),
      };
    }
  } else if (memberships.length === 1) {
    membership = memberships[0];
  } else if (memberships.length > 1) {
    return {
      response: NextResponse.json(
        {
          error:
            "Select a Workspace before accessing tasks.",
        },
        { status: 400 },
      ),
    };
  }

  if (!membership) {
    return {
      response: NextResponse.json(
        {
          error:
            "Your Workspace assignment is unavailable.",
        },
        { status: 403 },
      ),
    };
  }

  return {
    access,
    membership,
    supabase,
  };
}

export async function GET(request: Request) {
  const context =
    await getClientMembership(request, undefined, true);

  if ("response" in context) {
    return context.response;
  }

  const { data, error } = await context.supabase
    .from("organisation_tasks")
    .select(taskSelect)
    .eq(
      "organisation_id",
      context.membership.organisationId,
    )
    .or(
      `created_by.eq.${context.access.userId},assigned_to.eq.${context.access.userId}`,
    )
    .order("created_at", {
      ascending: false,
    });

  if (error) {
    return safeBackendFailure();
  }

  return NextResponse.json(
    {
      tasks: (data ?? []).map(toClientTask),
      userId: context.access.userId,
      workspaceId:
        context.membership.organisationId,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

export async function POST(request: Request) {
  const originError =
    requireSameOrigin(request);

  if (originError) {
    return originError;
  }

  let body: unknown;
  let voiceFile: File | null = null;
  const isMultipart = request.headers
    .get("content-type")
    ?.toLowerCase()
    .startsWith("multipart/form-data") ?? false;

  if (isMultipart) {
    if (!taskCapabilitiesEnabled) {
      return NextResponse.json(
        { error: "Task voice-note features are not enabled for this environment." },
        { status: 503 },
      );
    }
    const preliminaryContext = await getClientMembership(request);
    if ("response" in preliminaryContext) return preliminaryContext.response;
    if (preliminaryContext.membership.role !== "client_administrator") {
      return NextResponse.json(
        { error: "Only Workspace Managers can assign tasks." },
        { status: 403 },
      );
    }
    const contentLength = request.headers.get("content-length");
    if (
      contentLength !== null &&
      (!/^\d+$/.test(contentLength) ||
        Number(contentLength) > maxVoiceRequestBytes)
    ) {
      return NextResponse.json(
        { error: "Voice recording is unavailable or exceeds the size limit." },
        { status: 413 },
      );
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return invalidRequest("Invalid task assignment request.");
    }

    const assigneeFields = form.getAll("assignedTo");
    const assigneesField = assigneeFields[0];
    let assignedTo: unknown;
    try {
      assignedTo = assigneeFields.length === 1 &&
        typeof assigneesField === "string"
        ? JSON.parse(assigneesField)
        : null;
    } catch {
      return invalidRequest("Choose valid task assignees.");
    }
    const evidenceField = form.get("requiresCompletionEvidence");
    const voiceFields = form.getAll("voiceNote");
    const voiceField = voiceFields[0];
    if (
      typeof evidenceField !== "string" ||
      !["true", "false"].includes(evidenceField) ||
      voiceFields.length > 1 ||
      (voiceField !== null && !(voiceField instanceof File))
    ) {
      return invalidRequest("Enter valid task assignment details.");
    }
    voiceFile = voiceField instanceof File ? voiceField : null;
    body = {
      assignedTo,
      title: form.get("title"),
      description: form.get("description"),
      dueDate: form.get("dueDate"),
      priority: form.get("priority"),
      requiresCompletionEvidence: evidenceField === "true",
      workspace: form.get("workspace"),
    };
  } else {
    body = await readJson(request);
  }

  if (!isRecord(body)) {
    return invalidRequest(
      "Enter a valid task title, assignee, due date, and priority.",
    );
  }

  const rawAssignees: unknown[] =
    Array.isArray(body.assignedTo)
      ? body.assignedTo
      : [body.assignedTo];

  const validatedAssignees =
    rawAssignees.filter(
      (id): id is string =>
        typeof id === "string" &&
        uuidPattern.test(id),
    );

  const title = body.title;
  const dueDate = body.dueDate;

  if (
    rawAssignees.length === 0 ||
    validatedAssignees.length !==
      rawAssignees.length ||
    typeof title !== "string" ||
    title.trim().length < 1 ||
    title.trim().length > 200 ||
    (body.description !== undefined &&
      (typeof body.description !==
        "string" ||
        body.description.length > 2000)) ||
    typeof dueDate !== "string" ||
    !isCalendarDate(dueDate) ||
    (body.priority !== undefined &&
      body.priority !== "low" &&
      body.priority !== "medium" &&
      body.priority !== "high" &&
      (body.priority !== "none" || !taskLifecycleEnabled)) ||
    (body.requiresCompletionEvidence !== undefined &&
      typeof body.requiresCompletionEvidence !== "boolean")
  ) {
    return invalidRequest(
      "Enter a valid task title, assignee, due date, and priority.",
    );
  }

  if (
    !taskCapabilitiesEnabled &&
    (voiceFile !== null || body.requiresCompletionEvidence === true)
  ) {
    return NextResponse.json(
      { error: "Task evidence and voice-note features are not enabled for this environment." },
      { status: 503 },
    );
  }

  const context =
    await getClientMembership(request, body);

  if ("response" in context) {
    return context.response;
  }

  if (context.membership.role !== "client_administrator") {
    return NextResponse.json({ error: "Only Workspace Managers can assign tasks." }, { status: 403 });
  }

  const admin = createAdminClient();

  if (!admin) {
    return adminServiceUnavailable();
  }

  const assignedTo = [
    ...new Set(validatedAssignees),
  ];
  let voiceNote:
    | { bytes: Uint8Array; contentType: string; fileName: string }
    | undefined;
  if (voiceFile) {
    if (voiceFile.size === 0 || voiceFile.size > MAX_TASK_VOICE_NOTE_BYTES) {
      return invalidRequest("Voice recording must be 15 MB or smaller.");
    }
    const bytes = new Uint8Array(await voiceFile.arrayBuffer());
    const validated = validateTaskVoiceFile(
      voiceFile.name,
      voiceFile.type,
      bytes,
    );
    if (!validated) {
      return invalidRequest("Use a supported audio recording format.");
    }
    voiceNote = { bytes, ...validated };
  }

  const {
    data: memberships,
    error: membershipError,
  } = await admin
    .from("organisation_memberships")
    .select("user_id")
    .eq(
      "organisation_id",
      context.membership.organisationId,
    )
    .eq("role", "client_user")
    .eq("active", true)
    .in("user_id", assignedTo);

  if (membershipError) {
    return safeBackendFailure();
  }

  const activeMembershipIds = new Set(
    (memberships ?? []).map(
      ({ user_id }) => user_id,
    ),
  );

  const {
    data: profiles,
    error: profileError,
  } = await admin
    .from("profiles")
    .select("id")
    .eq("active", true)
    .in("id", assignedTo);

  if (profileError) {
    return safeBackendFailure();
  }

  const activeProfileIds = new Set(
    (profiles ?? []).map(({ id }) => id),
  );

  if (
    assignedTo.some(
      (id) =>
        !activeMembershipIds.has(id) ||
        !activeProfileIds.has(id),
    )
  ) {
    return NextResponse.json(
      {
        error:
          "Choose only active users in the selected Workspace.",
      },
      { status: 400 },
    );
  }

  let voiceNotePath: string | null = null;
  if (voiceNote) {
    voiceNotePath =
      `${context.membership.organisationId}/voice/${randomUUID()}`;
    const { error: uploadError } = await admin.storage
      .from(taskAttachmentBucket)
      .upload(voiceNotePath, voiceNote.bytes, {
        contentType: voiceNote.contentType,
        upsert: false,
      });
    if (uploadError) return safeBackendFailure();
  }

  const { data: tasks, error } = await admin
    .from("organisation_tasks")
    .insert(
      assignedTo.map((assignedUserId) => ({
        organisation_id:
          context.membership.organisationId,
        created_by: context.access.userId,
        assigned_to: assignedUserId,
        title: title.trim(),
        description:
          typeof body.description === "string"
            ? body.description.trim()
            : "",
        due_date: dueDate,
        priority:
          typeof body.priority === "string"
            ? body.priority
            : "medium",
        ...(taskCapabilitiesEnabled
          ? {
              requires_completion_evidence:
                body.requiresCompletionEvidence === true,
              voice_note_path: voiceNotePath,
              voice_note_name: voiceNote?.fileName ?? null,
              voice_note_content_type: voiceNote?.contentType ?? null,
              voice_note_size: voiceNote?.bytes.length ?? null,
            }
          : {}),
      })),
    )
    .select(taskSelect);

  if (
    error ||
    !tasks ||
    tasks.length !== assignedTo.length
  ) {
    if (voiceNotePath) {
      const { error: cleanupError } = await admin.storage
        .from(taskAttachmentBucket)
        .remove([voiceNotePath]);
      if (cleanupError) {
        console.error("Could not remove an unreferenced task voice recording.", {
          code: cleanupError.name,
        });
      }
    }
    return safeBackendFailure();
  }

  if (taskWorkspaceEnabled) {
    const { error: activityError } = await admin.from("organisation_task_workspace_activity")
      .insert(tasks.flatMap((task) => {
        const row = task as unknown as Record<string, unknown>;
        const base = {
          organisation_id: context.membership.organisationId,
          task_id: row.id,
          actor_id: context.access.userId,
        };
        return [
          { ...base, event_type: "created", summary: "Task created." },
          {
            ...base,
            event_type: "assigned",
            summary: "Task assigned.",
            details: { assignedTo: row.assigned_to },
          },
          ...(voiceNote ? [{
            ...base,
            event_type: "voice_note_added",
            summary: "A voice instruction was attached to the task.",
          }] : []),
        ];
      }));
    if (activityError) {
      return NextResponse.json(
        { error: "Tasks were created, but their activity history could not be recorded." },
        { status: 500 },
      );
    }
  }

  return NextResponse.json(
    {
      tasks: tasks.map(toClientTask),
      workspaceId:
        context.membership.organisationId,
    },
    { status: 201 },
  );
}

export async function PATCH(request: Request) {
  const originError =
    requireSameOrigin(request);

  if (originError) {
    return originError;
  }

  const body = await readJson(request);

  if (
    !isRecord(body) ||
    typeof body.taskId !== "string" ||
    !uuidPattern.test(body.taskId) ||
    typeof body.expectedUpdatedAt !==
      "string" ||
    Number.isNaN(
      Date.parse(body.expectedUpdatedAt),
    ) ||
    (body.action !== "accept" &&
      body.action !== "reject" &&
      body.action !== "reassign" &&
      body.action !== "edit" &&
      body.action !== "update_status")
  ) {
    return invalidRequest(
      "Choose a valid task action.",
    );
  }

  if (body.action === "update_status" && !taskLifecycleEnabled) {
    return NextResponse.json(
      { error: "Advanced task status changes are not enabled until the Development schema is verified." },
      { status: 503 },
    );
  }

  const context =
    await getClientMembership(request, body);

  if ("response" in context) {
    return context.response;
  }

  const admin = createAdminClient();

  if (!admin) {
    return adminServiceUnavailable();
  }

  const {
    data: task,
    error: taskError,
  } = await admin
    .from("organisation_tasks")
    .select(
      "id, created_by, assigned_to, status, updated_at, title, description, due_date, priority, requires_completion_evidence",
    )
    .eq("id", body.taskId)
    .eq(
      "organisation_id",
      context.membership.organisationId,
    )
    .maybeSingle();

  if (taskError) {
    return safeBackendFailure();
  }

  if (!task) {
    return NextResponse.json(
      { error: "Task not found." },
      { status: 404 },
    );
  }

  if (
    task.updated_at !==
    body.expectedUpdatedAt
  ) {
    return NextResponse.json(
      {
        error:
          "The task changed in another session. Refresh and try again.",
      },
      { status: 409 },
    );
  }

  let update:
    Record<string, string | boolean | null>;

  if (body.action === "edit") {
    if (
      context.membership.role !== "client_administrator" ||
      task.created_by !== context.access.userId
    ) {
      return NextResponse.json(
        { error: "Only the Workspace Manager who created this task can edit its details." },
        { status: 403 },
      );
    }

    if (
      typeof body.title !== "string" ||
      body.title.trim().length < 1 ||
      body.title.trim().length > 200 ||
      typeof body.description !== "string" ||
      body.description.length > 2000 ||
      typeof body.dueDate !== "string" ||
      !isCalendarDate(body.dueDate) ||
      (body.priority !== "low" &&
        body.priority !== "medium" &&
        body.priority !== "high" &&
        (body.priority !== "none" || !taskLifecycleEnabled))
    ) {
      return invalidRequest("Enter a valid task title, description, due date, and priority.");
    }

    update = {
      title: body.title.trim(),
      description: body.description.trim(),
      due_date: body.dueDate,
      priority: body.priority,
    };
  } else if (body.action === "update_status") {
    const allowedMemberStatuses = [
      "not_started",
      "in_progress",
      "waiting",
      "under_review",
      "completed",
    ];
    const isCreatorManager =
      context.membership.role === "client_administrator" &&
      task.created_by === context.access.userId;
    const isAssignee = task.assigned_to === context.access.userId;
    if (
      (!isAssignee && !isCreatorManager) ||
      typeof body.status !== "string" ||
      ![...allowedMemberStatuses, ...(isCreatorManager ? ["cancelled"] : [])].includes(body.status) ||
      task.status === "pending_acceptance" ||
      task.status === "rejected" ||
      task.status === "cancelled" ||
      (body.status === "completed" &&
        (!isAssignee || task.requires_completion_evidence === true))
    ) {
      return NextResponse.json(
        { error: "You cannot set this task status. Submit required evidence before completing it." },
        { status: 403 },
      );
    }
    update = { status: body.status };
  } else if (body.action === "reassign") {
    if (
      context.membership.role !== "client_administrator" ||
      task.created_by !==
        context.access.userId ||
      typeof body.assignedTo !== "string" ||
      !uuidPattern.test(body.assignedTo)
    ) {
      return NextResponse.json(
        {
          error:
            "Only the Workspace Manager who created this task can reassign it.",
        },
        { status: 403 },
      );
    }

    const {
      data: assignee,
      error: assigneeError,
    } = await admin
      .from("organisation_memberships")
      .select("user_id")
      .eq(
        "organisation_id",
        context.membership.organisationId,
      )
      .eq("user_id", body.assignedTo)
      .eq("role", "client_user")
      .eq("active", true)
      .maybeSingle();

    if (assigneeError) {
      return safeBackendFailure();
    }

    if (!assignee) {
      return invalidRequest(
        "Choose an active user in the selected Workspace.",
      );
    }

    const {
      data: assigneeProfile,
      error: assigneeProfileError,
    } = await admin
      .from("profiles")
      .select("id")
      .eq("id", body.assignedTo)
      .eq("active", true)
      .maybeSingle();

    if (assigneeProfileError) {
      return safeBackendFailure();
    }

    if (!assigneeProfile) {
      return invalidRequest(
        "Choose an active user in the selected Workspace.",
      );
    }

    update = {
      assigned_to: body.assignedTo,
      status: "pending_acceptance",
      response_note: "",
      responded_at: null,
    };
  } else {
    if (
      task.assigned_to !==
        context.access.userId ||
      task.status !== "pending_acceptance"
    ) {
      return NextResponse.json(
        {
          error:
            "Only the assigned user can accept or reject a pending task.",
        },
        { status: 403 },
      );
    }

    if (
      body.note !== undefined &&
      (typeof body.note !== "string" ||
        body.note.trim().length > 1000)
    ) {
      return invalidRequest(
        "The response note must be 1,000 characters or fewer.",
      );
    }

    const responseNote =
      typeof body.note === "string"
        ? body.note.trim()
        : "";

    if (
      body.action === "reject" &&
      !responseNote
    ) {
      return invalidRequest(
        "Provide a reason before rejecting this task.",
      );
    }

    update = {
      status:
        body.action === "accept"
          ? "accepted"
          : "rejected",
      response_note:
        body.action === "reject"
          ? responseNote
          : "",
      responded_at:
        new Date().toISOString(),
    };
  }

  const {
    data: updatedTask,
    error,
  } = await admin
    .from("organisation_tasks")
    .update(update)
    .eq("id", task.id)
    .eq(
      "organisation_id",
      context.membership.organisationId,
    )
    .eq("created_by", task.created_by)
    .eq("assigned_to", task.assigned_to)
    .eq("status", task.status)
    .eq(
      "updated_at",
      body.expectedUpdatedAt,
    )
    .select(taskSelect)
    .maybeSingle();

  if (error) {
    return safeBackendFailure();
  }

  if (!updatedTask) {
    return NextResponse.json(
      {
        error:
          "The task changed in another session. Refresh and try again.",
      },
      { status: 409 },
    );
  }

  if (taskWorkspaceEnabled) {
    const newStatus = body.action === "accept"
      ? "accepted"
      : body.action === "reject"
        ? "rejected"
        : body.action === "reassign"
          ? "pending_acceptance"
          : body.action === "update_status" && typeof body.status === "string"
            ? body.status
            : task.status;
    const eventType = body.action === "edit"
      ? "edited"
      : body.action === "reassign"
        ? "reassigned"
        : body.action === "reject" || body.action === "accept"
          ? "status_changed"
          : body.action === "update_status" && body.status === "completed"
            ? "completed"
            : "status_changed";
    const summary = body.action === "edit"
      ? "Task details updated."
      : body.action === "reassign"
        ? "Task reassigned."
        : body.action === "accept"
          ? "Task accepted."
          : body.action === "reject"
            ? "Task rejected."
            : `Task status changed to ${String(newStatus)}.`;
    const { error: activityError } = await admin.from("organisation_task_workspace_activity")
      .insert({
        organisation_id: context.membership.organisationId,
        task_id: task.id,
        actor_id: context.access.userId,
        event_type: eventType,
        summary,
        details: { action: body.action, status: newStatus },
      });
    if (activityError) {
      return NextResponse.json(
        { error: "The task was updated, but its activity history could not be recorded." },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({
    task: toClientTask(updatedTask),
    workspaceId:
      context.membership.organisationId,
  });
}

function toClientTask(task: unknown) {
  if (
    typeof task !== "object" ||
    task === null ||
    Array.isArray(task)
  ) {
    throw new Error("The task query returned an invalid row.");
  }
  const publicTask = Object.fromEntries(Object.entries(task));
  const voiceNotePath = publicTask.voice_note_path;
  delete publicTask.voice_note_path;
  delete publicTask.voice_note_name;
  delete publicTask.voice_note_content_type;
  delete publicTask.voice_note_size;
  return {
    ...publicTask,
    requires_completion_evidence:
      publicTask.requires_completion_evidence === true,
    has_voice_note: typeof voiceNotePath === "string",
  };
}