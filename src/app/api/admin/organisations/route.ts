import { NextResponse } from "next/server";
import { prepareAdminAuditEvent } from "@/lib/admin/audit";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import {
  adminServiceUnavailable,
  invalidRequest,
  readJson,
  requireSameOrigin,
  requirePlatformRole,
  safeBackendFailure,
} from "@/lib/admin/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const packages = new Set(["starter", "standard", "managed", "custom"]);
const statuses = new Set(["active", "pilot", "suspended"]);

function isValidTimezone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const access = await getWorkspaceAccess(supabase);
  if (
    access.status !== "authorized" ||
    (!access.platformRoles.includes("main_consultant") &&
      !access.platformRoles.includes("administrator") &&
      !access.memberships.some(({ role }) => role === "assistant_consultant"))
  ) {
    return NextResponse.json(
      { error: "You are not authorised to view organisations." },
      { status: access.status === "unauthenticated" ? 401 : 403 },
    );
  }

  const includeInactive =
    new URL(request.url).searchParams.get("includeInactive") === "true";
  const canManageOrganisations =
    access.platformRoles.includes("main_consultant") ||
    access.platformRoles.includes("administrator");

  if (includeInactive && !canManageOrganisations) {
    return NextResponse.json(
      { error: "You are not authorised to view inactive organisations." },
      { status: 403 },
    );
  }

  if (canManageOrganisations) {
    const admin = createAdminClient();
    if (!admin) return adminServiceUnavailable();
    let query = admin
      .from("organisations")
      .select("id, name, registration_number, service_package, status, timezone, reminder_preferences, active_user_limit")
      .order("name");
    if (!includeInactive) query = query.eq("status", "active");
    const { data, error } = await query;
    if (error) return safeBackendFailure();
    const organisations = data ?? [];
    const organisationIds = organisations.map(({ id }) => id);
    const usageEntries = await Promise.all(
      organisations.map(async (organisation) => {
        const usageResult = await supabase.rpc("get_workspace_usage", {
          target_organisation_id: organisation.id,
        });
        if (usageResult.error || !usageResult.data || typeof usageResult.data !== "object") {
          return [organisation.id, null] as const;
        }
        const value = usageResult.data as Record<string, unknown>;
        if (
          typeof value.activeUsers !== "number" ||
          !(value.limit === null ||
            (typeof value.limit === "number" &&
              Number.isSafeInteger(value.limit) &&
              value.limit > 0)) ||
          typeof value.unlimited !== "boolean" ||
          !(value.remaining === null || typeof value.remaining === "number") ||
          typeof value.overLimit !== "boolean"
        ) {
          return [organisation.id, null] as const;
        }
        return [organisation.id, {
          activeUsers: value.activeUsers,
          limit: value.limit,
          unlimited: value.unlimited,
          remaining: value.remaining as number | null,
          overLimit: value.overLimit,
        }] as const;
      }),
    );
    const usageByOrganisation = new Map(usageEntries);
    const { data: contacts, error: contactsError } = organisationIds.length
      ? await admin
          .from("organisation_contacts")
          .select("id, organisation_id, name, email, phone, role_title, authorised, primary_contact")
          .in("organisation_id", organisationIds)
          .eq("active", true)
      : { data: [], error: null };
    if (contactsError) return safeBackendFailure();
    const contactsByOrganisation = new Map<string, typeof contacts>();
    for (const contact of contacts ?? []) {
      const current = contactsByOrganisation.get(contact.organisation_id) ?? [];
      current.push(contact);
      contactsByOrganisation.set(contact.organisation_id, current);
    }
    return NextResponse.json({ organisations: organisations.map((organisation) => ({
      ...organisation,
      contacts: contactsByOrganisation.get(organisation.id) ?? [],
      usage: usageByOrganisation.get(organisation.id) ?? null,
    })) }, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  const { data, error } = await supabase
    .from("organisations")
    .select("id, name, registration_number, service_package, status, timezone, reminder_preferences, active_user_limit, created_at, updated_at")
    .eq("status", "active")
    .order("name");
  if (error) return safeBackendFailure();

  const organisationIds = (data ?? []).map(({ id }) => id);
  const { data: contacts, error: contactsError } = organisationIds.length
    ? await supabase
        .from("organisation_contacts")
        .select("id, organisation_id, name, email, phone, role_title, authorised, primary_contact")
        .in("organisation_id", organisationIds)
        .eq("active", true)
    : { data: [], error: null };
  if (contactsError) return safeBackendFailure();
  const contactsByOrganisation = new Map<string, typeof contacts>();
  for (const contact of contacts ?? []) {
    const current = contactsByOrganisation.get(contact.organisation_id) ?? [];
    current.push(contact);
    contactsByOrganisation.set(contact.organisation_id, current);
  }

  return NextResponse.json({ organisations: (data ?? []).map((organisation) => ({
    ...organisation,
    contacts: contactsByOrganisation.get(organisation.id) ?? [],
  })) }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const auth = await requirePlatformRole(["main_consultant", "administrator"]);
  if ("response" in auth) return auth.response;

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
  const firstManagerId =
    typeof input.firstManagerId === "string"
      ? input.firstManagerId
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
    activeUserLimit === undefined ||
    firstManagerId === ""
  ) {
    return invalidRequest("Review the organisation details and try again.");
  }

  const admin = createAdminClient();
  if (!admin) return adminServiceUnavailable();

  const { data, error } = await auth.supabase.rpc(
    "create_workspace_with_first_manager",
    {
      target_actor_id: auth.access.userId,
      target_name: name,
      target_registration_number: registrationNumber || null,
      target_service_package: servicePackage,
      target_status: status,
      target_timezone: timezone,
      target_reminder_preferences: { preferredChannel: reminderChannel },
      target_active_user_limit: activeUserLimit,
      target_first_manager_id: firstManagerId,
    },
  );
  if (error) {
    if (error.code === "23505") {
      return NextResponse.json(
        { error: "An organisation with this name already exists." },
        { status: 409 },
      );
    }
    return safeBackendFailure();
  }

  if (!data || typeof data !== "object") return safeBackendFailure();
  const result = data as Record<string, unknown>;
  const organisation = result.organisation;
  if (!organisation || typeof organisation !== "object") {
    return safeBackendFailure();
  }
  const audit = prepareAdminAuditEvent(
    "organisation.created",
    auth.access.userId,
    String((organisation as Record<string, unknown>).id ?? ""),
  );
  return NextResponse.json(
    { organisation, firstManagerMembership: result.firstManagerMembership, audit: { prepared: true, persisted: true, event: audit } },
    { status: 201 },
  );
}
