import { NextResponse } from "next/server";
import { getClientWorkspaceMemberships } from "@/lib/clientWorkspaceAuthorization";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const supabase = await createClient();
  const access = await getWorkspaceAccess(supabase);
  if (access.status !== "authorized") {
    return NextResponse.json(
      { error: "Sign in with an active Workspace account to continue." },
      { status: access.status === "unauthenticated" ? 401 : 403 },
    );
  }

  const memberships = getClientWorkspaceMemberships(access);
  if (!memberships.length) {
    return NextResponse.json(
      { error: "Global Accounts is available only to Workspace users." },
      { status: 403 },
    );
  }

  const managerMemberships = memberships.filter(
    ({ role }) => role === "client_administrator",
  );
  const managerWorkspaceIds = managerMemberships.map(
    ({ organisationId }) => organisationId,
  );
  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Global Accounts is temporarily unavailable." },
      { status: 503 },
    );
  }

  const { data: ownProfile, error: ownProfileError } = await admin
    .from("profiles")
    .select("id, display_name, email, active")
    .eq("id", access.userId)
    .maybeSingle();
  if (ownProfileError || !ownProfile) return unavailable();

  let workspaces: Array<{ id: string; name: string; type: string; role: string }> = [];
  let members: Array<{
    id: string;
    name: string;
    email: string;
    active: boolean;
    assignments: Array<{ workspaceId: string; workspaceName: string; role: string; active: boolean; createdAt: string }>;
  }> = [];
  let invitations: Array<{
    id: string;
    userId: string;
    name: string;
    email: string;
    workspaceId: string;
    workspaceName: string;
    role: string;
    status: string;
    createdAt: string;
  }> = [];

  if (managerWorkspaceIds.length) {
    const { data: organisations, error: organisationsError } = await admin
      .from("organisations")
      .select("id, name, workspace_type")
      .in("id", managerWorkspaceIds)
      .eq("status", "active");
    if (organisationsError) return unavailable();
    const workspaceById = new Map(
      (organisations ?? []).map((organisation) => [organisation.id, organisation]),
    );
    workspaces = managerMemberships.flatMap((membership) => {
      const workspace = workspaceById.get(membership.organisationId);
      return workspace
        ? [{
            id: workspace.id,
            name: workspace.name,
            type: workspace.workspace_type,
            role: membership.role,
          }]
        : [];
    });
    const visibleWorkspaceIds = workspaces.map(({ id }) => id);

    if (visibleWorkspaceIds.length) {
      const { data: workspaceMemberships, error: workspaceMembershipsError } =
        await admin
          .from("organisation_memberships")
          .select("user_id, organisation_id, role, active, created_at")
          .in("organisation_id", visibleWorkspaceIds)
          .in("role", ["client_administrator", "client_user"])
          .order("created_at");
      if (workspaceMembershipsError) return unavailable();

      const userIds = [...new Set((workspaceMemberships ?? []).map(({ user_id }) => user_id))];
      const { data: profiles, error: profilesError } = userIds.length
        ? await admin
            .from("profiles")
            .select("id, display_name, email, active")
            .in("id", userIds)
        : { data: [], error: null };
      if (profilesError) return unavailable();
      const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
      const workspaceNameById = new Map(workspaces.map(({ id, name }) => [id, name]));
      const memberById = new Map<string, (typeof members)[number]>();

      for (const membership of workspaceMemberships ?? []) {
        const profile = profileById.get(membership.user_id);
        const workspaceName = workspaceNameById.get(membership.organisation_id);
        if (!profile || !workspaceName) continue;
        const member: (typeof members)[number] = memberById.get(profile.id) ?? {
          id: profile.id,
          name: profile.display_name ?? "",
          email: profile.email ?? "",
          active: profile.active,
          assignments: [],
        };
        member.assignments.push({
          workspaceId: membership.organisation_id,
          workspaceName,
          role: membership.role,
          active: membership.active && profile.active,
          createdAt: membership.created_at,
        });
        memberById.set(profile.id, member);
      }
      members = [...memberById.values()];

      const { data: invitationRows, error: invitationError } = await admin
        .from("workspace_invitations")
        .select("id, organisation_id, invited_user_id, role, status, created_at")
        .in("organisation_id", visibleWorkspaceIds)
        .order("created_at", { ascending: false });
      if (invitationError) return unavailable();
      const invitedIds = [...new Set((invitationRows ?? []).map(({ invited_user_id }) => invited_user_id))];
      const { data: invitedProfiles, error: invitedProfilesError } = invitedIds.length
        ? await admin
            .from("profiles")
            .select("id, display_name, email")
            .in("id", invitedIds)
        : { data: [], error: null };
      if (invitedProfilesError) return unavailable();
      const invitedProfileById = new Map((invitedProfiles ?? []).map((profile) => [profile.id, profile]));
      invitations = (invitationRows ?? []).flatMap((invitation) => {
        const profile = invitedProfileById.get(invitation.invited_user_id);
        const workspaceName = workspaceNameById.get(invitation.organisation_id);
        if (!profile || !workspaceName) return [];
        return [{
          id: invitation.id,
          userId: invitation.invited_user_id,
          name: profile.display_name ?? "",
          email: profile.email ?? "",
          workspaceId: invitation.organisation_id,
          workspaceName,
          role: invitation.role,
          status: invitation.status,
          createdAt: invitation.created_at,
        }];
      });
    }
  }

  const search = new URL(request.url).searchParams.get("search")?.trim() ?? "";
  let searchResults: Array<{ id: string; name: string; email: string }> = [];
  if (search.length > 80 || (search.length >= 2 && !/^[\p{L}\p{N}@.+ _'-]+$/u.test(search))) {
    return NextResponse.json({ error: "Enter a valid user search." }, { status: 400 });
  }
  if (search.length >= 2 && managerWorkspaceIds.length) {
    const { data: matchingProfiles, error: searchError } = await admin
      .from("profiles")
      .select("id, display_name, email")
      .eq("active", true)
      .or(`display_name.ilike.%${search}%,email.ilike.%${search}%`)
      .neq("id", access.userId)
      .limit(25);
    if (searchError) return unavailable();
    searchResults = (matchingProfiles ?? []).map((profile) => ({
      id: profile.id,
      name: profile.display_name ?? "",
      email: profile.email ?? "",
    }));
  }

  return NextResponse.json(
    {
      role: managerWorkspaceIds.length ? "manager" : "member",
      user: {
        id: ownProfile.id,
        name: ownProfile.display_name ?? "",
        email: ownProfile.email ?? "",
        active: ownProfile.active,
      },
      workspaces,
      members,
      invitations,
      searchResults,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

function unavailable() {
  return NextResponse.json(
    { error: "Global Accounts data could not be loaded." },
    { status: 503 },
  );
}
