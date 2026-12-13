import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  backendFailure,
  isUuid,
  readRequestBody,
} from "@/lib/clientWorkApi";
import { invalidRequest, requireSameOrigin } from "@/lib/admin/authorization";

export const dynamic = "force-dynamic";

const itemSelect =
  "id, organisation_id, run_id, template_item_id, position, title, responsible_person_id, target_date, target_time, status, client_can_skip, priority, progress_notes, next_action, completion_evidence, reminder_preference, completed_at, blocked_reason, carry_forward_reason, version, created_by, updated_by, created_at, updated_at";
const completionSelect =
  "id, organisation_id, run_id, run_item_id, actor_id, previous_status, new_status, note, created_at";
const statuses = new Set([
  "Not Started", "In Progress", "Scheduled", "Awaiting Confirmation",
  "Completed", "Skipped", "Blocked", "Overdue", "Carry Forward",
]);
const memberStatuses = new Set(["In Progress", "Completed", "Skipped", "Blocked"]);

async function getVisibleItemIds(
  admin: NonNullable<ReturnType<typeof import("@/lib/supabase/admin").createAdminClient>>,
  organisationId: string,
  personIds: string[],
) {
  if (personIds.length === 0) return { ids: [] as string[] };

  const [{ data: assignedRuns, error: runsError }, { data: assignedItems, error: itemsError }] =
    await Promise.all([
      admin
        .from("organisation_checklist_runs")
        .select("id")
        .eq("organisation_id", organisationId)
        .in("assigned_to_responsible_person_id", personIds),
      admin
        .from("organisation_checklist_run_items")
        .select("id")
        .eq("organisation_id", organisationId)
        .in("responsible_person_id", personIds),
    ]);

  if (runsError || itemsError) return { error: runsError ?? itemsError };
  const runIds = (assignedRuns ?? []).map(({ id }) => id);
  const itemIds = (assignedItems ?? []).map(({ id }) => id);
  if (runIds.length === 0 && itemIds.length === 0) return { ids: [] as string[] };

  const queries = [];
  if (runIds.length > 0) {
    queries.push(
      admin
        .from("organisation_checklist_run_items")
        .select("id")
        .eq("organisation_id", organisationId)
        .in("run_id", runIds),
    );
  }
  if (itemIds.length > 0) {
    queries.push(
      admin
        .from("organisation_checklist_run_items")
        .select("id")
        .eq("organisation_id", organisationId)
        .in("id", itemIds),
    );
  }
  const results = await Promise.all(queries);
  const error = results.find((result) => result.error)?.error;
  if (error) return { error };
  return {
    ids: [...new Set(results.flatMap((result) => (result.data ?? []).map(({ id }) => id)))],
  };
}

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, access, session, admin } = authorization.context;

  let itemIds: string[] | null = null;
  if (membership.role === "client_user") {
    const { data: people, error: peopleError } = await session
      .from("responsible_people")
      .select("id")
      .eq("organisation_id", membership.organisationId)
      .eq("profile_id", access.userId)
      .eq("active", true);
    if (peopleError) return backendFailure();
    const visible = await getVisibleItemIds(
      admin,
      membership.organisationId,
      (people ?? []).map(({ id }) => id),
    );
    if ("error" in visible) return backendFailure();
    itemIds = visible.ids;
    if (itemIds.length === 0) {
      return NextResponse.json(
        { items: [], completions: [], workspaceId: membership.organisationId },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  let itemQuery = admin
    .from("organisation_checklist_run_items")
    .select(itemSelect)
    .eq("organisation_id", membership.organisationId)
    .order("created_at", { ascending: false });
  if (itemIds) itemQuery = itemQuery.in("id", itemIds);
  const { data: items, error: itemError } = await itemQuery;
  if (itemError) return backendFailure();
  const ids = (items ?? []).map(({ id }) => id);
  if (ids.length === 0) {
    return NextResponse.json(
      { items: [], completions: [], workspaceId: membership.organisationId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data: completions, error } = await admin
    .from("organisation_checklist_completions")
    .select(completionSelect)
    .eq("organisation_id", membership.organisationId)
    .in("run_item_id", ids)
    .order("created_at", { ascending: false });
  if (error) return backendFailure();

  return NextResponse.json(
    {
      items: items ?? [],
      completions: completions ?? [],
      workspaceId: membership.organisationId,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readRequestBody(request);
  if (
    !body ||
    !isUuid(body.runItemId) ||
    !Number.isInteger(body.expectedVersion) ||
    Number(body.expectedVersion) < 1 ||
    typeof body.status !== "string" ||
    !statuses.has(body.status) ||
    (body.progressNotes !== undefined &&
      (typeof body.progressNotes !== "string" || body.progressNotes.length > 2000)) ||
    (body.nextAction !== undefined &&
      (typeof body.nextAction !== "string" || body.nextAction.length > 1000)) ||
    (body.completionEvidence !== undefined &&
      (typeof body.completionEvidence !== "string" || body.completionEvidence.length > 4000)) ||
    (body.blockedReason !== undefined &&
      (typeof body.blockedReason !== "string" || body.blockedReason.length > 1000)) ||
    (body.carryForwardReason !== undefined &&
      (typeof body.carryForwardReason !== "string" || body.carryForwardReason.length > 1000))
  ) {
    return invalidRequest("Enter a valid checklist completion update.");
  }

  const authorization = await authorizeClientWork(request, body);
  if ("response" in authorization) return authorization.response;
  const { membership, access, session, admin } = authorization.context;
  const manager = membership.role === "client_administrator";

  const { data: item, error: itemError } = await admin
    .from("organisation_checklist_run_items")
    .select(itemSelect)
    .eq("organisation_id", membership.organisationId)
    .eq("id", body.runItemId)
    .maybeSingle();
  if (itemError) return backendFailure();
  if (!item) return NextResponse.json({ error: "Checklist item not found." }, { status: 404 });
  if (item.version !== body.expectedVersion) {
    return NextResponse.json(
      { error: "The checklist item changed. Refresh and try again." },
      { status: 409 },
    );
  }

  if (!manager) {
    if (body.status === "Skipped" && !item.client_can_skip) {
      return NextResponse.json({ error: "This checklist item does not allow skipping." }, { status: 403 });
    }
    if (!memberStatuses.has(body.status)) {
      return NextResponse.json({ error: "You are not authorised to set this checklist status." }, { status: 403 });
    }

    const { data: people, error: peopleError } = await session
      .from("responsible_people")
      .select("id")
      .eq("organisation_id", membership.organisationId)
      .eq("profile_id", access.userId)
      .eq("active", true);
    if (peopleError) return backendFailure();
    const visible = await getVisibleItemIds(
      admin,
      membership.organisationId,
      (people ?? []).map(({ id }) => id),
    );
    if ("error" in visible) return backendFailure();
    if (!visible.ids.includes(item.id)) {
      return NextResponse.json({ error: "You are not authorised to update this checklist item." }, { status: 403 });
    }
  }

  const update: Record<string, unknown> = {
    status: body.status,
    updated_by: access.userId,
    version: Number(body.expectedVersion) + 1,
    completed_at: body.status === "Completed" ? new Date().toISOString() : null,
  };
  if (typeof body.progressNotes === "string") update.progress_notes = body.progressNotes.trim();
  if (typeof body.nextAction === "string") update.next_action = body.nextAction.trim();
  if (typeof body.completionEvidence === "string") update.completion_evidence = body.completionEvidence.trim();
  if (typeof body.blockedReason === "string") update.blocked_reason = body.blockedReason.trim();
  if (typeof body.carryForwardReason === "string") update.carry_forward_reason = body.carryForwardReason.trim();

  const { data, error } = await admin
    .from("organisation_checklist_run_items")
    .update(update)
    .eq("organisation_id", membership.organisationId)
    .eq("id", item.id)
    .eq("version", body.expectedVersion)
    .select(itemSelect)
    .maybeSingle();
  if (error) return backendFailure();
  if (!data) {
    return NextResponse.json(
      { error: "The checklist item changed. Refresh and try again." },
      { status: 409 },
    );
  }

  return NextResponse.json({ item: data, workspaceId: membership.organisationId });
}
