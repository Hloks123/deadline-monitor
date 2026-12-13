export type PersistedUpload = {
  id: string;
  batchId: string;
  workspaceId: string;
  queueNamespace?: string;
  file: File;
  relativePath: string;
  checksum: string;
  displayName: string;
  category: string;
  folderId: string;
  issueDate: string;
  expiryDate: string;
  expiryOverride?: boolean;
  responsibleId: string;
  recordIds: string[];
  decision: "choose" | "new" | "skip" | "version";
  allowDuplicate: boolean;
  documentId: string;
  requestStarted: boolean;
  retryKeyRotated: boolean;
  state: "pending" | "uploading" | "failed" | "uploaded" | "skipped" | "cancelled";
  progress: number;
  error: string;
  versionId: string;
};

const databaseName = "deadline-monitor-document-uploads";
const storeName = "uploads";

function openQueue(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("Durable upload storage is unavailable."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("Durable upload storage could not be opened."));
  });
}

export async function listPersistedUploads(workspaceId: string, queueNamespace = ""): Promise<PersistedUpload[]> {
  const database = await openQueue();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(storeName).objectStore(storeName).getAll();
      request.onsuccess = () => resolve((request.result as PersistedUpload[]).filter((entry) =>
        "file" in entry && entry.workspaceId === workspaceId && (entry.queueNamespace ?? "") === queueNamespace));
      request.onerror = () => reject(new Error("Saved upload queue could not be read."));
    });
  } finally { database.close(); }
}

export async function savePersistedUpload(entry: PersistedUpload): Promise<void> {
  return savePersistedUploads([entry]);
}

export async function savePersistedUploads(entries: readonly PersistedUpload[]): Promise<void> {
  if (!entries.length) return;
  const database = await openQueue();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(storeName, "readwrite");
      const store = transaction.objectStore(storeName);
      entries.forEach((entry) => store.put(entry));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(new Error("Upload progress could not be saved."));
      transaction.onabort = () => reject(new Error("Upload progress could not be saved."));
    });
  } finally { database.close(); }
}

export async function replacePersistedUpload(oldId: string, entry: PersistedUpload): Promise<void> {
  const database = await openQueue();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(storeName, "readwrite");
      const store = transaction.objectStore(storeName);
      store.put(entry);
      store.delete(oldId);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(new Error("Upload retry details could not be saved."));
      transaction.onabort = () => reject(new Error("Upload retry details could not be saved."));
    });
  } finally { database.close(); }
}

export async function removePersistedUploads(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const database = await openQueue();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(storeName, "readwrite");
      const store = transaction.objectStore(storeName);
      ids.forEach((id) => store.delete(id));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(new Error("Completed upload history could not be cleared."));
      transaction.onabort = () => reject(new Error("Completed upload history could not be cleared."));
    });
  } finally { database.close(); }
}
