// Remembers the last Workspace the server confirmed for this browser.
// It is a UI hint only: every use is re-validated by /api/client/workspace
// (membership + RLS), and a rejected hint is cleared.
export const SELECTED_WORKSPACE_STORAGE_KEY =
  "deadline-monitor:selected-workspace:v1";

const WORKSPACE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type WorkspaceHintStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

function defaultStorage(): WorkspaceHintStorage | null {
  try {
    return typeof window === "undefined"
      ? null
      : window.localStorage;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((listener) => listener());
}

export function subscribeToRememberedWorkspace(
  listener: () => void,
): () => void {
  listeners.add(listener);
  if (typeof window !== "undefined") {
    window.addEventListener("storage", listener);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", listener);
    }
  };
}

export function isWorkspaceIdShape(value: unknown): value is string {
  return typeof value === "string" && WORKSPACE_ID_PATTERN.test(value);
}

export function readRememberedWorkspaceId(
  storage: WorkspaceHintStorage | null = defaultStorage(),
): string {
  try {
    const value = storage?.getItem(SELECTED_WORKSPACE_STORAGE_KEY)?.trim();
    return isWorkspaceIdShape(value) ? value : "";
  } catch {
    return "";
  }
}

export function rememberWorkspaceId(
  workspaceId: string,
  storage: WorkspaceHintStorage | null = defaultStorage(),
): void {
  const id = workspaceId.trim();
  if (!isWorkspaceIdShape(id)) return;
  try {
    storage?.setItem(SELECTED_WORKSPACE_STORAGE_KEY, id);
  } catch {
    // Storage unavailable: selection then lives in the URL only.
  }
  notifyListeners();
}

export function clearRememberedWorkspaceId(
  storage: WorkspaceHintStorage | null = defaultStorage(),
): void {
  try {
    storage?.removeItem(SELECTED_WORKSPACE_STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
  notifyListeners();
}

// An explicit URL Workspace always wins over the remembered one.
export function resolveSelectedWorkspaceId(
  urlWorkspaceId: string | null | undefined,
  rememberedWorkspaceId: string,
): string {
  return urlWorkspaceId?.trim() || rememberedWorkspaceId;
}

// Clears the hint only when it is the Workspace the server just rejected.
export function clearRejectedWorkspaceId(
  rejectedWorkspaceId: string,
  storage: WorkspaceHintStorage | null = defaultStorage(),
): boolean {
  if (
    rejectedWorkspaceId &&
    readRememberedWorkspaceId(storage) === rejectedWorkspaceId
  ) {
    clearRememberedWorkspaceId(storage);
    return true;
  }
  return false;
}
