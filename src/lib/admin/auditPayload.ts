export type AuditValueObject = Record<string, unknown>;

export function containsAuditSecret(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const forbidden = [
    "password",
    "token",
    "secret",
    "api_key",
    "service_role",
  ];
  if (Array.isArray(value)) return value.some(containsAuditSecret);
  return Object.entries(value).some(([key, child]) =>
    forbidden.some((word) => key.toLowerCase().includes(word)) ||
    containsAuditSecret(child),
  );
}

export function buildAuditPayload(input: {
  action: string;
  actorId: string;
  affectedUserId?: string | null;
  organisationId?: string | null;
  membershipId?: string | null;
  previousValue?: AuditValueObject | null;
  newValue?: AuditValueObject | null;
  metadata?: AuditValueObject;
}) {
  return {
    action: input.action,
    actorId: input.actorId,
    affectedUserId: input.affectedUserId ?? null,
    organisationId: input.organisationId ?? null,
    membershipId: input.membershipId ?? null,
    previousValue: input.previousValue ?? null,
    newValue: input.newValue ?? null,
    metadata: input.metadata ?? {},
  };
}
