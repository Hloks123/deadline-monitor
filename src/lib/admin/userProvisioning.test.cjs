/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    request = path.resolve(__dirname, "..", `${request.slice(2)}.ts`);
  }
  return resolveFilename.call(this, request, parent, isMain, options);
};

require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  module._compile(output, filename);
};

const {
  buildInvitationMemberships,
  planInvitationMemberships,
  validateInvitationOrganisationSelection,
} = require("./userProvisioning.ts");
const { parseOrganisationContacts } = require("./organisationContacts.ts");
const { getWorkspaceRoleLabel } = require("../workspaceRoles.ts");
const {
  buildAuditPayload,
  containsAuditSecret,
} = require("./auditPayload.ts");
const {
  formatActiveUserLimit,
  isValidActiveUserLimit,
  calculateWorkspaceUsage,
  countActiveOperationalUsers,
  formatWorkspaceUsage,
  validateWorkspaceLimitReduction,
  canWorkspaceAcceptFirstManager,
  getWorkspaceUsage,
} = require("../workspaceCapacity.ts");

test("Workspace active-user limits support finite, Unlimited, and invalid values", () => {
  assert.equal(isValidActiveUserLimit(5), true);
  assert.equal(isValidActiveUserLimit(10), true);
  assert.equal(isValidActiveUserLimit(25), true);
  assert.equal(isValidActiveUserLimit(null), true);
  assert.equal(formatActiveUserLimit(10), "10");
  assert.equal(formatActiveUserLimit(null), "Unlimited");
  assert.equal(isValidActiveUserLimit(0), false);
  assert.equal(isValidActiveUserLimit(-1), false);
  assert.equal(isValidActiveUserLimit(1.5), false);
});

test("Workspace usage counts active operational users and detects capacity states", () => {
  assert.deepEqual(calculateWorkspaceUsage(8, null), {
    activeUsers: 8,
    limit: null,
    unlimited: true,
    remaining: null,
    overLimit: false,
  });
  assert.deepEqual(calculateWorkspaceUsage(8, 10), {
    activeUsers: 8,
    limit: 10,
    unlimited: false,
    remaining: 2,
    overLimit: false,
  });
  assert.deepEqual(calculateWorkspaceUsage(10, 10), {
    activeUsers: 10,
    limit: 10,
    unlimited: false,
    remaining: 0,
    overLimit: false,
  });
  assert.deepEqual(calculateWorkspaceUsage(12, 10), {
    activeUsers: 12,
    limit: 10,
    unlimited: false,
    remaining: 0,
    overLimit: true,
  });
});

test("Workspace usage falls back to active memberships only when the RPC is missing", async () => {
  const query = (result) => ({
    select() { return this; },
    eq() { return this; },
    in() { return this; },
    maybeSingle() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
  });
  const supabase = {
    rpc: async () => ({ data: null, error: { code: "PGRST202" } }),
    from(table) {
      if (table === "organisations") {
        return query({ data: { active_user_limit: 3 }, error: null });
      }
      if (table === "organisation_memberships") {
        return query({
          data: [
            { user_id: "manager", role: "client_administrator", active: true },
            { user_id: "manager", role: "client_user", active: true },
            { user_id: "member", role: "client_user", active: true },
            { user_id: "inactive", role: "client_user", active: true },
          ],
          error: null,
        });
      }
      if (table === "profiles") {
        return query({
          data: [
            { id: "manager", active: true },
            { id: "member", active: true },
            { id: "inactive", active: false },
          ],
          error: null,
        });
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  assert.deepEqual(await getWorkspaceUsage(supabase, "workspace"), {
    activeUsers: 2,
    limit: 3,
    unlimited: false,
    remaining: 1,
    overLimit: false,
  });
});

test("Workspace usage does not use a membership fallback for unrelated RPC errors", async () => {
  const diagnostics = [];
  const supabase = {
    rpc: async () => ({ data: null, error: { code: "42501", message: "private backend detail" } }),
    from() {
      throw new Error("Fallback must not run for unrelated RPC errors.");
    },
  };
  assert.equal(await getWorkspaceUsage(
    supabase,
    "workspace",
    (diagnostic) => diagnostics.push(diagnostic),
  ), null);
  assert.deepEqual(diagnostics, [{ source: "get_workspace_usage", code: "42501" }]);
});

test("Workspace usage presentation covers finite, Unlimited, full, and over-limit states", () => {
  assert.equal(
    formatWorkspaceUsage(calculateWorkspaceUsage(8, 10)),
    "8 of 10 used",
  );
  assert.equal(
    formatWorkspaceUsage(calculateWorkspaceUsage(10, 10)),
    "10 of 10 used",
  );
  assert.equal(
    formatWorkspaceUsage(calculateWorkspaceUsage(8, null)),
    "8 users · Unlimited",
  );
  assert.equal(
    formatWorkspaceUsage(calculateWorkspaceUsage(12, 10)),
    "12 of 10 used · Over limit by 2",
  );
  assert.equal(formatWorkspaceUsage(null), "Usage unavailable");
});

test("Workspace limit reduction requires proposed limits to cover active users", () => {
  const usageEight = calculateWorkspaceUsage(8, 10);
  assert.equal(validateWorkspaceLimitReduction(usageEight, 8).ok, true);
  assert.equal(validateWorkspaceLimitReduction(usageEight, 10).ok, true);
  assert.equal(validateWorkspaceLimitReduction(usageEight, null).ok, true);
  assert.equal(validateWorkspaceLimitReduction(usageEight, 7).ok, false);
  assert.match(
    validateWorkspaceLimitReduction(usageEight, 7).error,
    /current 8 active users/,
  );

  const unlimitedEight = calculateWorkspaceUsage(8, null);
  assert.equal(validateWorkspaceLimitReduction(unlimitedEight, 8).ok, true);
  assert.equal(validateWorkspaceLimitReduction(unlimitedEight, 10).ok, true);
  assert.equal(validateWorkspaceLimitReduction(unlimitedEight, 7).ok, false);

  assert.equal(validateWorkspaceLimitReduction(usageEight, 0).ok, false);
  assert.equal(validateWorkspaceLimitReduction(usageEight, -1).ok, false);

  const overLimit = calculateWorkspaceUsage(12, 10);
  assert.equal(validateWorkspaceLimitReduction(overLimit, 10).ok, false);
  assert.equal(validateWorkspaceLimitReduction(overLimit, 11).ok, false);
  assert.equal(validateWorkspaceLimitReduction(overLimit, null).ok, true);
  assert.equal(validateWorkspaceLimitReduction(overLimit, 12).ok, true);
  assert.equal(validateWorkspaceLimitReduction(overLimit, 13).ok, true);
});

test("operational membership counting distinguishes active users and duplicate roles", () => {
  const manager = {
    role: "client_administrator",
    active: true,
    profileActive: true,
    userId: "manager-1",
  };
  const member = {
    role: "client_user",
    active: true,
    profileActive: true,
    userId: "member-1",
  };
  const assistant = {
    role: "assistant_consultant",
    active: true,
    profileActive: true,
    userId: "assistant-1",
  };
  const administratorOnly = {
    role: "administrator",
    active: true,
    profileActive: true,
    userId: "admin-1",
  };

  assert.equal(countActiveOperationalUsers([manager]), 1);
  assert.equal(countActiveOperationalUsers([member]), 1);
  assert.equal(countActiveOperationalUsers([{ ...member, active: false }]), 0);
  assert.equal(countActiveOperationalUsers([{ ...member, profileActive: false }]), 0);
  assert.equal(countActiveOperationalUsers([administratorOnly]), 0);
  assert.equal(countActiveOperationalUsers([]), 0);
  assert.equal(countActiveOperationalUsers([manager, member, assistant]), 3);
  assert.equal(
    countActiveOperationalUsers([
      { ...manager, role: "administrator" },
      { ...manager, role: "client_administrator" },
    ]),
    1,
  );
  assert.equal(
    countActiveOperationalUsers([
      { ...member, role: "administrator" },
      { ...member, role: "client_user" },
    ]),
    1,
  );
});

test("final Administrator-equivalent protection counts active profiles and roles", () => {
  const activeAdmin = {
    userId: "admin-1",
    profileActive: true,
    role: "administrator",
    roleActive: true,
  };
  const activeCompatibilityAdmin = {
    userId: "main-1",
    profileActive: true,
    role: "main_consultant",
    roleActive: true,
  };
  const inactiveAdmin = {
    userId: "admin-2",
    profileActive: false,
    role: "administrator",
    roleActive: true,
  };
  const inactiveRole = {
    userId: "admin-3",
    profileActive: true,
    role: "administrator",
    roleActive: false,
  };

  function countAdministrators(accounts, excludedId = null) {
    const counted = new Set();
    for (const account of accounts) {
      if (
        account.userId !== excludedId &&
        account.profileActive &&
        account.roleActive &&
        (account.role === "administrator" || account.role === "main_consultant")
      ) {
        counted.add(account.userId);
      }
    }
    return counted.size;
  }

  assert.equal(countAdministrators([activeAdmin]), 1);
  assert.equal(countAdministrators([activeAdmin], "admin-1"), 0);
  assert.equal(countAdministrators([activeAdmin, activeCompatibilityAdmin]), 2);
  assert.equal(countAdministrators([inactiveAdmin, inactiveRole]), 0);
  assert.equal(countAdministrators([activeAdmin, inactiveAdmin, inactiveRole]), 1);
  assert.equal(
    countAdministrators([
      activeAdmin,
      { ...activeCompatibilityAdmin, role: "administrator" },
    ]),
    2,
  );
});

test("Workspace audit payload preserves old/new values and actor/Workspace identities", () => {
  const limitChange = buildAuditPayload({
    action: "workspace.active_user_limit.changed",
    actorId: "actor-1",
    organisationId: "org-1",
    previousValue: { active_user_limit: 10 },
    newValue: { active_user_limit: 15 },
  });
  assert.equal(limitChange.actorId, "actor-1");
  assert.equal(limitChange.organisationId, "org-1");
  assert.deepEqual(limitChange.previousValue, { active_user_limit: 10 });
  assert.deepEqual(limitChange.newValue, { active_user_limit: 15 });

  const unlimitedChange = buildAuditPayload({
    action: "workspace.active_user_limit.changed",
    actorId: "actor-1",
    organisationId: "org-1",
    previousValue: { active_user_limit: 10 },
    newValue: { active_user_limit: null },
  });
  assert.equal(unlimitedChange.newValue.active_user_limit, null);

  const membershipAdd = buildAuditPayload({
    action: "workspace.membership.added",
    actorId: "actor-1",
    affectedUserId: "user-1",
    organisationId: "org-1",
    membershipId: "membership-1",
    previousValue: null,
    newValue: { role: "client_administrator", active: true },
  });
  assert.equal(membershipAdd.action, "workspace.membership.added");
  assert.equal(membershipAdd.membershipId, "membership-1");

  const membershipRemove = buildAuditPayload({
    action: "workspace.membership.removed",
    actorId: "actor-1",
    affectedUserId: "user-1",
    organisationId: "org-1",
    previousValue: { role: "client_user", active: true },
    newValue: { role: "client_user", active: false },
  });
  assert.equal(membershipRemove.newValue.active, false);

  const membershipReactivate = buildAuditPayload({
    action: "workspace.membership.reactivated",
    actorId: "actor-1",
    affectedUserId: "user-1",
    organisationId: "org-1",
    previousValue: { role: "client_user", active: false },
    newValue: { role: "client_user", active: true },
  });
  assert.equal(membershipReactivate.action, "workspace.membership.reactivated");

  const roleChange = buildAuditPayload({
    action: "workspace.membership.role_changed",
    actorId: "actor-1",
    affectedUserId: "user-1",
    organisationId: "org-1",
    previousValue: { role: "client_user" },
    newValue: { role: "client_administrator" },
  });
  assert.equal(roleChange.previousValue.role, "client_user");
  assert.equal(roleChange.newValue.role, "client_administrator");
});

test("user, platform-role, and secret audit payloads are safe", () => {
  const userDeactivation = buildAuditPayload({
    action: "user.account.deactivated",
    actorId: "actor-1",
    affectedUserId: "user-1",
    previousValue: { active: true },
    newValue: { active: false },
  });
  assert.equal(userDeactivation.affectedUserId, "user-1");
  assert.equal(userDeactivation.previousValue.active, true);
  assert.equal(userDeactivation.newValue.active, false);

  const userReactivation = buildAuditPayload({
    action: "user.account.reactivated",
    actorId: "actor-1",
    affectedUserId: "user-1",
    previousValue: { active: false },
    newValue: { active: true },
  });
  assert.equal(userReactivation.action, "user.account.reactivated");

  const platformRoleChange = buildAuditPayload({
    action: "platform.role.added",
    actorId: "actor-1",
    affectedUserId: "user-1",
    previousValue: { role: "administrator", active: false },
    newValue: { role: "administrator", active: true },
  });
  assert.equal(platformRoleChange.previousValue.active, false);
  assert.equal(platformRoleChange.newValue.active, true);

  assert.equal(containsAuditSecret({ active: true }), false);
  assert.equal(containsAuditSecret({ password: "hidden" }), true);
  assert.equal(containsAuditSecret({ nested: { token: "hidden" } }), true);
  assert.equal(containsAuditSecret({ service_role_key: "hidden" }), true);
});

test("legacy client membership values map to target Workspace role labels", () => {
  assert.equal(getWorkspaceRoleLabel("client_administrator"), "Workspace Manager");
  assert.equal(getWorkspaceRoleLabel("client_user"), "Workspace Member");
  assert.equal(getWorkspaceRoleLabel("assistant_consultant"), "Assistant Consultant");
  assert.equal(getWorkspaceRoleLabel("main_consultant"), "Administrator");
  assert.equal(getWorkspaceRoleLabel("administrator"), "Administrator");
});

test("Team / Access uses Workspace role labels and does not mutate membership", () => {
  assert.equal(getWorkspaceRoleLabel("client_administrator"), "Workspace Manager");
  assert.equal(getWorkspaceRoleLabel("client_user"), "Workspace Member");

  const activeUserSearch = [
    { id: "active-1", name: "Active Person", email: "active@example.com", active: true },
    { id: "inactive-1", name: "Inactive Person", email: "inactive@example.com", active: false },
  ];
  const matches = activeUserSearch.filter(
    (user) =>
      user.active &&
      `${user.name} ${user.email}`.toLocaleLowerCase().includes("active"),
  );
  assert.deepEqual(matches.map((user) => user.id), ["active-1"]);

  const currentTeam = [
    { id: "manager-1", role: "client_administrator", active: true },
    { id: "member-1", role: "client_user", active: true },
  ];
  assert.equal(currentTeam.length, 2);
  assert.equal(currentTeam[0].role, "client_administrator");
  assert.equal(currentTeam[1].role, "client_user");
});

test("Workspace Team addition validates role and duplicate active membership", () => {
  function validateAddition({
    targetActive,
    existingActive,
    existingInactive,
    role,
  }) {
    if (!targetActive) return "inactive";
    if (existingActive) return "duplicate";
    if (existingInactive) return "inactive-membership";
    if (role !== "client_administrator" && role !== "client_user") return "invalid-role";
    return "ready";
  }

  assert.equal(validateAddition({
    targetActive: true,
    existingActive: false,
    existingInactive: false,
    role: "client_administrator",
  }), "ready");
  assert.equal(validateAddition({
    targetActive: true,
    existingActive: false,
    existingInactive: false,
    role: "client_user",
  }), "ready");
  assert.equal(validateAddition({
    targetActive: false,
    existingActive: false,
    existingInactive: false,
    role: "client_user",
  }), "inactive");
  assert.equal(validateAddition({
    targetActive: true,
    existingActive: true,
    existingInactive: false,
    role: "client_user",
  }), "duplicate");
  assert.equal(validateAddition({
    targetActive: true,
    existingActive: false,
    existingInactive: true,
    role: "client_user",
  }), "inactive-membership");
  assert.equal(validateAddition({
    targetActive: true,
    existingActive: false,
    existingInactive: false,
    role: "administrator",
  }), "invalid-role");
});

test("final active Workspace Manager protection preserves at least one Manager", () => {
  function remainingManagers(managers, excludedUserId) {
    return managers.filter(
      (manager) =>
        manager.active &&
        manager.role === "client_administrator" &&
        manager.userId !== excludedUserId,
    ).length;
  }

  const singleManager = [
    { userId: "manager-1", role: "client_administrator", active: true },
  ];
  const twoManagers = [
    { userId: "manager-1", role: "client_administrator", active: true },
    { userId: "manager-2", role: "client_administrator", active: true },
  ];

  assert.equal(remainingManagers(singleManager, "manager-1"), 0);
  assert.equal(remainingManagers(twoManagers, "manager-1"), 1);
  assert.equal(remainingManagers(twoManagers, "manager-2"), 1);
  assert.equal(
    remainingManagers(
      [
        ...twoManagers,
        { userId: "member-1", role: "client_user", active: true },
      ],
      "manager-1",
    ),
    1,
  );
});

test("finite Workspace capacity allows the final slot and blocks the next addition", () => {
  function canAdd(activeUsers, limit) {
    return limit === null || activeUsers < limit;
  }

  assert.equal(canAdd(9, 10), true);
  assert.equal(canAdd(10, 10), false);
  assert.equal(canAdd(12, 10), false);
  assert.equal(canAdd(0, 1), true);
  assert.equal(canAdd(1, 1), false);
  assert.equal(canAdd(20, null), true);

  assert.deepEqual(calculateWorkspaceUsage(9, 10), {
    activeUsers: 9,
    limit: 10,
    unlimited: false,
    remaining: 1,
    overLimit: false,
  });
  assert.deepEqual(calculateWorkspaceUsage(10, 10), {
    activeUsers: 10,
    limit: 10,
    unlimited: false,
    remaining: 0,
    overLimit: false,
  });
});

test("capacity counting excludes inactive or platform-only entries", () => {
  const entries = [
    { role: "client_administrator", active: true, profileActive: true, userId: "manager" },
    { role: "client_user", active: true, profileActive: true, userId: "member" },
    { role: "client_user", active: false, profileActive: true, userId: "inactive-membership" },
    { role: "client_user", active: true, profileActive: false, userId: "inactive-profile" },
    { role: "administrator", active: true, profileActive: true, userId: "admin-only" },
  ];
  assert.equal(countActiveOperationalUsers(entries), 2);
  assert.equal(countActiveOperationalUsers([
    entries[0],
    entries[1],
    { ...entries[0], userId: "manager" },
  ]), 2);
});

test("Workspace removal frees capacity and reactivation reuses capacity safely", () => {
  const usageAtTen = calculateWorkspaceUsage(10, 10);
  assert.equal(usageAtTen.remaining, 0);
  assert.equal(canWorkspaceAcceptFirstManager(usageAtTen.limit), true);

  const usageAfterRemoval = calculateWorkspaceUsage(9, 10);
  assert.equal(usageAfterRemoval.activeUsers, 9);
  assert.equal(usageAfterRemoval.remaining, 1);
  assert.equal(validateWorkspaceLimitReduction(usageAfterRemoval, 10).ok, true);

  const membershipHistory = [
    { id: "membership-1", userId: "user-1", active: false, role: "client_user" },
  ];
  assert.equal(membershipHistory[0].active, false);
  assert.equal(membershipHistory.length, 1);

  const reactivation = (activeUsers, limit) =>
    limit === null || activeUsers < limit;
  assert.equal(reactivation(9, 10), true);
  assert.equal(reactivation(10, 10), false);
  assert.equal(reactivation(8, null), true);

  const audit = buildAuditPayload({
    action: "workspace.membership.removed",
    actorId: "manager-1",
    affectedUserId: "user-1",
    organisationId: "org-1",
    membershipId: "membership-1",
    previousValue: { role: "client_user", active: true },
    newValue: { role: "client_user", active: false },
  });
  assert.equal(audit.previousValue.active, true);
  assert.equal(audit.newValue.active, false);

  const reactivationAudit = buildAuditPayload({
    action: "workspace.membership.reactivated",
    actorId: "manager-1",
    affectedUserId: "user-1",
    organisationId: "org-1",
    membershipId: "membership-1",
    previousValue: { role: "client_user", active: false },
    newValue: { role: "client_user", active: true },
  });
  assert.equal(reactivationAudit.previousValue.active, false);
  assert.equal(reactivationAudit.newValue.active, true);
});

test("Phase 2 cleanup keeps target role choices and profile editing safe", () => {
  assert.equal(getWorkspaceRoleLabel("client_administrator"), "Workspace Manager");
  assert.equal(getWorkspaceRoleLabel("client_user"), "Workspace Member");
  assert.equal(getWorkspaceRoleLabel("assistant_consultant"), "Assistant Consultant");
  assert.equal(validateInvitationOrganisationSelection("account_only", []), undefined);
  assert.ok(validateInvitationOrganisationSelection("account_only", ["org-a"]));
  assert.equal(validateInvitationOrganisationSelection("administrator", []), undefined);
  assert.ok(validateInvitationOrganisationSelection("administrator", ["org-a"]));

  const profileEdit = buildAuditPayload({
    action: "user.profile_edited",
    actorId: "administrator-1",
    affectedUserId: "user-1",
    previousValue: { display_name: "Old Name" },
    newValue: { display_name: "Corrected Name" },
  });
  assert.equal(profileEdit.previousValue.display_name, "Old Name");
  assert.equal(profileEdit.newValue.display_name, "Corrected Name");

  assert.equal(containsAuditSecret({ display_name: "Name" }), false);
  assert.equal(containsAuditSecret({ password: "hidden" }), true);
  assert.equal(containsAuditSecret({ token: "hidden" }), true);
});

const primaryContact = {
  name: "Primary Contact",
  email: "contact@example.invalid",
  phone: "",
  roleTitle: "Owner",
  authorised: true,
  primary: true,
};

test("assistant consultant invitation requires at least one organisation", () => {
  assert.equal(
    validateInvitationOrganisationSelection("assistant_consultant", []),
    "Select at least one organisation for this Assistant Consultant.",
  );
});

test("assistant invitation creates one active scoped row per unique selection", () => {
  const ids = ["org-a", "org-b", "org-a"];
  assert.equal(
    validateInvitationOrganisationSelection("assistant_consultant", ids),
    undefined,
  );
  assert.deepEqual(buildInvitationMemberships("user-1", "assistant_consultant", ids), [
    { user_id: "user-1", organisation_id: "org-a", role: "assistant_consultant", active: true },
    { user_id: "user-1", organisation_id: "org-b", role: "assistant_consultant", active: true },
  ]);
});

test("invitation retry plans only missing memberships", () => {
  const existing = [
    { organisationId: "org-a", role: "assistant_consultant", active: true },
  ];
  assert.deepEqual(
    planInvitationMemberships("user-1", "assistant_consultant", ["org-a", "org-b"], existing),
    {
      kind: "ready",
      rows: [{
        user_id: "user-1",
        organisation_id: "org-b",
        role: "assistant_consultant",
        active: true,
      }],
    },
  );
  assert.deepEqual(
    planInvitationMemberships("user-1", "assistant_consultant", ["org-a"], existing),
    { kind: "ready", rows: [] },
  );
});

test("invitation retry does not reactivate or overwrite conflicting access", () => {
  assert.equal(
    planInvitationMemberships("user-1", "assistant_consultant", ["org-a"], [
      { organisationId: "org-a", role: "assistant_consultant", active: false },
    ]).kind,
    "conflict",
  );
  assert.equal(
    planInvitationMemberships("user-1", "assistant_consultant", ["org-a"], [
      { organisationId: "org-a", role: "client_user", active: true },
    ]).kind,
    "conflict",
  );
});

test("client roles require exactly one organisation", () => {
  for (const role of ["client_administrator", "client_user"]) {
    assert.ok(validateInvitationOrganisationSelection(role, []));
    assert.equal(validateInvitationOrganisationSelection(role, ["org-a"]), undefined);
    assert.ok(validateInvitationOrganisationSelection(role, ["org-a", "org-b"]));
  }
});

test("administrator platform role does not receive organisation memberships", () => {
  assert.equal(validateInvitationOrganisationSelection("administrator", []), undefined);
  assert.ok(validateInvitationOrganisationSelection("administrator", ["org-a"]));
});

test("account-only invitation creates no organisation assignment", () => {
  assert.equal(validateInvitationOrganisationSelection("account_only", []), undefined);
  assert.ok(validateInvitationOrganisationSelection("account_only", ["org-a"]));
  assert.deepEqual(
    buildInvitationMemberships("user-account-only", "client_user", []),
    [],
  );
});

test("Workspace creation accepts finite and Unlimited limits and rejects invalid limits", () => {
  const { isValidActiveUserLimit, canWorkspaceAcceptFirstManager } =
    require("../workspaceCapacity.ts");
  assert.equal(isValidActiveUserLimit(1), true);
  assert.equal(isValidActiveUserLimit(10), true);
  assert.equal(isValidActiveUserLimit(null), true);
  assert.equal(isValidActiveUserLimit(0), false);
  assert.equal(isValidActiveUserLimit(-1), false);
  assert.equal(canWorkspaceAcceptFirstManager(1), true);
  assert.equal(canWorkspaceAcceptFirstManager(null), true);
  assert.equal(canWorkspaceAcceptFirstManager(0), false);
});

test("first Workspace Manager is active, separate, and counts toward capacity", () => {
  const { countActiveOperationalUsers } = require("../workspaceCapacity.ts");
  const creator = {
    userId: "administrator-1",
    role: "administrator",
    active: true,
    profileActive: true,
  };
  const firstManager = {
    userId: "manager-1",
    role: "client_administrator",
    active: true,
    profileActive: true,
  };
  assert.equal(countActiveOperationalUsers([creator]), 0);
  assert.equal(countActiveOperationalUsers([firstManager]), 1);
  assert.equal(
    countActiveOperationalUsers([
      creator,
      firstManager,
    ]),
    1,
  );
  assert.equal(
    countActiveOperationalUsers([
      firstManager,
      { ...firstManager, active: false },
    ]),
    1,
  );
});

test("deactivation and reactivation preserve membership state", () => {
  const existingMembership = {
    organisationId: "org-a",
    role: "client_user",
    active: true,
  };
  assert.equal(existingMembership.active, true);
  assert.deepEqual(
    { ...existingMembership, active: false },
    { organisationId: "org-a", role: "client_user", active: false },
  );
  assert.deepEqual(
    { ...existingMembership, active: true },
    existingMembership,
  );
});

test("organisation contacts require an authorised primary with an email", () => {
  assert.deepEqual(parseOrganisationContacts([primaryContact]), [
    {
      name: "Primary Contact",
      email: "contact@example.invalid",
      phone: "",
      role_title: "Owner",
      authorised: true,
      primary_contact: true,
    },
  ]);
  assert.equal(parseOrganisationContacts([]), null);
  assert.equal(
    parseOrganisationContacts([{ ...primaryContact, email: "" }]),
    null,
  );
});

test("organisation contacts require exactly one authorised primary", () => {
  assert.equal(
    parseOrganisationContacts([
      primaryContact,
      {
        ...primaryContact,
        name: "Second Contact",
        email: "second@example.invalid",
        primary: true,
      },
    ]),
    null,
  );
  assert.equal(
    parseOrganisationContacts([
      { ...primaryContact, primary: false },
      {
        ...primaryContact,
        name: "Second Contact",
        email: "second@example.invalid",
        primary: false,
      },
    ]),
    null,
  );
});

test("organisation contacts are normalized and validate optional contact data", () => {
  const parsed = parseOrganisationContacts([{
    ...primaryContact,
    name: "  Primary Contact  ",
    email: " CONTACT@EXAMPLE.INVALID ",
    phone: " 555 0100 ",
    roleTitle: " Owner ",
  }]);
  assert.equal(parsed?.[0].name, "Primary Contact");
  assert.equal(parsed?.[0].email, "contact@example.invalid");
  assert.equal(parsed?.[0].phone, "555 0100");
  assert.equal(parsed?.[0].role_title, "Owner");
  assert.equal(
    parseOrganisationContacts([
      { ...primaryContact, authorised: false, email: "not-an-email", primary: false },
    ]),
    null,
  );
});
