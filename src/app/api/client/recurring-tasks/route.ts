import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  backendFailure,
  isCalendarDate,
  isUuid,
  isValidTimeZone,
  readRequestBody,
} from "@/lib/clientWorkApi";
import { invalidRequest, requireSameOrigin } from "@/lib/admin/authorization";

export const dynamic = "force-dynamic";

const taskSelect =
  "id, organisation_id, name, description, linked_record_id, owner_responsible_person_id, priority, frequency, weekdays, day_of_month, recurrence_interval, recurrence_interval_unit, start_date, due_time, timezone, requires_completion_evidence, requires_consultant_review, client_visible, client_can_skip, status, version, created_by, updated_by, created_at, updated_at";
const frequencies = new Set([
  "once", "daily", "weekdays", "weekly", "monthly", "month_end",
  "quarterly", "annually", "custom",
]);
const priorities = new Set(["low", "medium", "high", "critical"]);
const intervalUnits = new Set(["day", "week", "month", "year"]);
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

type RecurringTaskInput = {
  name: string;
  description: string;
  linked_record_id: string | null;
  owner_responsible_person_id: string | null;
  priority: string;
  frequency: string;
  weekdays: number[];
  day_of_month: number | null;
  recurrence_interval: number | null;
  recurrence_interval_unit: string | null;
  start_date: string;
  due_time: string;
  timezone: string;
  requires_completion_evidence: boolean;
  requires_consultant_review: boolean;
  client_visible: boolean;
  client_can_skip: boolean;
};

function parseRecurringTaskInput(
  body: Record<string, unknown>,
): RecurringTaskInput | null {
  const recurrence = body.recurrence;
  if (!recurrence || typeof recurrence !== "object" || Array.isArray(recurrence)) {
    return null;
  }
  const rule = recurrence as Record<string, unknown>;
  const weekdays = rule.weekdays === undefined ? [] : rule.weekdays;
  const dayOfMonth = rule.dayOfMonth ?? null;
  const interval = rule.interval ?? null;
  const intervalUnit = rule.intervalUnit ?? null;
  const name = body.name;
  const description = body.description ?? "";
  const priority = body.priority ?? "medium";
  const dueTime = body.dueTime ?? "17:00";
  const timezone = body.timezone ?? "Africa/Johannesburg";
  const optionalId = (value: unknown) =>
    value === undefined || value === null || value === ""
      ? null
      : isUuid(value)
        ? value
        : false;

  const linkedRecordId = optionalId(body.linkedRecordId);
  const ownerId = optionalId(body.ownerId);

  if (
    typeof name !== "string" ||
    name.trim().length < 1 ||
    name.trim().length > 200 ||
    typeof description !== "string" ||
    description.length > 2000 ||
    typeof rule.frequency !== "string" ||
    !frequencies.has(rule.frequency) ||
    !Array.isArray(weekdays) ||
    weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6) ||
    new Set(weekdays).size !== weekdays.length ||
    weekdays.length > 7 ||
    (rule.frequency === "weekly" && weekdays.length === 0) ||
    (dayOfMonth !== null &&
      (!Number.isInteger(dayOfMonth) || Number(dayOfMonth) < 1 || Number(dayOfMonth) > 31)) ||
    (rule.frequency === "custom" &&
      (!Number.isInteger(interval) ||
        Number(interval) < 1 ||
        Number(interval) > 365 ||
        typeof intervalUnit !== "string" ||
        !intervalUnits.has(intervalUnit))) ||
    (rule.frequency !== "custom" &&
      (interval !== null || intervalUnit !== null)) ||
    !isCalendarDate(body.startDate) ||
    typeof dueTime !== "string" ||
    !timePattern.test(dueTime) ||
    !isValidTimeZone(timezone) ||
    !priorities.has(String(priority)) ||
    linkedRecordId === false ||
    ownerId === false ||
    (body.requiresCompletionEvidence !== undefined &&
      typeof body.requiresCompletionEvidence !== "boolean") ||
    (body.requiresConsultantReview !== undefined &&
      typeof body.requiresConsultantReview !== "boolean") ||
    (body.clientVisible !== undefined &&
      typeof body.clientVisible !== "boolean") ||
    (body.clientCanSkip !== undefined &&
      typeof body.clientCanSkip !== "boolean")
  ) {
    return null;
  }

  return {
    name: name.trim(),
    description: description.trim(),
    linked_record_id: linkedRecordId,
    owner_responsible_person_id: ownerId,
    priority: String(priority),
    frequency: rule.frequency,
    weekdays: weekdays as number[],
    day_of_month: dayOfMonth as number | null,
    recurrence_interval: interval as number | null,
    recurrence_interval_unit: intervalUnit as string | null,
    start_date: body.startDate,
    due_time: dueTime,
    timezone,
    requires_completion_evidence: body.requiresCompletionEvidence === true,
    requires_consultant_review: body.requiresConsultantReview === true,
    client_visible: body.clientVisible === true,
    client_can_skip: body.clientCanSkip === true,
  };
}

async function validateWorkspaceReferences(
  admin: NonNullable<ReturnType<typeof import("@/lib/supabase/admin").createAdminClient>>,
  organisationId: string,
  input: RecurringTaskInput,
) {
  if (input.owner_responsible_person_id) {
    const { data, error } = await admin
      .from("responsible_people")
      .select("id")
      .eq("organisation_id", organisationId)
      .eq("id", input.owner_responsible_person_id)
      .eq("active", true)
      .maybeSingle();
    if (error) return { response: backendFailure() };
    if (!data) return { response: invalidRequest("Choose an active person in this Workspace.") };
  }
  if (input.linked_record_id) {
    const { data, error } = await admin
      .from("organisation_records")
      .select("id")
      .eq("organisation_id", organisationId)
      .eq("id", input.linked_record_id)
      .maybeSingle();
    if (error) return { response: backendFailure() };
    if (!data) return { response: invalidRequest("Choose a record in this Workspace.") };
  }
  return {};
}

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;

  let query = admin
    .from("organisation_recurring_tasks")
    .select(taskSelect)
    .eq("organisation_id", membership.organisationId)
    .order("created_at", { ascending: false });

  if (membership.role === "client_user") {
    query = query.eq("client_visible", true);
  }

  const { data, error } = await query;
  if (error) return backendFailure();

  return NextResponse.json(
    { tasks: data ?? [], workspaceId: membership.organisationId },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  const body = await readRequestBody(request);
  if (!body) return invalidRequest("Enter a valid recurring task.");
  const input = parseRecurringTaskInput(body);
  if (!input) return invalidRequest("Enter valid recurring task details.");

  const authorization = await authorizeClientWork(request, body, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const { membership, access, admin } = authorization.context;

  const references = await validateWorkspaceReferences(
    admin,
    membership.organisationId,
    input,
  );
  if ("response" in references) return references.response;

  const { data, error } = await admin
    .from("organisation_recurring_tasks")
    .insert({
      ...input,
      organisation_id: membership.organisationId,
      created_by: access.userId,
      updated_by: access.userId,
    })
    .select(taskSelect)
    .maybeSingle();

  if (error || !data) return backendFailure();
  return NextResponse.json(
    { task: data, workspaceId: membership.organisationId },
    { status: 201 },
  );
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  const body = await readRequestBody(request);
  if (
    !body ||
    !isUuid(body.taskId) ||
    !Number.isInteger(body.expectedVersion) ||
    Number(body.expectedVersion) < 1
  ) {
    return invalidRequest("Choose a valid recurring task and version.");
  }

  const authorization = await authorizeClientWork(request, body, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const { membership, access, admin } = authorization.context;

  if (body.status !== undefined) {
    if (!["active", "paused", "cancelled", "archived"].includes(String(body.status))) {
      return invalidRequest("Choose a valid recurring task status.");
    }
    const { data, error } = await admin
      .from("organisation_recurring_tasks")
      .update({
        status: body.status,
        updated_by: access.userId,
        version: Number(body.expectedVersion) + 1,
      })
      .eq("id", body.taskId)
      .eq("organisation_id", membership.organisationId)
      .eq("version", body.expectedVersion)
      .select(taskSelect)
      .maybeSingle();

    if (error) return backendFailure();
    if (!data) return NextResponse.json({ error: "The task changed or is unavailable. Refresh and try again." }, { status: 409 });
    return NextResponse.json({ task: data, workspaceId: membership.organisationId });
  }

  const input = parseRecurringTaskInput(body);
  if (!input) return invalidRequest("Enter valid recurring task details.");

  const references = await validateWorkspaceReferences(
    admin,
    membership.organisationId,
    input,
  );
  if ("response" in references) return references.response;

  const { data, error } = await admin
    .from("organisation_recurring_tasks")
    .update({
      ...input,
      updated_by: access.userId,
      version: Number(body.expectedVersion) + 1,
    })
    .eq("id", body.taskId)
    .eq("organisation_id", membership.organisationId)
    .eq("version", body.expectedVersion)
    .select(taskSelect)
    .maybeSingle();

  if (error) return backendFailure();
  if (!data) return NextResponse.json({ error: "The task changed or is unavailable. Refresh and try again." }, { status: 409 });
  return NextResponse.json({ task: data, workspaceId: membership.organisationId });
}
