import { createClient } from "@supabase/supabase-js";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  ensureProjectManagerFixture,
  FIXTURE_WORKSPACES,
  findFixtureWorkspace,
  listFixtureAuthUsers,
  PROJECT_MANAGER_FIXTURE,
  readSafetyContext,
} from "./setup-development-workspace-fixtures.mjs";

function requireCondition(condition, message) {
  if (!condition) throw new FixtureCorrectionError(message);
}

class FixtureCorrectionError extends Error {}

function checked(result, operation) {
  requireCondition(!result.error, `${operation} failed; correction stopped.`);
  return result.data;
}

export async function correctIsolatedMember(admin) {
  const users = await listFixtureAuthUsers(admin);
  const isolated = users.get("isolated");
  const consultant = users.get("consultant");
  requireCondition(isolated && consultant &&
    [isolated, consultant].every((user) =>
      user.user_metadata?.environment === "development" &&
      user.app_metadata?.environment === "development"),
  "Owned development fixtures could not be verified.");
  const fixture = FIXTURE_WORKSPACES.find((workspace) => workspace.key === "project");
  const workspace = await findFixtureWorkspace(admin, fixture);
  requireCondition(workspace && workspace.workspace_type === "project",
    "The owned Project Workspace could not be verified.");

  const [isolatedProfile, isolatedAssignments] = await Promise.all([
    admin.from("profiles").select("id, active").eq("id", isolated.id).maybeSingle(),
    admin.from("organisation_memberships").select("organisation_id, role, active").eq("user_id", isolated.id),
  ]);
  requireCondition(checked(isolatedProfile, "Verify Isolated Member profile")?.active,
    "The Isolated Member profile is not active.");
  const isolatedRows = checked(isolatedAssignments, "Verify Isolated Member assignments");
  requireCondition(isolatedRows.length === 1 && isolatedRows[0].organisation_id === workspace.id,
    "The Isolated Member has unexpected Workspace assignments.");

  const memberships = checked(await admin.from("organisation_memberships")
    .select("user_id, role, active, is_primary").eq("organisation_id", workspace.id),
  "Read Project memberships");
  const manager = users.get(PROJECT_MANAGER_FIXTURE.key);
  const isolatedMembership = memberships.find((row) => row.user_id === isolated.id);
  const consultantMembership = memberships.find((row) => row.user_id === consultant.id);
  const managerMembership = manager && memberships.find((row) => row.user_id === manager.id);
  requireCondition(
    memberships.length === (managerMembership ? 3 : 2) &&
      isolatedMembership?.active &&
      ["client_administrator", "client_user"].includes(isolatedMembership.role) &&
      consultantMembership?.active && consultantMembership.role === "assistant_consultant" &&
      (!managerMembership || (managerMembership.active && managerMembership.role === "client_administrator")),
    "Project memberships do not match the expected owned fixture state.",
  );
  requireCondition(managerMembership || memberships.filter((row) => row.active).length < workspace.active_user_limit,
    "The Project Workspace has no capacity for the replacement Manager.");

  const replacement = await ensureProjectManagerFixture(admin, manager);
  const [roles, replacementMemberships] = await Promise.all([
    admin.from("platform_roles").select("role").eq("user_id", replacement.id),
    admin.from("organisation_memberships").select("organisation_id, role, active").eq("user_id", replacement.id),
  ]);
  requireCondition(checked(roles, "Verify replacement platform roles").length === 0,
    "The replacement Manager has unexpected platform authority.");
  const assignments = checked(replacementMemberships, "Verify replacement memberships");
  requireCondition(assignments.length === (managerMembership ? 1 : 0) &&
    (!managerMembership || assignments[0].organisation_id === workspace.id),
  "The replacement Manager has unexpected Workspace memberships.");

  if (!managerMembership) {
    const inserted = checked(await admin.from("organisation_memberships").insert({
      organisation_id: workspace.id, user_id: replacement.id,
      role: "client_administrator", active: true,
    }).select("user_id, role, active").single(), "Appoint Project Manager");
    requireCondition(inserted?.user_id === replacement.id && inserted.active &&
      inserted.role === "client_administrator", "The replacement Manager appointment did not verify.");
  }
  if (isolatedMembership.role !== "client_user") {
    const updated = checked(await admin.from("organisation_memberships")
      .update({ role: "client_user" })
      .eq("organisation_id", workspace.id).eq("user_id", isolated.id)
      .eq("role", "client_administrator").eq("active", true)
      .select("user_id, role, active, is_primary").single(), "Correct Isolated Member");
    requireCondition(updated?.user_id === isolated.id && updated.role === "client_user" &&
      updated.active && !updated.is_primary, "The Isolated Member correction did not verify.");
  }
  const finalRows = checked(await admin.from("organisation_memberships")
    .select("user_id, role, active").eq("organisation_id", workspace.id), "Verify Project memberships");
  requireCondition(finalRows.length === 3 &&
    finalRows.some((row) => row.user_id === replacement.id && row.role === "client_administrator" && row.active) &&
    finalRows.some((row) => row.user_id === isolated.id && row.role === "client_user" && row.active) &&
    finalRows.some((row) => row.user_id === consultant.id && row.role === "assistant_consultant" && row.active),
  "The corrected Project fixture state did not verify.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    readSafetyContext("setup");
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    await correctIsolatedMember(admin);
    console.log("Development Project fixture verified: replacement Manager active; isolated fixture is an active Member.");
  } catch (error) {
    console.error(error instanceof FixtureCorrectionError ? error.message : "Development fixture correction failed unexpectedly.");
    console.error("A replacement identity or membership may already have been created; inspect before retrying.");
    process.exitCode = 1;
  }
}
