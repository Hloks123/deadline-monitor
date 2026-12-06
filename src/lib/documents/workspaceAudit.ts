import { isDocumentObject } from "./clientData";

export type DocumentAuditEvent = {
  id: string;
  actor_id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  created_at: string;
};

export function isDocumentAuditEvent(value: unknown): value is DocumentAuditEvent {
  return isDocumentObject(value) && typeof value.id === "string" &&
    typeof value.actor_id === "string" && typeof value.entity_type === "string" &&
    typeof value.entity_id === "string" && typeof value.action === "string" &&
    typeof value.created_at === "string";
}

export function documentAuditAction(action: string) {
  const labels: Record<string, string> = {
    archive: "Deleted", archived: "Deleted", restore: "Restored", restored: "Restored",
    uploaded: "Uploaded", version_uploaded: "Version uploaded", link_created: "Linked",
    link_removed: "Unlinked",
  };
  return labels[action] ?? action.replaceAll("_", " ");
}

export function mapDocumentAuditEvent(
  event: DocumentAuditEvent,
  documents: ReadonlyMap<string, string>,
  folders: ReadonlyMap<string, string>,
  users: ReadonlyMap<string, string>,
) {
  const name = event.entity_type === "folder" ? folders.get(event.entity_id) :
    event.entity_type === "document" ? documents.get(event.entity_id) : undefined;
  return {
    id: `document:${event.id}`,
    date: event.created_at,
    user: users.get(event.actor_id) || event.actor_id,
    action: documentAuditAction(event.action),
    item: name || `${event.entity_type} ${event.entity_id}`,
    details: `${event.entity_type} ID: ${event.entity_id}`,
  };
}
