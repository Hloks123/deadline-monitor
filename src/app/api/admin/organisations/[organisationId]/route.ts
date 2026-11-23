import { NextResponse } from "next/server";
import { getWorkspaceUsage, validateWorkspaceLimitReduction } from "@/lib/workspaceCapacity";
import { prepareAdminAuditEvent, recordWorkspaceAdminAudit } from "@/lib/admin/audit";
import {
  adminServiceUnavailable,
  invalidRequest,
  readJson,
  requireSameOrigin,
  requirePlatformRole,
  safeBackendFailure,
} from "@/lib/admin/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const packages = new Set(["starter", "standard", "managed", "custom"]);
const statuses = new Set(["active", "pilot", "suspended"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidTimezone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const auth = await requirePlatformRole(["main_consultant", "administrator"]);
  if ("response" in auth) return auth.response;

  const { organisationId } = await context.params;
  if (!uuidPattern.test(organisationId)) {
    return invalidRequest("The organisation could not be found.");
  }

  const body = await readJson(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return invalidRequest("Enter valid organisation details.");
  }
  const input = body as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const registrationNumber =
    typeof input.registrationNumber === "string"
      ? input.registrationNumber.trim()
      : "";
  const servicePackage =
    typeof input.servicePackage === "string"
      ? input.servicePackage.toLowerCase()
      : "";
  const status = typeof input.status === "string" ? input.status.toLowerCase() : "";
  const timezone = typeof input.timezone === "string" ? input.timezone : "";
  const reminderChannel =
    typeof input.reminderChannel === "string"
      ? input.reminderChannel.toLowerCase()
      : "";
  const activeUserLimitInput = input.activeUserLimit;
  const activeUserLimit =
    activeUserLimitInput === null
      ? null
      : typeof activeUserLimitInput === "number" &&
          Number.isSafeInteger(activeUserLimitInput) &&
          activeUserLimitInput > 0
        ? activeUserLimitInput
        : undefined;

  if (
    !name ||
    name.length > 200 ||
    registrationNumber.length > 100 ||
    !packages.has(servicePackage) ||
    !statuses.has(status) ||
    !isValidTimezone(timezone) ||
    !["email", "phone", "whatsapp"].includes(reminderChannel) ||
    (Object.prototype.hasOwnProperty.call(input, "activeUserLimit") &&
      activeUserLimit === undefined)
  ) {
    return invalidRequest("Review the organisation details and try again.");
  }

  const admin = createAdminClient();
  if (!admin) return adminServiceUnavailable();
  const { data: existingOrganisation, error: existingOrganisationError } = await admin
    .from("organisations")
    .select("id, active_user_limit")
    .eq("id", organisationId)
    .maybeSingle();
  if (existingOrganisationError) return safeBackendFailure();
  if (!existingOrganisation) {
    return NextResponse.json({ error: "The organisation could not be found." }, {
      status: 404,
    });
  }
  const { data: existing, error: existingError } = await admin
    .from("organisations")
    .select("id, name");
  if (existingError) return safeBackendFailure();
  if (
    (existing ?? []).some(
      (organisation) =>
        organisation.id !== organisationId &&
        organisation.name.trim().toLocaleLowerCase() ===
          name.toLocaleLowerCase(),
    )
  ) {
    return NextResponse.json(
      { error: "An organisation with this name already exists." },
      { status: 409 },
    );
  }

  let proposedActiveUserLimit = existingOrganisation.active_user_limit;
  if (Object.prototype.hasOwnProperty.call(input, "activeUserLimit")) {
    proposedActiveUserLimit = activeUserLimit ?? existingOrganisation.active_user_limit;
  }
  if (Object.prototype.hasOwnProperty.call(input, "activeUserLimit")) {
    if (activeUserLimit === undefined) {
      return invalidRequest("Enter a positive active-user limit or choose Unlimited.");
    }
    const usage = await getWorkspaceUsage(auth.supabase, organisationId);
    if (!usage) {
      return NextResponse.json(
        { error: "Workspace usage could not be verified. The limit was not changed." },
        { status: 503 },
      );
    }
    const validation = validateWorkspaceLimitReduction(usage, activeUserLimit);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 409 });
    }
  }

  const { data, error } = await admin
    .from("organisations")
    .update({
      name,
      registration_number: registrationNumber || null,
      service_package: servicePackage,
      status,
      timezone,
      reminder_preferences: { preferredChannel: reminderChannel },
      active_user_limit: proposedActiveUserLimit,
    })
    .eq("id", organisationId)
    .select("id, name, registration_number, service_package, status, timezone, reminder_preferences, active_user_limit")
    .maybeSingle();
  if (error?.code === "23505") {
    return NextResponse.json(
      { error: "An organisation with this name already exists." },
      { status: 409 },
    );
  }
  if (error) return safeBackendFailure();
  if (!data) {
    return NextResponse.json({ error: "The organisation could not be found." }, {
      status: 404,
    });
  }

  if (existingOrganisation.active_user_limit !== data.active_user_limit) {
    const auditResult = await recordWorkspaceAdminAudit(auth.supabase, {
      action: existingOrganisation.active_user_limit === undefined
        ? "workspace.active_user_limit.created"
        : "workspace.active_user_limit.changed",
      actorId: auth.access.userId,
      organisationId,
      previousValue: {
        active_user_limit: existingOrganisation.active_user_limit ?? null,
      },
      newValue: { active_user_limit: data.active_user_limit ?? null },
    });
    if (!auditResult.ok) return safeBackendFailure();
  }

  const audit = prepareAdminAuditEvent(
    "organisation.updated",
    auth.access.userId,
    organisationId,
  );
  return NextResponse.json({
    organisation: data,
    audit: { prepared: true, persisted: false, event: audit },
  });
}
