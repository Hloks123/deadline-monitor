import { isGlobalOperations } from "@/lib/globalOperationsSelectors";

export type GlobalSettingsAccess = {
  userId: string;
  platformRoles: string[];
  memberships: Array<{ role: string; organisationId: string }>;
};

export type GlobalSettingsWorkspace = {
  id: string;
  name: string;
};

export type GlobalSettingsBootstrap = {
  access: GlobalSettingsAccess;
  workspaces: GlobalSettingsWorkspace[];
  workspaceError: string;
};

export async function loadGlobalSettingsBootstrap(
  fetcher: typeof fetch,
): Promise<GlobalSettingsBootstrap> {
  const [accessResponse, operationsResponse] = await Promise.allSettled([
    fetcher("/api/auth/workspace", { cache: "no-store" }),
    fetcher("/api/client/global-operations", { cache: "no-store" }),
  ]);

  if (accessResponse.status === "rejected") {
    throw new Error("Personal settings access could not be verified.");
  }

  let accessResult: unknown;
  try {
    accessResult = await accessResponse.value.json();
  } catch {
    throw new Error("Personal settings access could not be verified.");
  }
  if (!accessResponse.value.ok || !isAccess(accessResult)) {
    throw new Error("Personal settings access could not be verified.");
  }

  if (operationsResponse.status === "rejected") {
    return {
      access: accessResult,
      workspaces: [],
      workspaceError: "Workspace reminder preferences could not be loaded. Personal settings remain available; refresh to try again.",
    };
  }

  try {
    const operationsPayload: unknown = await operationsResponse.value.json();
    if (!operationsResponse.value.ok || !isGlobalOperations(operationsPayload)) {
      throw new Error("Workspace operations response was invalid.");
    }

    return {
      access: accessResult,
      workspaces: operationsPayload.workspaces.flatMap(({ id, name }) =>
        name ? [{ id, name }] : [],
      ),
      workspaceError: "",
    };
  } catch {
    return {
      access: accessResult,
      workspaces: [],
      workspaceError: "Workspace reminder preferences could not be loaded. Personal settings remain available; refresh to try again.",
    };
  }
}

function isAccess(value: unknown): value is GlobalSettingsAccess {
  return typeof value === "object" && value !== null &&
    "status" in value && value.status === "authorized" &&
    "userId" in value && typeof value.userId === "string" &&
    "platformRoles" in value && Array.isArray(value.platformRoles) &&
    value.platformRoles.every((role) => typeof role === "string") &&
    "memberships" in value && Array.isArray(value.memberships) &&
    value.memberships.every((membership) =>
      typeof membership === "object" && membership !== null &&
      "role" in membership && typeof membership.role === "string" &&
      "organisationId" in membership && typeof membership.organisationId === "string",
    );
}
