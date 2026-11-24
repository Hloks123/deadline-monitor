import { NextResponse } from "next/server";
import { safeBackendFailure } from "@/lib/admin/authorization";
import { buildOperationalWorkspaces } from "@/lib/operationalWorkspaces";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const recognisedMembershipRoles = [
  "assistant_consultant",
  "client_administrator",
  "client_user",
];
const operationalRoles = ["client_administrator", "client_user"];

export async function GET() {
  const supabase = await createClient();
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError) {
    if (authError.name === "AuthSessionMissingError") {
      return NextResponse.json({ error: "Sign in to view your Workspaces." }, { status: 401 });
    }
    return safeBackendFailure();
  }
  const user = authData.user;
  if (!user) {
    return NextResponse.json({ error: "Sign in to view your Workspaces." }, { status: 401 });
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("active")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) return safeBackendFailure();
  if (!profile?.active) {
    return NextResponse.json(
      { error: "Your account is not active.", workspaces: [] },
      { status: 403 },
    );
  }

  const { data: memberships, error: membershipsError } = await supabase
    .from("organisation_memberships")
    .select("user_id, organisation_id, role, active")
    .eq("user_id", user.id)
    .eq("active", true)
    .in("role", recognisedMembershipRoles);
  if (membershipsError) return safeBackendFailure();

  const organisationIds = [
    ...new Set((memberships ?? []).map(({ organisation_id }) => organisation_id)),
  ];
  const { data: organisations, error: organisationsError } = organisationIds.length
    ? await supabase
        .from("organisations")
        .select("id, name, status")
        .in("id", organisationIds)
        .eq("status", "active")
    : { data: [], error: null };
  if (organisationsError) return safeBackendFailure();

  const candidateMemberships = (memberships ?? []).filter((membership) =>
    operationalRoles.includes(membership.role),
  );
  let platformAuthority: boolean | null = null;
  if (candidateMemberships.length === 1) {
    const { data: platformRoles, error: platformRolesError } = await supabase.rpc(
      "get_current_platform_roles",
    );
    if (platformRolesError || !Array.isArray(platformRoles)) {
      return safeBackendFailure();
    }
    platformAuthority = platformRoles.length > 0;
  }

  const workspaces = buildOperationalWorkspaces({
    userId: user.id,
    profileActive: profile.active,
    memberships: memberships ?? [],
    organisations: organisations ?? [],
    platformAuthority,
  });

  return NextResponse.json(
    { workspaces },
    { headers: { "Cache-Control": "no-store" } },
  );
}
