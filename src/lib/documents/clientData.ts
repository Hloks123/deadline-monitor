export function isDocumentObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function loadDocumentList<T>(
  workspace: string, kind: string, valid: (value: unknown) => value is T,
): Promise<T[]> {
  const items: T[] = [];
  let offset = 0;
  let cursor: string | null = null;
  for (;;) {
    const page = kind === "audit" ? (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "") : `&offset=${offset}`;
    const response = await fetch(`/api/client/documents?workspace=${encodeURIComponent(workspace)}&kind=${kind}${page}`, { cache: "no-store" });
    const data: unknown = await response.json();
    if (!response.ok || !isDocumentObject(data) || !Array.isArray(data.items) || !data.items.every(valid) ||
        (kind === "audit"
          ? !(data.nextCursor === null || (typeof data.nextCursor === "string" && (!cursor || data.nextCursor > cursor)))
          : !(data.nextOffset === null || (typeof data.nextOffset === "number" && data.nextOffset > offset)))) {
      throw new Error("Document information could not be loaded.");
    }
    items.push(...data.items);
    if (kind === "audit") {
      if (data.nextCursor === null) return items;
      if (typeof data.nextCursor !== "string") throw new Error("Invalid audit page.");
      cursor = data.nextCursor;
      continue;
    }
    if (data.nextOffset === null) return items;
    if (typeof data.nextOffset !== "number") throw new Error("Invalid document page.");
    offset = data.nextOffset;
  }
}

export async function updateWorkspaceDocument(workspace: string, operation: object) {
  const response = await fetch("/api/client/documents", {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...operation, workspace }),
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    throw new Error(isDocumentObject(data) && typeof data.error === "string" ? data.error : "Document operation failed.");
  }
}
