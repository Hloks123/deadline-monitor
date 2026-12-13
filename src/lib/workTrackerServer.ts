import "server-only";

import { NextResponse } from "next/server";
import {
  adminServiceUnavailable,
  isRecord,
  invalidRequest,
  readJson,
  requireSameOrigin,
  safeBackendFailure,
} from "@/lib/admin/authorization";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { getClientWorkspaceMemberships } from "@/lib/clientWorkspaceAuthorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export type WorkTrackerContext = {
  access: Extract<Awaited<ReturnType<typeof getWorkspaceAccess>>, { status: "authorized" }>;
  membership: ClientWorkspaceMembership;
  session: Awaited<ReturnType<typeof createClient>>;
  admin: NonNullable<ReturnType<typeof createAdminClient>>;
};

type ClientWorkspaceMembership =
  ReturnType<typeof getClientWorkspaceMemberships>[number] & {
    role: "client_administrator" | "client_user";
  };

function isClientWorkspaceMembership(
  membership: ReturnType<typeof getClientWorkspaceMemberships>[number],
): membership is ClientWorkspaceMembership {
  return membership.role === "client_administrator" || membership.role === "client_user";
}

export function isWorkTrackerUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function isWorkTrackerDate(value: unknown): value is string {
  if (typeof value !== "string" || !datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isWorkTrackerTime(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{2}:\d{2}(?::\d{2})?$/.test(value)) return false;
  const [hours, minutes, seconds = 0] = value.split(":").map(Number);
  return hours <= 23 && minutes <= 59 && seconds <= 59;
}

export async function readWorkTrackerBody(request: Request) {
  const body = await readJson(request);
  return isRecord(body) ? body : null;
}

export function workTrackerFailure(error?: { code?: string }, source = "database operation") {
  const code = error?.code;
  const schemaUnavailable = new Set([
    "42P01",
    "42703",
    "42883",
    "PGRST200",
    "PGRST202",
    "PGRST204",
    "PGRST205",
  ]).has(code ?? "");
  const safeCode = code && (/^[A-Z0-9]{5}$/.test(code) || /^PGRST\d{3}$/.test(code))
    ? code
    : "unknown";
  console.error("[Work Tracker] Database operation failed", {
    source,
    code: safeCode,
    schemaUnavailable,
  });
  if (schemaUnavailable) {
    return NextResponse.json({
      error: "Work Tracker is not ready. Review and approve migration 20261215100000_work_tracker_template_and_document_links.sql, then apply and verify it in Development before activating this feature.",
      code: "WORK_TRACKER_SCHEMA_UNAVAILABLE",
      schemaReady: false,
    }, { status: 503 });
  }
  if (error?.code === "23503" || error?.code === "23505" || error?.code === "23514") {
    return invalidRequest("Check the selected Workspace member, linked task, folder and action details.");
  }
  return safeBackendFailure();
}

export async function checkWorkTrackerSchema(admin: WorkTrackerContext["admin"]) {
  const checks = [
    {
      source: "tracker template metadata",
      query: admin.from("organisation_work_trackers").select("template_key").limit(0),
    },
    {
      source: "action document links",
      query: admin.from("organisation_work_tracker_action_documents").select("id").limit(0),
    },
    {
      source: "tracker event history",
      query: admin.from("organisation_work_tracker_events").select("id").limit(0),
    },
  ];
  const results = await Promise.all(checks.map(async ({ source, query }) => ({
    source,
    result: await query,
  })));
  const failed = results.find(({ result }) => result.error);
  if (failed && failed.result.error) {
    return { ready: false as const, source: failed.source, error: failed.result.error };
  }
  return { ready: true as const };
}

export async function loadAllWorkTrackerRows<T>(query: {
  range: (from: number, to: number) => PromiseLike<{
    data: T[] | null;
    error: { code?: string } | null;
  }>;
}) {
  const rows: T[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) return { data: rows, error };
    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return { data: rows, error: null };
  }
}

export async function authorizeWorkTracker(
  request: Request,
  body?: Record<string, unknown>,
  options: { managerOnly?: boolean; mutation?: boolean } = {},
) {
  if (process.env.NEXT_PUBLIC_SERVER_BACKED_WORK_TRACKER_ENABLED !== "true") {
    return {
      response: NextResponse.json(
        { error: "Server-backed Work Tracker is not enabled for this environment." },
        { status: 503 },
      ),
    } as const;
  }

  if (options.mutation) {
    const originError = requireSameOrigin(request);
    if (originError) return { response: originError } as const;
  }

  const queryWorkspaces = [...new Set(new URL(request.url).searchParams.getAll("workspace"))];
  if (queryWorkspaces.length > 1) {
    return { response: invalidRequest("Choose only one Workspace.") } as const;
  }
  const workspaceId = queryWorkspaces[0] ?? body?.workspace;
  if (
    !isWorkTrackerUuid(workspaceId) ||
    (queryWorkspaces.length === 1 && body?.workspace !== undefined && body.workspace !== workspaceId)
  ) {
    return { response: invalidRequest("Select one valid Workspace.") } as const;
  }

  const session = await createClient();
  const access = await getWorkspaceAccess(session);
  if (access.status !== "authorized") {
    const status = access.status === "unauthenticated" ? 401 : access.status === "unavailable" ? 503 : 403;
    return {
      response: NextResponse.json(
        { error: "Sign in with an active client Workspace account." },
        { status },
      ),
    } as const;
  }
  const membership = getClientWorkspaceMemberships(access).find(
    (item): item is ClientWorkspaceMembership =>
      item.organisationId === workspaceId && isClientWorkspaceMembership(item),
  );
  if (!membership) {
    return {
      response: NextResponse.json(
        { error: "You are not authorised to access this Workspace." },
        { status: 403 },
      ),
    } as const;
  }
  if (options.managerOnly && membership.role !== "client_administrator") {
    return {
      response: NextResponse.json(
        { error: "Only the Workspace Manager can create or assign Work Tracker actions." },
        { status: 403 },
      ),
    } as const;
  }

  const admin = createAdminClient();
  if (!admin) return { response: adminServiceUnavailable() } as const;
  if (options.mutation) {
    const schema = await checkWorkTrackerSchema(admin);
    if (!schema.ready) {
      return { response: workTrackerFailure(schema.error, schema.source) } as const;
    }
  }
  return { context: { access, membership, session, admin } } as const;
}

export async function loadActiveWorkTrackerMembers(context: WorkTrackerContext) {
  const { data: memberships, error: membershipError } = await context.admin
    .from("organisation_memberships")
    .select("user_id, role")
    .eq("organisation_id", context.membership.organisationId)
    .eq("active", true)
    .in("role", ["client_administrator", "client_user"]);
  if (membershipError) return { error: membershipError } as const;
  const rows = memberships ?? [];
  const userIds = rows.map((row) => row.user_id);
  const { data: profiles, error: profileError } = userIds.length
    ? await context.admin
      .from("profiles")
      .select("id, display_name, active")
      .in("id", userIds)
      .eq("active", true)
    : { data: [], error: null };
  if (profileError) return { error: profileError } as const;
  const names = new Map((profiles ?? []).map((profile) => [profile.id, profile.display_name]));
  const activeProfileIds = new Set((profiles ?? []).map((profile) => profile.id));
  return {
    members: rows
      .filter((row) => activeProfileIds.has(row.user_id))
      .map((row) => ({
        userId: row.user_id,
        name: names.get(row.user_id) || "Workspace member",
        role: row.role as "client_administrator" | "client_user",
      })),
  } as const;
}
