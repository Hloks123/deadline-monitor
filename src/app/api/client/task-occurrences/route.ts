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

const occurrenceSelect =
  "id, organisation_id, recurring_task_id, scheduled_for, due_at, timezone, owner_responsible_person_id, status, started_at, completed_at, completion_evidence, skipped_reason, failure_reason, retry_count, version, updated_by, created_at, updated_at";
const memberOccurrenceSelect =
  "id, organisation_id, recurring_task_id, scheduled_for, due_at, timezone, owner_responsible_person_id, status, started_at, completed_at, retry_count, version, created_at, updated_at";
const taskSelect =
  "id, client_visible, client_can_skip, requires_completion_evidence";
const terminalStatuses = new Set(["completed", "skipped", "cancelled"]);
const noteLimit = 1000;

function isBoundedDateRange(from: string, through: string) {
  const start = new Date(`${from}T00:00:00.000Z`).getTime();
  const end = new Date(`${through}T00:00:00.000Z`).getTime();
  return end >= start && end - start <= 366 * 24 * 60 * 60 * 1000;
}

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, session } = authorization.context;
  const admin = authorization.context.admin;
  const params = new URL(request.url).searchParams;
  const taskId = params.get("taskId");
  const from = params.get("from");
  const through = params.get("through");

  if (
    (taskId !== null && !isUuid(taskId)) ||
    (from !== null && !isCalendarDate(from)) ||
    (through !== null && !isCalendarDate(through)) ||
    ((from === null) !== (through === null)) ||
    (from !== null && through !== null && !isBoundedDateRange(from, through))
  ) {
    return invalidRequest("Choose a valid task and date range.");
  }

  let visibleTaskIds: string[] | null = null;
  let assignedPersonIds: string[] | null = null;
  if (membership.role === "client_user") {
    const [{ data: tasks, error: taskError }, { data: people, error: peopleError }] =
      await Promise.all([
        admin
          .from("organisation_recurring_tasks")
          .select("id")
          .eq("organisation_id", membership.organisationId)
          .eq("client_visible", true),
        session
          .from("responsible_people")
          .select("id")
          .eq("organisation_id", membership.organisationId)
          .eq("profile_id", authorization.context.access.userId)
          .eq("active", true),
      ]);
    if (taskError || peopleError) return backendFailure();
    visibleTaskIds = (tasks ?? []).map(({ id }) => id);
    assignedPersonIds = (people ?? []).map(({ id }) => id);
    if (visibleTaskIds.length === 0 || assignedPersonIds.length === 0) {
      return NextResponse.json(
        { occurrences: [], workspaceId: membership.organisationId },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  let query = admin
    .from("organisation_task_occurrences")
    .select(membership.role === "client_user" ? memberOccurrenceSelect : occurrenceSelect)
    .eq("organisation_id", membership.organisationId)
    .order("scheduled_for", { ascending: true });

  if (taskId) query = query.eq("recurring_task_id", taskId);
  if (visibleTaskIds) query = query.in("recurring_task_id", visibleTaskIds);
  if (assignedPersonIds) {
    query = query.in("owner_responsible_person_id", assignedPersonIds);
  }
  if (from && through) {
    query = query.gte("scheduled_for", from).lte("scheduled_for", through);
  }

  const { data, error } = await query;
  if (error) return backendFailure();

  return NextResponse.json(
    { occurrences: data ?? [], workspaceId: membership.organisationId },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  const body = await readRequestBody(request);
  if (
    !body ||
    !isUuid(body.occurrenceId) ||
    !Number.isInteger(body.expectedVersion) ||
    Number(body.expectedVersion) < 1 ||
    !["start", "complete", "skip", "fail", "retry"].includes(String(body.action))
  ) {
    return invalidRequest("Choose a valid occurrence action.");
  }

  const authorization = await authorizeClientWork(request, body);
  if ("response" in authorization) return authorization.response;
  const { membership, access, session, admin } = authorization.context;
  const manager = membership.role === "client_administrator";
  const action = String(body.action);

  if (!manager && (action === "fail" || action === "retry")) {
    return NextResponse.json(
      { error: "Only the Workspace Manager can perform this action." },
      { status: 403 },
    );
  }
  if (
    body.note !== undefined &&
    (typeof body.note !== "string" || body.note.trim().length > noteLimit)
  ) {
    return invalidRequest("The action note must be 1,000 characters or fewer.");
  }
  if (
    body.evidence !== undefined &&
    (typeof body.evidence !== "string" || body.evidence.length > 4000)
  ) {
    return invalidRequest("Completion evidence must be 4,000 characters or fewer.");
  }

  const { data: occurrence, error: occurrenceError } = await admin
    .from("organisation_task_occurrences")
    .select(occurrenceSelect)
    .eq("id", body.occurrenceId)
    .eq("organisation_id", membership.organisationId)
    .maybeSingle();

  if (occurrenceError) return backendFailure();
  if (!occurrence) {
    return NextResponse.json({ error: "Occurrence not found." }, { status: 404 });
  }
  if (occurrence.version !== body.expectedVersion) {
    return NextResponse.json(
      { error: "The occurrence changed. Refresh and try again." },
      { status: 409 },
    );
  }

  const { data: task, error: taskError } = await admin
    .from("organisation_recurring_tasks")
    .select(taskSelect)
    .eq("id", occurrence.recurring_task_id)
    .eq("organisation_id", membership.organisationId)
    .maybeSingle();
  if (taskError) return backendFailure();
  if (!task) return NextResponse.json({ error: "Occurrence not found." }, { status: 404 });

  if (!manager) {
    if (!task.client_visible || !occurrence.owner_responsible_person_id) {
      return NextResponse.json({ error: "You are not authorised to update this occurrence." }, { status: 403 });
    }
    const { data: owner, error: ownerError } = await session
      .from("responsible_people")
      .select("id")
      .eq("organisation_id", membership.organisationId)
      .eq("id", occurrence.owner_responsible_person_id)
      .eq("profile_id", access.userId)
      .eq("active", true)
      .maybeSingle();
    if (ownerError) return backendFailure();
    if (!owner) {
      return NextResponse.json({ error: "You are not authorised to update this occurrence." }, { status: 403 });
    }
  }

  const currentStatus = occurrence.status as string;
  const note = typeof body.note === "string" ? body.note.trim() : "";
  const update: Record<string, unknown> = {
    updated_by: access.userId,
    version: Number(body.expectedVersion) + 1,
  };

  if (action === "start") {
    if (!["upcoming", "due_today", "overdue", "failed"].includes(currentStatus)) {
      return invalidRequest("This occurrence cannot be started from its current status.");
    }
    if (currentStatus === "failed" && !manager) {
      return NextResponse.json({ error: "Only the Workspace Manager can retry a failed occurrence." }, { status: 403 });
    }
    update.status = "in_progress";
    update.started_at = occurrence.started_at ?? new Date().toISOString();
    if (currentStatus === "failed") {
      update.retry_count = occurrence.retry_count + 1;
      update.failure_reason = null;
    }
  } else if (action === "complete") {
    if (terminalStatuses.has(currentStatus) || currentStatus === "failed") {
      return invalidRequest("This occurrence cannot be completed from its current status.");
    }
    if (
      task.requires_completion_evidence &&
      typeof body.evidence !== "string"
    ) {
      return invalidRequest("Completion evidence is required for this task.");
    }
    update.status = "completed";
    update.completed_at = new Date().toISOString();
    update.completion_evidence = typeof body.evidence === "string" ? body.evidence.trim() : "";
  } else if (action === "skip") {
    if (terminalStatuses.has(currentStatus) || currentStatus === "failed") {
      return invalidRequest("This occurrence cannot be skipped from its current status.");
    }
    if (!manager && !task.client_can_skip) {
      return NextResponse.json({ error: "This task does not allow skipping." }, { status: 403 });
    }
    if (!note) return invalidRequest("Provide a reason before skipping this occurrence.");
    update.status = "skipped";
    update.skipped_reason = note;
  } else if (action === "fail") {
    if (!manager || terminalStatuses.has(currentStatus)) {
      return NextResponse.json({ error: "This occurrence cannot be failed." }, { status: 403 });
    }
    if (!note) return invalidRequest("Provide a reason before marking this occurrence failed.");
    update.status = "failed";
    update.failure_reason = note;
  } else {
    if (!manager || currentStatus !== "failed") {
      return NextResponse.json({ error: "Only the Workspace Manager can retry a failed occurrence." }, { status: 403 });
    }
    update.status = "in_progress";
    update.started_at = new Date().toISOString();
    update.failure_reason = null;
    update.retry_count = occurrence.retry_count + 1;
  }

  const { data, error } = await admin
    .from("organisation_task_occurrences")
    .update(update)
    .eq("id", occurrence.id)
    .eq("organisation_id", membership.organisationId)
    .eq("version", body.expectedVersion)
    .eq("status", occurrence.status)
    .select(occurrenceSelect)
    .maybeSingle();
  if (error) return backendFailure();
  if (!data) {
    return NextResponse.json(
      { error: "The occurrence changed. Refresh and try again." },
      { status: 409 },
    );
  }

  return NextResponse.json({ occurrence: data, workspaceId: membership.organisationId });
}
