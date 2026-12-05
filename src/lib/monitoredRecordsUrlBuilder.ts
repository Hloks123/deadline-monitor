/**
 * Phase 3.5: Workspace-scoped URL builders and state resolvers
 * These pure functions ensure consistent workspace context preservation
 */

export type WorkspaceSelectionState =
  | { status: "missing" }
  | { status: "authorised"; workspaceId: string }
  | { status: "unavailable" };

/**
 * Resolve workspace selection state from parameter and authorised list.
 * Pure function with no side effects.
 */
export function resolveWorkspaceParam(
  workspaceParam: string | null,
  authorisedWorkspaceIds: Set<string>,
): WorkspaceSelectionState {
  // Missing parameter
  if (!workspaceParam || !workspaceParam.trim()) {
    return { status: "missing" };
  }

  const trimmed = workspaceParam.trim();
  if (authorisedWorkspaceIds.has(trimmed)) {
    return { status: "authorised", workspaceId: trimmed };
  }

  // Known format but not authorised
  return { status: "unavailable" };
}

/**
 * Build a URL for the monitored records list with workspace context.
 */
export function buildMonitoredRecordsListUrl(workspaceId: string, client = false): string {
  const base = client ? "/client/records" : "/monitored-records";
  if (!workspaceId) {
    return base;
  }
  return `${base}?workspace=${encodeURIComponent(workspaceId)}`;
}

/**
 * Build a URL for the record detail page with workspace context.
 */
export function buildMonitoredRecordDetailUrl(
  recordId: string,
  workspaceId?: string,
  client = false,
): string {
  const base = `${client ? "/client/records" : "/monitored-records"}/${encodeURIComponent(recordId)}`;
  if (workspaceId) {
    return `${base}?workspace=${encodeURIComponent(workspaceId)}`;
  }
  return base;
}

/**
 * Build a URL for creating a new record with workspace context.
 */
export function buildMonitoredRecordCreateUrl(workspaceId?: string, client = false): string {
  const base = client ? "/client/records/new" : "/monitored-records/new";
  if (workspaceId) {
    return `${base}?workspace=${encodeURIComponent(workspaceId)}`;
  }
  return base;
}

/**
 * Build a URL for editing a record with workspace context.
 */
export function buildMonitoredRecordEditUrl(
  recordId: string,
  workspaceId?: string,
  client = false,
): string {
  const base = `${client ? "/client/records" : "/monitored-records"}/${encodeURIComponent(recordId)}/edit`;
  if (workspaceId) {
    return `${base}?workspace=${encodeURIComponent(workspaceId)}`;
  }
  return base;
}

/**
 * Build a URL for record history with workspace context.
 */
export function buildMonitoredRecordHistoryUrl(
  workspaceId: string,
  recordId: string,
  client = false,
): string {
  if (!workspaceId || !recordId) {
    throw new Error("Workspace ID and Record ID are required for history URL.");
  }
  return `${client ? "/client/records" : "/monitored-records"}/${encodeURIComponent(recordId)}/history?workspace=${encodeURIComponent(workspaceId)}`;
}
