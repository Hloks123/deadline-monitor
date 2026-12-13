export type PersonalSettings = {
  notificationSound: boolean;
  timezone: string;
  compactDisplay: boolean;
};

type SettingsStorage = Pick<Storage, "getItem" | "setItem">;

export const defaultPersonalSettings: PersonalSettings = {
  notificationSound: false,
  timezone: "Africa/Johannesburg",
  compactDisplay: false,
};

export function readPersonalSettings(
  storage: SettingsStorage,
  userId: string,
): PersonalSettings {
  const raw = storage.getItem(settingsKey(userId));
  if (raw === null) return { ...defaultPersonalSettings };

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("Saved personal preferences are invalid.");
  }
  if (!isPersonalSettings(value)) {
    throw new Error("Saved personal preferences are invalid.");
  }
  return value;
}

export function writePersonalSettings(
  storage: SettingsStorage,
  userId: string,
  value: PersonalSettings,
): void {
  if (!isPersonalSettings(value)) {
    throw new Error("Enter valid personal preferences.");
  }
  storage.setItem(settingsKey(userId), JSON.stringify(value));
}

function settingsKey(userId: string) {
  if (!userId.trim()) throw new Error("A signed-in account is required.");
  return `deadline-monitor:global-settings:${userId}`;
}

function isPersonalSettings(value: unknown): value is PersonalSettings {
  if (
    typeof value !== "object" || value === null ||
    !("notificationSound" in value) || typeof value.notificationSound !== "boolean" ||
    !("timezone" in value) || typeof value.timezone !== "string" ||
    !("compactDisplay" in value) || typeof value.compactDisplay !== "boolean"
  ) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: value.timezone }).format(0);
    return true;
  } catch {
    return false;
  }
}
