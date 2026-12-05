import { NextResponse } from "next/server";
import {
  adminServiceUnavailable,
  invalidRequest,
  isRecord,
  readJson,
  requireSameOrigin,
  safeBackendFailure,
} from "@/lib/admin/authorization";
import { recordWorkspaceAdminAudit } from "@/lib/admin/audit";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceUsage } from "@/lib/workspaceCapacity";

export const dynamic = "force-dynamic";

async function getSeniorManagerContext(request: Request) {
  const supabase = await createClient();
  const access = await getWorkspaceAccess(supabase);
  if (access.status !== "authorized") {
    return {
      response: NextResponse.json(
        { error: "Sign in with an active client account to continue." },
        { status: access.status === "unauthenticated" ? 401 : 403 },
      ),
    };
  }
  const clientMemberships = access.memberships.filter(
    ({ role }) => role === "client_administrator" || role === "client_user",
  );
  const requestedId = new URL(request.url).searchParams.get("workspace")?.trim() ?? "";
  const selected = requestedId
    ? clientMemberships.find(({ organisationId }) => organisationId === requestedId)
    : clientMemberships.length === 1 ? clientMemberships[0] : undefined;
  if (
    access.memberships.some(({ role }) => role === "assistant_consultant") ||
    !selected ||
    selected.role !== "client_administrator"
  ) {
    return {
      response: NextResponse.json(
        { error: "Only an active Workspace Manager can access Team / Access." },
        { status: 403 },
      ),
    };
  }
  const { data: organisation, error } = await supabase.from("organisations")
    .select("id").eq("id", selected.organisationId).eq("status", "active").maybeSingle();
  if (error) return { response: safeBackendFailure() };
  if (!organisation) {
    return {
      response: NextResponse.json(
        { error: "Only an active Workspace Manager can access Team / Access." },
        { status: 403 },
      ),
    };
  }
  return { access, membership: selected, supabase };
}

export async function GET(request: Request) {
  const context = await getSeniorManagerContext(request);
  if ("response" in context) return context.response;
  const admin = createAdminClient();
  if (!admin) return adminServiceUnavailable();

  const { data: memberships, error: membershipsError } = await admin
    .from("organisation_memberships")
    .select("user_id, role, active, is_primary, job_title, created_at")
    .eq("organisation_id", context.membership.organisationId)
    .in("role", ["client_administrator", "client_user"])
    .order("created_at");
  if (membershipsError) return safeBackendFailure();
  const userIds = [...new Set((memberships ?? []).map(({ user_id }) => user_id))];
  const { data: profiles, error: profilesError } = userIds.length
    ? await admin
        .from("profiles")
        .select("id, display_name, email, active")
        .in("id", userIds)
    : { data: [], error: null };
  if (profilesError) return safeBackendFailure();
  const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
  const members = (memberships ?? []).flatMap((membership) => {
    const profile = profileById.get(membership.user_id);
    if (!profile) return [];
    return [{
      id: profile.id,
      name: profile.display_name,
      email: profile.email ?? "",
      active: membership.active && profile.active,
      isSeniorManager: membership.is_primary,
      jobTitle: membership.job_title,
      role: membership.role,
    }];
  });
  const search = new URL(request.url).searchParams.get("search")?.trim() ?? "";
  let searchResults: Array<{ id: string; name: string; email: string }> = [];
  if (search) {
    const { data: activeProfiles, error: searchError } = await admin
      .from("profiles")
      .select("id, display_name, email, active")
      .eq("active", true);
    if (searchError) return safeBackendFailure();
    const normalizedSearch = search.toLocaleLowerCase();
    searchResults = (activeProfiles ?? []).flatMap((profile) => {
      const name = profile.display_name || "";
      const email = profile.email || "";
      if (
        !name.toLocaleLowerCase().includes(normalizedSearch) &&
        !email.toLocaleLowerCase().includes(normalizedSearch)
      ) {
        return [];
      }
      return [{ id: profile.id, name, email }];
    }).slice(0, 25);
  }
  const usage = await getWorkspaceUsage(
    context.supabase,
    context.membership.organisationId,
  );
  return NextResponse.json(
    { members, searchResults, usage },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readJson(request);
  if (
    !isRecord(body) ||
    typeof body.userId !== "string" ||
    typeof body.role !== "string" ||
    !["client_administrator", "client_user"].includes(body.role)
  ) {
    return invalidRequest("Choose an existing active user and Workspace role.");
  }

  const context = await getSeniorManagerContext(request);
  if ("response" in context) return context.response;
  const admin = createAdminClient();
  if (!admin) return adminServiceUnavailable();

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id, display_name, email, active")
    .eq("id", body.userId)
    .maybeSingle();
  if (profileError) return safeBackendFailure();
  if (!profile) {
    return NextResponse.json(
      { error: "The selected user could not be found." },
      { status: 404 },
    );
  }
  if (!profile.active) {
    return NextResponse.json(
      { error: "Inactive users cannot be assigned Workspace access." },
      { status: 409 },
    );
  }

  const { data: existingMembership, error: membershipError } = await admin
    .from("organisation_memberships")
    .select("id, role, active")
    .eq("organisation_id", context.membership.organisationId)
    .eq("user_id", body.userId)
    .maybeSingle();
  if (membershipError) return safeBackendFailure();
  if (existingMembership?.active) {
    return NextResponse.json(
      { error: "This user already has access to this Workspace." },
      { status: 409 },
    );
  }
  if (existingMembership && !existingMembership.active) {
    return NextResponse.json(
      { error: "This user has inactive historical access. Reactivation is not available here." },
      { status: 409 },
    );
  }

  const usage = await getWorkspaceUsage(
    context.supabase,
    context.membership.organisationId,
  );
  if (!usage) {
    return NextResponse.json(
      { error: "Workspace usage could not be verified. The user was not added." },
      { status: 503 },
    );
  }
  if (
    usage.limit !== null &&
    usage.activeUsers >= usage.limit
  ) {
    return NextResponse.json(
      {
        error: `This Workspace has reached its user limit of ${usage.limit} active users. An Administrator must increase the limit before another user can be added.`,
      },
      { status: 409 },
    );
  }

  const { data: insertedMembership, error: insertError } = await admin
    .from("organisation_memberships")
    .insert({
      organisation_id: context.membership.organisationId,
      user_id: body.userId,
      role: body.role,
      active: true,
    })
    .select("id, role, active")
    .maybeSingle();
  if (insertError) return safeBackendFailure();
  if (!insertedMembership) {
    return safeBackendFailure();
  }

  const auditResult = await recordWorkspaceAdminAudit(context.supabase, {
    action: "workspace.membership.added",
    actorId: context.access.userId,
    affectedUserId: body.userId,
    organisationId: context.membership.organisationId,
    membershipId: insertedMembership.id,
    previousValue: null,
    newValue: {
      role: body.role,
      active: true,
    },
  });
  if (!auditResult.ok) return safeBackendFailure();

  return NextResponse.json(
    {
      status: "added",
      member: {
        id: profile.id,
        name: profile.display_name,
        email: profile.email || "",
        role: insertedMembership.role,
        active: insertedMembership.active,
      },
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readJson(request);
  if (
    !isRecord(body) ||
    typeof body.userId !== "string" ||
    (typeof body.role !== "string" &&
      typeof body.active !== "boolean")
  ) {
    return invalidRequest("Choose a valid Workspace member change.");
  }
  if (
    typeof body.role === "string" &&
    !["client_administrator", "client_user"].includes(body.role)
  ) {
    return invalidRequest("Choose Workspace Manager or Workspace Member.");
  }

  const context = await getSeniorManagerContext(request);
  if ("response" in context) return context.response;
  const admin = createAdminClient();
  if (!admin) return adminServiceUnavailable();

  const { data: membership, error: membershipError } = await admin
    .from("organisation_memberships")
    .select("id, user_id, role, active")
    .eq("organisation_id", context.membership.organisationId)
    .eq("user_id", body.userId)
    .maybeSingle();
  if (membershipError) return safeBackendFailure();
  if (!membership) {
    return NextResponse.json(
      { error: "This active Workspace membership could not be found." },
      { status: 404 },
    );
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id, active")
    .eq("id", body.userId)
    .maybeSingle();
  if (profileError) return safeBackendFailure();
  if (!profile?.active) {
    return NextResponse.json(
      { error: "This Workspace member account is inactive." },
      { status: 409 },
    );
  }

  const newRole =
    typeof body.role === "string" ? body.role : membership.role;
  const removing =
    typeof body.active === "boolean" && body.active === false;
  const reactivating =
    typeof body.active === "boolean" && body.active === true;

  if (reactivating) {
    const usage = await getWorkspaceUsage(
      context.supabase,
      context.membership.organisationId,
    );
    if (!usage) {
      return NextResponse.json(
        { error: "Workspace usage could not be verified. The membership was not reactivated." },
        { status: 503 },
      );
    }
    if (usage.limit !== null && usage.activeUsers >= usage.limit) {
      return NextResponse.json(
        {
          error: `This Workspace has reached its user limit of ${usage.limit} active users. An Administrator must increase the limit before another user can be reactivated.`,
        },
        { status: 409 },
      );
    }

    const { error: reactivateError } = await admin
      .from("organisation_memberships")
      .update({ active: true })
      .eq("id", membership.id)
      .eq("organisation_id", context.membership.organisationId)
      .eq("active", false);
    if (reactivateError) return safeBackendFailure();

    const auditResult = await recordWorkspaceAdminAudit(context.supabase, {
      action: "workspace.membership.reactivated",
      actorId: context.access.userId,
      affectedUserId: body.userId,
      organisationId: context.membership.organisationId,
      membershipId: membership.id,
      previousValue: { role: membership.role, active: false },
      newValue: { role: membership.role, active: true },
    });
    if (!auditResult.ok) return safeBackendFailure();
    return NextResponse.json({ status: "reactivated" });
  }

  if (
    membership.role === "client_administrator" &&
    (newRole === "client_user" || removing)
  ) {
    const { data: remainingCount, error: countError } = await admin.rpc(
      "count_active_workspace_managers",
      {
        target_organisation_id: context.membership.organisationId,
        excluded_user_id: body.userId,
      },
    );
    if (countError) return safeBackendFailure();
    if (typeof remainingCount !== "number" || remainingCount < 1) {
      return NextResponse.json(
        {
          error:
            "At least one active Workspace Manager must remain. Appoint another Manager before removing or changing this Manager.",
        },
        { status: 409 },
      );
    }
  }

  if (removing) {
    const { error: removeError } = await admin
      .from("organisation_memberships")
      .update({ active: false })
      .eq("id", membership.id)
      .eq("organisation_id", context.membership.organisationId)
      .eq("active", true);
    if (removeError) return safeBackendFailure();

    const auditResult = await recordWorkspaceAdminAudit(context.supabase, {
      action: "workspace.membership.removed",
      actorId: context.access.userId,
      affectedUserId: body.userId,
      organisationId: context.membership.organisationId,
      membershipId: membership.id,
      previousValue: { role: membership.role, active: true },
      newValue: { role: membership.role, active: false },
    });
    if (!auditResult.ok) return safeBackendFailure();
    return NextResponse.json({ status: "removed" });
  }

  if (newRole === membership.role) {
    return NextResponse.json({ status: "unchanged" });
  }

  const { error: roleError } = await admin
    .from("organisation_memberships")
    .update({ role: newRole })
    .eq("id", membership.id)
    .eq("organisation_id", context.membership.organisationId)
    .eq("active", true);
  if (roleError) return safeBackendFailure();

  const auditResult = await recordWorkspaceAdminAudit(context.supabase, {
    action: "workspace.membership.role_changed",
    actorId: context.access.userId,
    affectedUserId: body.userId,
    organisationId: context.membership.organisationId,
    membershipId: membership.id,
    previousValue: { role: membership.role },
    newValue: { role: newRole },
  });
  if (!auditResult.ok) return safeBackendFailure();

  return NextResponse.json({ status: "role_changed" });
}
