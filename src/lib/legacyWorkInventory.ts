import {
  CLIENT_WORKSPACE_ORGANISATION_ID,
  getAuthenticatedClientOrganisation,
  getClientProfileStorageKey,
} from "@/lib/clientWorkspaceConstants";
import { getClientWorkspaceStateResult } from "@/lib/clientWorkspaceStore";
import type { ClientWorkspaceState } from "@/lib/clientWorkspaceStore";

export type LegacyWorkInventory = {
  workspaceId: string;
  sourceOrganisationId: string;
  sourceUserId: string;
  recurringTasks: unknown[];
  occurrences: unknown[];
  workspaceState: ClientWorkspaceState;
};

export type LegacyWorkInventoryResult =
  | { status: "ready"; inventory: LegacyWorkInventory }
  | { status: "blocked"; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readWorkspaceRows(storageKey: string, sourceOrganisationId: string) {
  const raw = window.localStorage.getItem(getClientProfileStorageKey(storageKey));
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("Stored browser work data has an invalid shape.");
  }
  return parsed.filter(
    (row) => isRecord(row) && row.organisationId === sourceOrganisationId,
  );
}

export function readLegacyWorkInventory(
  workspaceId: string,
): LegacyWorkInventoryResult {
  if (typeof window === "undefined") {
    return { status: "blocked", message: "Browser storage is not available." };
  }
  const authenticatedOrganisation = getAuthenticatedClientOrganisation();
  if (
    !workspaceId ||
    !authenticatedOrganisation ||
    authenticatedOrganisation.id !== workspaceId ||
    !CLIENT_WORKSPACE_ORGANISATION_ID
  ) {
    return {
      status: "blocked",
      message: "A verified legacy-to-Development Workspace mapping is unavailable. No browser data was changed.",
    };
  }

  try {
    const workspaceState = getClientWorkspaceStateResult();
    if (workspaceState.error) {
      return { status: "blocked", message: workspaceState.error };
    }

    return {
      status: "ready",
      inventory: {
        workspaceId,
        sourceOrganisationId: CLIENT_WORKSPACE_ORGANISATION_ID,
        sourceUserId: authenticatedOrganisation.userId,
        recurringTasks: readWorkspaceRows(
          "docmon_recurring_tasks_v1",
          CLIENT_WORKSPACE_ORGANISATION_ID,
        ),
        occurrences: readWorkspaceRows(
          "docmon_recurring_occurrences_v1",
          CLIENT_WORKSPACE_ORGANISATION_ID,
        ),
        workspaceState: workspaceState.state,
      },
    };
  } catch (error) {
    console.error("Could not inventory browser-local work data.", error);
    return {
      status: "blocked",
      message: error instanceof Error
        ? error.message
        : "Browser-local work data could not be read safely.",
    };
  }
}

export function buildLegacyWorkArchive(
  inventory: LegacyWorkInventory,
  exportedAt = new Date().toISOString(),
) {
  return {
    version: 1,
    exportedAt,
    targetWorkspaceId: inventory.workspaceId,
    sourceLegacyOrganisationId: inventory.sourceOrganisationId,
    sourceUserId: inventory.sourceUserId,
    recurringTasks: inventory.recurringTasks,
    occurrences: inventory.occurrences,
    workspaceState: inventory.workspaceState,
  };
}
