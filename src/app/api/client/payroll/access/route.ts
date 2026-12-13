import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeClientWork, isUuid } from "@/lib/clientWorkApi";
import { authorizeCompanyPayrollWorkspace } from "@/lib/payslipServer";

export const dynamic = "force-dynamic";
const enabled =
  process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";

export async function GET(request: Request) {
  if (!enabled) return unavailable();
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const companyError = await authorizeCompanyPayrollWorkspace(authorization.context);
  if (companyError) return companyError;
  const { membership, admin, access } = authorization.context;
  const { data: current, error: currentError } = await admin
    .from("organisation_memberships")
    .select("payroll_access")
    .eq("organisation_id", membership.organisationId)
    .eq("user_id", access.userId)
    .eq("active", true)
    .maybeSingle();
  if (currentError) {
    return NextResponse.json({ error: "Payroll permission could not be loaded." }, { status: 503 });
  }
  if (membership.role !== "client_administrator") {
    return NextResponse.json({
      members: [],
      allowed: current?.payroll_access === true,
      canManage: false,
    }, { headers: { "Cache-Control": "no-store" } });
  }
  const { data, error } = await admin
    .from("organisation_memberships")
    .select("user_id,role,payroll_access,profiles(display_name,email)")
    .eq("organisation_id", membership.organisationId)
    .eq("active", true)
    .in("role", ["client_administrator", "client_user"])
    .order("created_at", { ascending: true });
  if (error || !data) {
    return NextResponse.json({ error: "Payroll access could not be loaded." }, { status: 500 });
  }
  return NextResponse.json({
    allowed: current?.payroll_access === true,
    canManage: true,
    members: data.map((row) => {
      const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
      return {
        userId: row.user_id,
        role: row.role,
        enabled: row.payroll_access === true,
        name: isRecord(profile) && typeof profile.display_name === "string"
          ? profile.display_name
          : "",
      };
    }),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request) {
  if (!enabled) return unavailable();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const authorization = await authorizeClientWork(request, undefined, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const companyError = await authorizeCompanyPayrollWorkspace(authorization.context);
  if (companyError) return companyError;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid payroll access request." }, { status: 400 });
  }
  if (!isRecord(body) || !isUuid(body.userId) || typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "Select a valid Workspace user and permission." }, { status: 400 });
  }
  const { membership, admin } = authorization.context;
  const { data: target, error: loadError } = await admin
    .from("organisation_memberships")
    .select("id")
    .eq("organisation_id", membership.organisationId)
    .eq("user_id", body.userId)
    .eq("active", true)
    .in("role", ["client_administrator", "client_user"])
    .maybeSingle();
  if (loadError || !target) {
    return NextResponse.json({ error: "User is not an active member of this Workspace." }, { status: 404 });
  }
  const { error } = await admin
    .from("organisation_memberships")
    .update({ payroll_access: body.enabled })
    .eq("id", target.id)
    .eq("organisation_id", membership.organisationId);
  if (error) {
    return NextResponse.json({ error: "Payroll access could not be updated." }, { status: 500 });
  }
  return NextResponse.json({ userId: body.userId, enabled: body.enabled });
}

function unavailable() {
  return NextResponse.json(
    { error: "Payroll tools are not enabled for this environment." },
    { status: 503 },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
