import { businessDateKey, shiftClientDate } from "@/lib/clientWorkspaceSelectors";

export type DocumentRenewalStatus = "none" | "pending" | "renewed";
export type DocumentExpiryStatus = "no_expiry" | "current" | "expiring_soon" | "expired";

export function getDocumentExpiry(
  expiryDate: string | null,
  today: string,
  warningDays: readonly number[],
  renewal: DocumentRenewalStatus,
): {
  status: DocumentExpiryStatus;
  warningDays: number | null;
  reviewNeeded: boolean;
  renewal: DocumentRenewalStatus;
} {
  if (businessDateKey(today) !== today) throw new Error("Invalid business date.");
  if (!["none", "pending", "renewed"].includes(renewal)) throw new Error("Invalid renewal status.");
  if (warningDays.some((days) => !Number.isInteger(days) || days < 0)) {
    throw new Error("Invalid expiry warning threshold.");
  }
  if (expiryDate === null) {
    return { status: "no_expiry", warningDays: null, reviewNeeded: true, renewal };
  }
  if (businessDateKey(expiryDate) !== expiryDate) throw new Error("Invalid expiry date.");
  if (expiryDate < today) return { status: "expired", warningDays: null, reviewNeeded: false, renewal };
  const threshold = [...new Set(warningDays)]
    .sort((a, b) => a - b)
    .find((days) => expiryDate <= shiftClientDate(today, days));
  return {
    status: threshold === undefined ? "current" : "expiring_soon",
    warningDays: threshold ?? null,
    reviewNeeded: false,
    renewal,
  };
}
