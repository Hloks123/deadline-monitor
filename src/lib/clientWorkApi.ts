import "server-only";

import { NextResponse } from "next/server";
import {
  adminServiceUnavailable,
  isRecord,
  invalidRequest,
  readJson,
  safeBackendFailure,
} from "@/lib/admin/authorization";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { getClientWorkspaceMemberships } from "@/lib/clientWorkspaceAuthorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AuthorizedWorkspaceAccess = Extract<
  Awaited<ReturnType<typeof getWorkspaceAccess>>,
  { status: "authorized" }
>;

type ClientMembership = AuthorizedWorkspaceAccess["memberships"][number] & {
  role: "client_administrator" | "client_user";
};
type WorkspaceSelection =
  | { workspaceId: string }
  | { response: NextResponse };

function isClientMembership(
  membership: AuthorizedWorkspaceAccess["memberships"][number],
): membership is ClientMembership {
  return membership.role === "client_administrator" ||
    membership.role === "client_user";
}

export type ClientWorkContext = {
  access: AuthorizedWorkspaceAccess;
  membership: ClientMembership;
  session: Awaited<ReturnType<typeof createClient>>;
  admin: NonNullable<ReturnType<typeof createAdminClient>>;
};

export type ClientWorkAuthorization =
  | { context: ClientWorkContext }
  | { response: NextResponse };

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function isCalendarDate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

export async function readRequestBody(
  request: Request,
): Promise<Record<string, unknown> | null> {
  const body = await readJson(request);
  return isRecord(body) ? body : null;
}

export function readWorkspaceSelection(
  request: Request,
  body?: Record<string, unknown>,
): WorkspaceSelection {
  const queryWorkspaces = new URL(request.url).searchParams.getAll("workspace");
  const distinctQueryWorkspaces = [...new Set(queryWorkspaces)];
  if (distinctQueryWorkspaces.length > 1) {
    return { response: invalidRequest("Choose only one Workspace.") };
  }
  const queryWorkspace = distinctQueryWorkspaces[0] ?? null;
  const bodyWorkspace = body?.workspace;

  if (
    queryWorkspace &&
    bodyWorkspace !== undefined &&
    bodyWorkspace !== queryWorkspace
  ) {
    return { response: invalidRequest("Choose only one Workspace.") };
  }

  const workspaceId = queryWorkspace ??
    (typeof bodyWorkspace === "string" ? bodyWorkspace : "");

  if (!isUuid(workspaceId)) {
    return {
      response: invalidRequest("Select a valid Workspace before continuing."),
    };
  }

  return { workspaceId };
}

export async function authorizeClientWork(
  request: Request,
  body?: Record<string, unknown>,
  options: { managerOnly?: boolean } = {},
): Promise<ClientWorkAuthorization> {
  if (process.env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED !== "true") {
    return {
      response: NextResponse.json(
        { error: "Server-backed My Work is not enabled for this environment." },
        { status: 503 },
      ),
    };
  }

  const selection = readWorkspaceSelection(request, body);
  if ("response" in selection) {
    return selection;
  }

  const sessionClient = await createClient();
  const access = await getWorkspaceAccess(sessionClient);

  if (access.status !== "authorized") {
    const status = access.status === "unauthenticated"
      ? 401
      : access.status === "unavailable"
        ? 503
        : 403;
    return {
      response: NextResponse.json(
        { error: "Sign in with an active client Workspace account." },
        { status },
      ),
    };
  }

  const memberships = getClientWorkspaceMemberships(access);
  const membership = memberships.find(
    (candidate): candidate is ClientMembership =>
      candidate.organisationId === selection.workspaceId &&
      isClientMembership(candidate),
  );

  if (!membership) {
    return {
      response: NextResponse.json(
        { error: "You are not authorised to access this Workspace." },
        { status: 403 },
      ),
    };
  }

  if (
    options.managerOnly &&
    membership.role !== "client_administrator"
  ) {
    return {
      response: NextResponse.json(
        { error: "Only the Workspace Manager can manage this data." },
        { status: 403 },
      ),
    };
  }

  const admin = createAdminClient();
  if (!admin) {
    return { response: adminServiceUnavailable() };
  }

  return {
    context: {
      access,
      membership,
      session: sessionClient,
      admin,
    },
  };
}

export function backendFailure() {
  return safeBackendFailure();
}
