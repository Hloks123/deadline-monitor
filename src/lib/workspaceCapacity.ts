export type ActiveUserLimit = number | null;

export function isValidActiveUserLimit(value: unknown): value is ActiveUserLimit {
  return value === null ||
    (typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value > 0);
}

export function formatActiveUserLimit(limit: ActiveUserLimit): string {
  return limit === null ? "Unlimited" : String(limit);
}
