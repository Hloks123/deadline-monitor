import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  backendFailure,
  isCalendarDate,
  isUuid,
  readRequestBody,
} from "@/lib/clientWorkApi";
import { invalidRequest, requireSameOrigin } from "@/lib/admin/authorization";

export const dynamic = "force-dynamic";

const runSelect =
  "id, organisation_id, template_id, scheduled_for, template_name, assigned_to_responsible_person_id, status, version, created_by, updated_by, created_at, updated_at";
const runItemSelect =
  "id, organisation_id, run_id, template_item_id, position, title, responsible_person_id, target_date, target_time, status, client_can_skip, priority, progress_notes, next_action, completion_evidence, reminder_preference, completed_at, blocked_reason, carry_forward_reason, version, created_by, updated_by, created_at, updated_at";

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, access, session, admin } = authorization.context;

  let visibleRunIds: string[] | null = null;
  let visibleWholeRunIds = new Set<string>();
  let visibleItemIds = new Set<string>();
  if (membership.role === "client_user") {
    const { data: assignedPeople, error: peopleError } = await session
      .from("responsible_people")
      .select("id")
      .eq("organisation_id", membership.organisationId)
      .eq("profile_id", access.userId)
      .eq("active", true);
    if (peopleError) return backendFailure();
    const assignedPersonIds = (assignedPeople ?? []).map(({ id }) => id);
    if (assignedPersonIds.length === 0) {
      return NextResponse.json(
        { runs: [], workspaceId: membership.organisationId },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const [{ data: assignedRuns, error: runsError }, { data: assignedItems, error: itemsError }] =
      await Promise.all([
        admin
          .from("organisation_checklist_runs")
          .select("id")
          .eq("organisation_id", membership.organisationId)
          .in("assigned_to_responsible_person_id", assignedPersonIds),
        admin
          .from("organisation_checklist_run_items")
          .select("id, run_id")
          .eq("organisation_id", membership.organisationId)
          .in("responsible_person_id", assignedPersonIds),
      ]);
    if (runsError || itemsError) return backendFailure();
    visibleWholeRunIds = new Set((assignedRuns ?? []).map(({ id }) => id));
    visibleItemIds = new Set((assignedItems ?? []).map(({ id }) => id));
    visibleRunIds = [...new Set([
      ...visibleWholeRunIds,
      ...(assignedItems ?? []).map(({ run_id }) => run_id),
    ])];
    if (visibleRunIds.length === 0) {
      return NextResponse.json(
        { runs: [], workspaceId: membership.organisationId },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  let query = admin
    .from("organisation_checklist_runs")
    .select(runSelect)
    .eq("organisation_id", membership.organisationId)
    .order("scheduled_for", { ascending: false });
  if (visibleRunIds) query = query.in("id", visibleRunIds);

  const { data: runs, error } = await query;
  if (error) return backendFailure();
  const runIds = (runs ?? []).map(({ id }) => id);
  if (runIds.length === 0) {
    return NextResponse.json(
      { runs: [], workspaceId: membership.organisationId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data: items, error: itemError } = await admin
    .from("organisation_checklist_run_items")
    .select(runItemSelect)
    .eq("organisation_id", membership.organisationId)
    .in("run_id", runIds)
    .order("position", { ascending: true });
  if (itemError) return backendFailure();

  let visibleItems = items ?? [];
  if (membership.role === "client_user") {
    visibleItems = visibleItems.filter((item) =>
      visibleWholeRunIds.has(item.run_id) || visibleItemIds.has(item.id),
    );
  }

  const itemsByRun = new Map<string, typeof items>();
  for (const item of visibleItems) {
    const current = itemsByRun.get(item.run_id) ?? [];
    current.push(item);
    itemsByRun.set(item.run_id, current);
  }

  return NextResponse.json(
    {
      runs: (runs ?? []).map((run) => ({
        ...run,
        items: itemsByRun.get(run.id) ?? [],
      })),
      workspaceId: membership.organisationId,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readRequestBody(request);
  if (
    !body ||
    !isUuid(body.templateId) ||
    !isCalendarDate(body.scheduledFor) ||
    (body.assignedToResponsiblePersonId !== undefined &&
      body.assignedToResponsiblePersonId !== null &&
      !isUuid(body.assignedToResponsiblePersonId))
  ) {
    return invalidRequest("Choose a valid checklist template, date, and assignee.");
  }

  const authorization = await authorizeClientWork(request, body, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const { membership, access, session, admin } = authorization.context;
  const assignee = body.assignedToResponsiblePersonId ?? null;

  if (assignee) {
    const { data, error } = await session
      .from("responsible_people")
      .select("id")
      .eq("organisation_id", membership.organisationId)
      .eq("id", assignee)
      .eq("active", true)
      .maybeSingle();
    if (error) return backendFailure();
    if (!data) return invalidRequest("Choose an active person in this Workspace.");
  }

  const { data: runId, error } = await admin.rpc(
    "create_organisation_checklist_run",
    {
      target_organisation_id: membership.organisationId,
      actor_id: access.userId,
      target_template_id: body.templateId,
      target_date: body.scheduledFor,
      target_responsible_person_id: assignee,
    },
  );
  if (error || !isUuid(runId)) return backendFailure();

  const { data: run, error: runError } = await admin
    .from("organisation_checklist_runs")
    .select(runSelect)
    .eq("id", runId)
    .eq("organisation_id", membership.organisationId)
    .maybeSingle();
  if (runError || !run) return backendFailure();

  const { data: items, error: itemError } = await admin
    .from("organisation_checklist_run_items")
    .select(runItemSelect)
    .eq("organisation_id", membership.organisationId)
    .eq("run_id", runId)
    .order("position", { ascending: true });
  if (itemError) return backendFailure();

  return NextResponse.json(
    { run: { ...run, items: items ?? [] }, workspaceId: membership.organisationId },
    { status: 201 },
  );
}
