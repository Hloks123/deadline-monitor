import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { containsAuditSecret } from "@/lib/admin/auditPayload";

export type AdminAuditAction =
  | "organisation.created"
  | "organisation.updated"
  | "organisation.contacts_updated"
  | "user.invited"
  | "user.profile_status_changed"
  | "user.membership_changed"
  | "user.platform_role_changed"
  | "user.password_reset_requested";

export type WorkspaceAdminAuditAction =
  | "workspace.created"
  | "user.invited"
  | "user.profile_edited"
  | "workspace.active_user_limit.created"
  | "workspace.active_user_limit.changed"
  | "workspace.membership.added"
  | "workspace.membership.removed"
  | "workspace.membership.reactivated"
  | "workspace.membership.role_changed"
  | "user.account.deactivated"
  | "user.account.reactivated"
  | "platform.role.added"
  | "platform.role.removed";

export type AuditValueObject = Record<string, unknown>;

export type WorkspaceAuditInput = {
  action: WorkspaceAdminAuditAction;
  actorId: string;
  affectedUserId?: string | null;
  organisationId?: string | null;
  membershipId?: string | null;
  previousValue?: AuditValueObject | null;
  newValue?: AuditValueObject | null;
  metadata?: AuditValueObject;
};

export { containsAuditSecret } from "@/lib/admin/auditPayload";

export async function recordWorkspaceAdminAudit(
  supabase: SupabaseClient,
  input: WorkspaceAuditInput,
): Promise<{ ok: true; id: string } | { ok: false }> {
  if (
    containsAuditSecret(input.previousValue) ||
    containsAuditSecret(input.newValue) ||
    containsAuditSecret(input.metadata)
  ) {
    return { ok: false };
  }

  const { data, error } = await supabase.rpc("record_workspace_admin_audit", {
    target_action: input.action,
    target_actor_id: input.actorId,
    target_affected_user_id: input.affectedUserId ?? null,
    target_organisation_id: input.organisationId ?? null,
    target_membership_id: input.membershipId ?? null,
    target_previous_value: input.previousValue ?? null,
    target_new_value: input.newValue ?? null,
    target_metadata: input.metadata ?? {},
  });
  return error || typeof data !== "string"
    ? { ok: false }
    : { ok: true, id: data };
}

export type PreparedAdminAuditEvent = {
  action: AdminAuditAction;
  actorId: string;
  entityId: string;
  occurredAt: string;
};

export function prepareAdminAuditEvent(
  action: AdminAuditAction,
  actorId: string,
  entityId: string,
): PreparedAdminAuditEvent {
  return {
    action,
    actorId,
    entityId,
    occurredAt: new Date().toISOString(),
  };
}
