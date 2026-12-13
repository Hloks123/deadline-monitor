import "server-only";

import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  isUuid,
  type ClientWorkContext,
} from "@/lib/clientWorkApi";

export const taskWorkspaceEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_WORKSPACE_ENABLED === "true";
export const taskDocumentFoldersEnabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_DOCUMENT_FOLDERS_ENABLED === "true";

export type TaskWorkspaceAccess = {
  access: ClientWorkContext["access"];
  membership: ClientWorkContext["membership"];
  admin: ClientWorkContext["admin"];
  session: ClientWorkContext["session"];
  task: Record<string, unknown>;
  canEdit: boolean;
};

export type TaskWorkspaceAuthorization =
  | { context: TaskWorkspaceAccess }
  | { response: NextResponse };

export function taskWorkspaceUnavailable() {
  return NextResponse.json(
    { error: "Task workspace features are disabled until the Development schema is verified." },
    { status: 503 },
  );
}

export async function authorizeTaskWorkspace(
  request: Request,
  taskId: string,
  options: { requireSchema?: boolean } = {},
): Promise<TaskWorkspaceAuthorization> {
  if (options.requireSchema !== false && !taskWorkspaceEnabled) {
    return { response: taskWorkspaceUnavailable() };
  }
  if (!isUuid(taskId)) {
    return {
      response: NextResponse.json({ error: "Choose a valid task." }, { status: 400 }),
    };
  }
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization;
  const { access, membership, admin } = authorization.context;
  const { data, error } = await admin
    .from("organisation_tasks")
    .select("*")
    .eq("organisation_id", membership.organisationId)
    .eq("id", taskId)
    .maybeSingle();
  if (error) {
    return {
      response: NextResponse.json(
        { error: "The task workspace could not be loaded." },
        { status: 500 },
      ),
    };
  }
  if (!data) {
    return {
      response: NextResponse.json({ error: "Task not found." }, { status: 404 }),
    };
  }
  const task = data as unknown as Record<string, unknown>;
  const canEdit =
    membership.role === "client_administrator" &&
    task.created_by === access.userId;
  const isAssignee =
    membership.role === "client_user" &&
    task.assigned_to === access.userId;
  if (!canEdit && !isAssignee) {
    return {
      response: NextResponse.json(
        { error: "You are not authorised to access this task." },
        { status: 403 },
      ),
    };
  }
  return {
    context: {
      access,
      membership,
      admin,
      session: authorization.context.session,
      task,
      canEdit,
    },
  };
}

export async function recordTaskActivity(
  context: TaskWorkspaceAccess,
  eventType: string,
  summary: string,
  details: Record<string, unknown> = {},
) {
  const { error } = await context.admin
    .from("organisation_task_workspace_activity")
    .insert({
      organisation_id: context.membership.organisationId,
      task_id: context.task.id,
      actor_id: context.access.userId,
      event_type: eventType,
      summary,
      details,
    });
  return error;
}

export async function areActiveTaskWorkspaceMembers(
  context: TaskWorkspaceAccess,
  userIds: string[],
): Promise<{ valid: boolean; unavailable: boolean }> {
  const distinctUserIds = [...new Set(userIds)];
  if (distinctUserIds.length !== userIds.length) {
    return { valid: false, unavailable: false };
  }
  if (distinctUserIds.length === 0) return { valid: true, unavailable: false };

  const memberships = await context.admin
    .from("organisation_memberships")
    .select("user_id")
    .eq("organisation_id", context.membership.organisationId)
    .eq("active", true)
    .in("role", ["client_administrator", "client_user"])
    .in("user_id", distinctUserIds);
  if (memberships.error) return { valid: false, unavailable: true };
  if ((memberships.data ?? []).length !== distinctUserIds.length) {
    return { valid: false, unavailable: false };
  }

  const profiles = await context.admin
    .from("profiles")
    .select("id")
    .eq("active", true)
    .in("id", distinctUserIds);
  if (profiles.error) return { valid: false, unavailable: true };
  return {
    valid: (profiles.data ?? []).length === distinctUserIds.length,
    unavailable: false,
  };
}
