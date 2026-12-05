import { NextResponse } from "next/server";
import { safeBackendFailure } from "@/lib/admin/authorization";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import {
  aggregateGlobalWorkspaceData,
  getGlobalAggregationMemberships,
  type GlobalWorkspace,
  type GlobalWorkspaceData,
  resolveGlobalWorkspaceRoster,
} from "@/lib/globalWorkspaceAggregation";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const pageSize = 500;

type RecordRow = {
  id: string;
  name: string;
  expiry_date: string | null;
  status: string;
};

type TaskRow = {
  id: string;
  title: string;
  due_date: string | null;
  status: string;
  assigned_to: string;
};

async function loadPages<T>(
  loadPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const items: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await loadPage(
      offset,
      offset + pageSize - 1,
    );
    if (error) throw new Error("Workspace data unavailable.");
    const page = data ?? [];
    items.push(...page);
    if (page.length < pageSize) return items;
  }
}

async function loadWorkspaceData(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspace: GlobalWorkspace,
  userId: string,
): Promise<GlobalWorkspaceData> {
  const [records, tasks] = await Promise.all([
    loadPages<RecordRow>((from, to) =>
      supabase
        .from("organisation_records")
        .select("id, name, expiry_date, status")
        .eq("organisation_id", workspace.id)
        .is("deleted_at", null)
        .order("expiry_date", { ascending: true })
        .range(from, to),
    ),
    loadPages<TaskRow>((from, to) =>
      supabase
        .from("organisation_tasks")
        .select("id, title, due_date, status, assigned_to")
        .eq("organisation_id", workspace.id)
        .or(
          `created_by.eq.${userId},assigned_to.eq.${userId}`,
        )
        .order("due_date", { ascending: true })
        .range(from, to),
    ),
  ]);

  return {
    records: records.map((record) => ({
      id: record.id,
      name: record.name,
      expiryDate: record.expiry_date,
      status: record.status,
    })),
    tasks: tasks.map((task) => ({
      id: task.id,
      title: task.title,
      dueDate: task.due_date,
      status: task.status,
      assignedToCurrentUser: task.assigned_to === userId,
    })),
  };
}

export async function GET() {
  const supabase = await createClient();
  const access = await getWorkspaceAccess(supabase);

  if (access.status !== "authorized") {
    if (access.status === "unavailable") return safeBackendFailure();
    return NextResponse.json(
      { error: "Sign in with an active Workspace account to continue." },
      { status: access.status === "unauthenticated" ? 401 : 403 },
    );
  }

  const memberships = getGlobalAggregationMemberships(access);
  if (memberships.length === 0) {
    return NextResponse.json(
      { error: "You are not authorised to access Workspace operations." },
      { status: 403 },
    );
  }

  const workspaceIds = [
    ...new Set(memberships.map(({ organisationId }) => organisationId)),
  ];
  const { data: organisations, error: organisationsError } = await supabase
    .from("organisations")
    .select("id, name, status")
    .in("id", workspaceIds);
  if (organisationsError) {
    console.error("[api/client/global-operations] Workspace names could not be loaded.");
    return NextResponse.json(
      {
        complete: false,
        workspaces: workspaceIds.map((id) => ({ id, name: null })),
        items: [],
        failedWorkspaces: workspaceIds.map((workspaceId) => ({
          workspaceId,
          workspaceName: null,
          status: "unavailable" as const,
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const workspaceRoster = resolveGlobalWorkspaceRoster(
    memberships,
    organisations ?? [],
  );

  const aggregation = await aggregateGlobalWorkspaceData(
    workspaceRoster.loadableWorkspaces,
    (workspace) => {
      return loadWorkspaceData(supabase, workspace, access.userId);
    },
  );

  const failedWorkspaces = [
    ...aggregation.failedWorkspaces,
    ...workspaceRoster.failedWorkspaces,
  ];

  if (failedWorkspaces.length > 0) {
    console.error("[api/client/global-operations] One or more Workspaces could not be loaded.");
  }

  return NextResponse.json(
    {
      ...aggregation,
      workspaces: workspaceRoster.workspaces,
      complete: failedWorkspaces.length === 0,
      failedWorkspaces,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
