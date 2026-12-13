import { NextResponse } from "next/server";
import {
  authorizeClientWork,
  backendFailure,
  isUuid,
  readRequestBody,
} from "@/lib/clientWorkApi";
import { invalidRequest, requireSameOrigin } from "@/lib/admin/authorization";

export const dynamic = "force-dynamic";

const templateSelect =
  "id, organisation_id, name, description, active, version, created_by, updated_by, created_at, updated_at";
const itemSelect =
  "id, organisation_id, template_id, position, title, responsible_person_id, target_date, target_time, client_can_skip, priority, created_at, updated_at";
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
const priorities = new Set(["High", "Medium", "Low"]);

function validItems(value: unknown): value is Array<Record<string, unknown>> {
  return Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 100 &&
    value.every((item, position) =>
      item !== null &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      Number.isInteger(item.position) &&
      item.position === position &&
      typeof item.title === "string" &&
      item.title.trim().length > 0 &&
      item.title.trim().length <= 500 &&
      (item.responsiblePersonId === undefined ||
        item.responsiblePersonId === null ||
        isUuid(item.responsiblePersonId)) &&
      (item.targetDate === undefined ||
        item.targetDate === null ||
        /^\d{4}-\d{2}-\d{2}$/.test(String(item.targetDate))) &&
      (item.targetTime === undefined ||
        item.targetTime === null ||
        (typeof item.targetTime === "string" && timePattern.test(item.targetTime))) &&
      (item.clientCanSkip === undefined || typeof item.clientCanSkip === "boolean") &&
      (item.priority === undefined || priorities.has(String(item.priority)))
    );
}

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;

  let query = admin
    .from("organisation_checklist_templates")
    .select(templateSelect)
    .eq("organisation_id", membership.organisationId)
    .order("name", { ascending: true });
  if (membership.role === "client_user") query = query.eq("active", true);

  const { data: templates, error } = await query;
  if (error) return backendFailure();

  const ids = (templates ?? []).map(({ id }) => id);
  if (ids.length === 0) {
    return NextResponse.json(
      { templates: [], workspaceId: membership.organisationId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data: items, error: itemError } = await admin
    .from("organisation_checklist_template_items")
    .select(itemSelect)
    .eq("organisation_id", membership.organisationId)
    .in("template_id", ids)
    .order("position", { ascending: true });
  if (itemError) return backendFailure();

  const itemsByTemplate = new Map<string, typeof items>();
  for (const item of items ?? []) {
    const current = itemsByTemplate.get(item.template_id) ?? [];
    current.push(item);
    itemsByTemplate.set(item.template_id, current);
  }

  return NextResponse.json(
    {
      templates: (templates ?? []).map((template) => ({
        ...template,
        items: itemsByTemplate.get(template.id) ?? [],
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
    typeof body.name !== "string" ||
    body.name.trim().length < 1 ||
    body.name.trim().length > 160 ||
    (body.description !== undefined &&
      (typeof body.description !== "string" || body.description.length > 2000)) ||
    !validItems(body.items)
  ) {
    return invalidRequest("Enter a template name and valid checklist items.");
  }

  const authorization = await authorizeClientWork(request, body, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const { membership, access, admin } = authorization.context;

  const templateItems = body.items.map((item, position) => ({
    position,
    title: String(item.title).trim(),
    responsible_person_id: item.responsiblePersonId ?? null,
    target_date: item.targetDate ?? null,
    target_time: item.targetTime ?? null,
    client_can_skip: item.clientCanSkip === true,
    priority: item.priority ?? "Medium",
  }));
  const { data: templateId, error } = await admin.rpc(
    "create_organisation_checklist_template",
    {
      target_organisation_id: membership.organisationId,
      actor_id: access.userId,
      template_name: body.name.trim(),
      template_description: typeof body.description === "string"
        ? body.description.trim()
        : "",
      template_items: templateItems,
    },
  );
  if (error || !isUuid(templateId)) return backendFailure();

  const { data: template, error: readError } = await admin
    .from("organisation_checklist_templates")
    .select(templateSelect)
    .eq("id", templateId)
    .eq("organisation_id", membership.organisationId)
    .maybeSingle();
  if (readError || !template) return backendFailure();

  const { data: items, error: itemError } = await admin
    .from("organisation_checklist_template_items")
    .select(itemSelect)
    .eq("organisation_id", membership.organisationId)
    .eq("template_id", templateId)
    .order("position", { ascending: true });
  if (itemError) return backendFailure();

  return NextResponse.json(
    { template: { ...template, items: items ?? [] }, workspaceId: membership.organisationId },
    { status: 201 },
  );
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readRequestBody(request);
  if (
    !body ||
    !isUuid(body.templateId) ||
    !Number.isInteger(body.expectedVersion) ||
    Number(body.expectedVersion) < 1 ||
    (body.name !== undefined &&
      (typeof body.name !== "string" ||
        body.name.trim().length < 1 ||
        body.name.trim().length > 160)) ||
    (body.description !== undefined &&
      (typeof body.description !== "string" || body.description.length > 2000)) ||
    (body.active !== undefined && typeof body.active !== "boolean") ||
    (body.name === undefined &&
      body.description === undefined &&
      body.active === undefined)
  ) {
    return invalidRequest("Enter valid checklist template changes.");
  }

  const authorization = await authorizeClientWork(request, body, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const { membership, access, admin } = authorization.context;

  const update: Record<string, unknown> = {
    updated_by: access.userId,
    version: Number(body.expectedVersion) + 1,
  };
  if (typeof body.name === "string") update.name = body.name.trim();
  if (typeof body.description === "string") update.description = body.description.trim();
  if (typeof body.active === "boolean") update.active = body.active;

  const { data, error } = await admin
    .from("organisation_checklist_templates")
    .update(update)
    .eq("id", body.templateId)
    .eq("organisation_id", membership.organisationId)
    .eq("version", body.expectedVersion)
    .select(templateSelect)
    .maybeSingle();
  if (error) return backendFailure();
  if (!data) {
    return NextResponse.json(
      { error: "The template changed or is unavailable. Refresh and try again." },
      { status: 409 },
    );
  }

  return NextResponse.json({ template: data, workspaceId: membership.organisationId });
}
