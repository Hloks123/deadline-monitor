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

function isMissingTable(error: unknown) {
  return isRecord(error) && (error.code === "42P01" || error.code === "PGRST205");
}

function queryFailure(source: string, error: unknown) {
  const code = isRecord(error) && typeof error.code === "string" && /^[A-Z0-9]{5}$/.test(error.code)
    ? error.code
    : "unknown";
  console.error("Team / Access data source failed", { source, code });
  return NextResponse.json(
    {
      error: `Team / Access could not be loaded (${source}/${code}).`,
      diagnostic: { source, code },
    },
    { status: 503 },
  );
}

function siteUrl() {
  const value = process.env.NEXT_PUBLIC_SITE_URL;
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.hostname !== "localhost") return null;
    return url.origin;
  } catch {
    return null;
  }
}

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
  if (error) return { response: queryFailure("selected Workspace", error) };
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

async function getTeamReadContext(request: Request) {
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
  const memberships = access.memberships.filter(
    ({ role }) => role === "client_administrator" || role === "client_user",
  );
  const requestedId = new URL(request.url).searchParams.get("workspace")?.trim() ?? "";
  const selected = requestedId
    ? memberships.find(({ organisationId }) => organisationId === requestedId)
    : memberships.length === 1
      ? memberships[0]
      : undefined;
  if (!selected) {
    return {
      response: NextResponse.json(
        { error: "You are not authorised to access this Workspace." },
        { status: 403 },
      ),
    };
  }
  const { data: organisation, error } = await supabase
    .from("organisations")
    .select("id, workspace_type")
    .eq("id", selected.organisationId)
    .eq("status", "active")
    .maybeSingle();
  if (error) return { response: queryFailure("selected Workspace", error) };
  if (!organisation) {
    return {
      response: NextResponse.json(
        { error: "The selected Workspace is unavailable." },
        { status: 403 },
      ),
    };
  }
  return {
    access,
    membership: selected,
    organisation,
    supabase,
  };
}

export async function GET(request: Request) {
  const context = await getTeamReadContext(request);
  if ("response" in context) return context.response;
  const admin = createAdminClient();
  if (!admin) return adminServiceUnavailable();

  const { data: memberships, error: membershipsError } = await admin
    .from("organisation_memberships")
    .select("user_id, role, active, is_primary, job_title, created_at")
    .eq("organisation_id", context.membership.organisationId)
    .in("role", ["client_administrator", "client_user"])
    .order("created_at");
  if (membershipsError) return queryFailure("Workspace memberships", membershipsError);
  const userIds = [...new Set((memberships ?? []).map(({ user_id }) => user_id))];
  const { data: profiles, error: profilesError } = userIds.length
    ? await admin
        .from("profiles")
        .select("id, display_name, email, active")
        .in("id", userIds)
    : { data: [], error: null };
  if (profilesError) return queryFailure("member profiles", profilesError);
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
  const canManage = context.membership.role === "client_administrator";
  if (canManage && search.length >= 2) {
    if (search.length > 80 || !/^[\p{L}\p{N}@.+ _'-]+$/u.test(search)) {
      return invalidRequest("Enter at least two valid search characters.");
    }
    const { data: activeProfiles, error: searchError } = await admin
      .from("profiles")
      .select("id, display_name, email, active")
      .eq("active", true)
      .or(`display_name.ilike.%${search}%,email.ilike.%${search}%`)
      .neq("id", context.access.userId)
      .limit(25);
    if (searchError) return queryFailure("user search", searchError);
    searchResults = (activeProfiles ?? []).map((profile) => ({
      id: profile.id,
      name: profile.display_name || "",
      email: profile.email || "",
    }));
  }
  let usageDiagnostic: { source: string; code: string } | null = null;
  const usage = canManage
    ? await getWorkspaceUsage(
        context.supabase,
        context.membership.organisationId,
        (diagnostic) => { usageDiagnostic = diagnostic; },
      )
    : null;
  let pending: Array<{
    id: string;
    email: string;
    name: string;
    role: string;
    createdAt: string;
  }> = [];
  let pendingInvitationsReady = true;
  if (canManage) {
    const { data: pendingInvitations, error: invitationsError } = await admin
      .from("workspace_invitations")
      .select("id, invited_user_id, role, status, created_at")
      .eq("organisation_id", context.membership.organisationId)
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    if (invitationsError) {
      if (!isMissingTable(invitationsError)) return queryFailure("pending invitations", invitationsError);
      pendingInvitationsReady = false;
    } else {
      const invitedIds = [
        ...new Set((pendingInvitations ?? []).map(({ invited_user_id }) => invited_user_id)),
      ];
      const { data: invitedProfiles, error: invitedProfilesError } = invitedIds.length
        ? await admin
            .from("profiles")
            .select("id, display_name, email")
            .in("id", invitedIds)
        : { data: [], error: null };
      if (invitedProfilesError) return queryFailure("invited user profiles", invitedProfilesError);
      const invitedProfileById = new Map(
        (invitedProfiles ?? []).map((profile) => [profile.id, profile]),
      );
      pending = (pendingInvitations ?? []).flatMap((invitation) => {
        const profile = invitedProfileById.get(invitation.invited_user_id);
        if (!profile) return [];
        return [{
          id: invitation.id,
          email: profile.email ?? "",
          name: profile.display_name,
          role: invitation.role,
          createdAt: invitation.created_at,
        }];
      });
    }
  }
  return NextResponse.json(
    { members, searchResults, usage, usageDiagnostic, pendingInvitations: pending, pendingInvitationsReady, canManage },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readJson(request);
  if (
    isRecord(body) &&
    typeof body.email === "string" &&
    typeof body.role === "string" &&
    ["client_administrator", "client_user"].includes(body.role)
  ) {
    const email = body.email.trim().toLocaleLowerCase();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
      return invalidRequest("Enter a valid email address.");
    }
    if (name.length > 120) {
      return invalidRequest("Full name must be 120 characters or fewer.");
    }
    const context = await getSeniorManagerContext(request);
    if ("response" in context) return context.response;
    const admin = createAdminClient();
    if (!admin) return adminServiceUnavailable();
    const usage = await getWorkspaceUsage(
      context.supabase,
      context.membership.organisationId,
    );
    if (!usage) {
      return NextResponse.json(
        { error: "Workspace capacity could not be verified. No Workspace invitation was created." },
        { status: 503 },
      );
    }
    const { count: pendingCount, error: pendingCountError } = await admin
      .from("workspace_invitations")
      .select("id", { count: "exact", head: true })
      .eq("organisation_id", context.membership.organisationId)
      .eq("status", "pending");
    if (pendingCountError) return safeBackendFailure();
    if (
      usage.limit !== null &&
      usage.activeUsers + (pendingCount ?? 0) >= usage.limit
    ) {
      return NextResponse.json(
        { error: `This Workspace has reached its user limit of ${usage.limit} active and pending users.` },
        { status: 409 },
      );
    }
    let { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("id, display_name, email, active")
      .ilike("email", email)
      .maybeSingle();
    if (profileError) return safeBackendFailure();
    if (!profile) {
      const baseUrl = siteUrl();
      if (!baseUrl) {
        return NextResponse.json(
          { error: "The secure account activation URL is not configured. No invitation was sent." },
          { status: 503 },
        );
      }
      const { data: invitation, error: invitationError } =
        await admin.auth.admin.inviteUserByEmail(email, {
          data: { display_name: name || email.slice(0, email.indexOf("@")) },
          redirectTo: `${baseUrl}/auth/callback?next=/update-password`,
        });
      if (invitationError || !invitation.user) {
        const status = invitationError?.status === 429 ? 429 : 409;
        return NextResponse.json(
          {
            error: status === 429
              ? "Invitation sending is temporarily rate-limited. Try again later."
              : "That email may already have an account. Search for the existing user and assign Workspace access instead.",
          },
          { status },
        );
      }
      const profileResult = await admin
        .from("profiles")
        .select("id, display_name, email, active")
        .eq("id", invitation.user.id)
        .maybeSingle();
      profile = profileResult.data;
      profileError = profileResult.error;
      if (profileError) return safeBackendFailure();
      if (!profile) {
        return NextResponse.json(
          { error: "The account invitation was sent, but its Workspace invitation could not be finalized. Contact support before retrying." },
          { status: 503 },
        );
      }
    }
    if (!profile.active) {
      return NextResponse.json(
        { error: "Inactive users cannot be invited to a Workspace." },
        { status: 409 },
      );
    }

    const { data: pendingInvitation, error: pendingError } = await admin
      .from("workspace_invitations")
      .select("id")
      .eq("organisation_id", context.membership.organisationId)
      .eq("invited_user_id", profile.id)
      .eq("status", "pending")
      .maybeSingle();
    if (pendingError) return safeBackendFailure();
    if (pendingInvitation) {
      return NextResponse.json(
        { error: "A pending invitation already exists for this user in the selected Workspace." },
        { status: 409 },
      );
    }

    const { data: invitationId, error: invitationError } = await context.supabase.rpc(
      "create_workspace_invitation",
      {
        target_organisation_id: context.membership.organisationId,
        target_invited_user_id: profile.id,
        target_role: body.role,
      },
    );
    if (invitationError) {
      const message = invitationError.message || "The invitation could not be created.";
      return NextResponse.json(
        { error: message.includes("user already has") ? "This user already has access to this Workspace." : "The Workspace invitation could not be created." },
        { status: 409 },
      );
    }
    if (typeof invitationId !== "string") return safeBackendFailure();
    return NextResponse.json(
      {
        status: "invited",
        invitation: {
          id: invitationId,
          email: profile.email ?? email,
          name: profile.display_name || name,
          role: body.role,
        },
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  }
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
    isRecord(body) &&
    typeof body.invitationId === "string" &&
    body.cancel === true
  ) {
    const context = await getSeniorManagerContext(request);
    if ("response" in context) return context.response;
    const { error } = await context.supabase.rpc(
      "cancel_workspace_invitation",
      { target_invitation_id: body.invitationId },
    );
    if (error) {
      return NextResponse.json(
        { error: "The pending invitation could not be cancelled." },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { status: "cancelled", invitationId: body.invitationId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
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
