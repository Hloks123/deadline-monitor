export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const types: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  txt: "text/plain",
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export function validDocumentId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export function validateDocumentFile(filename: string, bytes: Uint8Array): string {
  if (!filename || filename.length > 255 || filename.trim() !== filename ||
      /[\\/\x00-\x1f\x7f]/.test(filename) || filename === "." || filename === "..") {
    throw new Error("Invalid filename.");
  }
  if (bytes.length === 0 || bytes.length > MAX_DOCUMENT_BYTES) throw new Error("File size is not supported.");
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  const contentType = types[extension];
  if (!contentType || !filename.includes(".")) throw new Error("File type is not supported.");
  const startsWith = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (extension === "pdf" && !startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) throw new Error("File content does not match its type.");
  if (extension === "png" && !startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) throw new Error("File content does not match its type.");
  if ((extension === "jpg" || extension === "jpeg") && !startsWith([0xff, 0xd8, 0xff])) throw new Error("File content does not match its type.");
  if ((extension === "docx" || extension === "xlsx") && !startsWith([0x50, 0x4b, 0x03, 0x04])) throw new Error("File content does not match its type.");
  if (extension === "txt" || extension === "csv") {
    if (bytes.includes(0)) throw new Error("Text files must not contain binary data.");
    try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw new Error("Text files must use UTF-8."); }
  }
  return contentType;
}

export type DocumentUploadInput = {
  folderId: string | null;
  documentId: string | null;
  displayName: string;
  category: string;
  issueDate: string | null;
  expiryDate: string | null;
  responsibleId: string | null;
  recordIds: string[];
  allowDuplicate: boolean;
};

export function parseDocumentUploadInput(value: unknown): DocumentUploadInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const optionalId = (id: unknown): id is string | null => id === null || validDocumentId(id);
  const validDate = (date: unknown): date is string | null => {
    if (date === null) return true;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(`${date}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
  };
  if (!optionalId(input.folderId) || !optionalId(input.documentId) || !optionalId(input.responsibleId) ||
      typeof input.displayName !== "string" || !input.displayName.trim() || input.displayName.trim().length > 200 ||
      typeof input.category !== "string" || input.category.trim().length > 200 ||
      !validDate(input.issueDate) || !validDate(input.expiryDate) ||
      (input.issueDate !== null && input.expiryDate !== null && input.issueDate > input.expiryDate) ||
      !Array.isArray(input.recordIds) || input.recordIds.length > 100 || !input.recordIds.every(validDocumentId) ||
      (input.allowDuplicate !== undefined && typeof input.allowDuplicate !== "boolean")) return null;
  return {
    folderId: input.folderId, documentId: input.documentId, responsibleId: input.responsibleId,
    displayName: input.displayName.trim(), category: input.category.trim(),
    issueDate: input.issueDate, expiryDate: input.expiryDate,
    recordIds: [...new Set(input.recordIds)].sort(),
    allowDuplicate: input.allowDuplicate === true,
  };
}
