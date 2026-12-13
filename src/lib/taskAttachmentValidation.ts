export const MAX_TASK_PROOF_FILES = 5;
export const MAX_TASK_PROOF_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TASK_PROOF_TOTAL_BYTES = 25 * 1024 * 1024;
export const MAX_TASK_VOICE_NOTE_BYTES = 15 * 1024 * 1024;

const evidenceTypes: Record<string, { contentType: string; signature: (bytes: Uint8Array) => boolean }> = {
  ".pdf": {
    contentType: "application/pdf",
    signature: (bytes) => startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]),
  },
  ".doc": {
    contentType: "application/msword",
    signature: isOleDocument,
  },
  ".docx": {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    signature: isZip,
  },
  ".xls": {
    contentType: "application/vnd.ms-excel",
    signature: isOleDocument,
  },
  ".xlsx": {
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    signature: isZip,
  },
  ".jpg": { contentType: "image/jpeg", signature: isJpeg },
  ".jpeg": { contentType: "image/jpeg", signature: isJpeg },
  ".png": {
    contentType: "image/png",
    signature: (bytes) => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  ".gif": {
    contentType: "image/gif",
    signature: (bytes) => startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61,
  },
  ".webp": {
    contentType: "image/webp",
    signature: (bytes) => ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP",
  },
};

const voiceTypes: Record<string, { contentType: string; signature: (bytes: Uint8Array) => boolean }> = {
  ".webm": { contentType: "audio/webm", signature: (bytes) => startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]) },
  ".m4a": { contentType: "audio/mp4", signature: isMp4 },
  ".mp4": { contentType: "audio/mp4", signature: isMp4 },
  ".ogg": { contentType: "audio/ogg", signature: (bytes) => ascii(bytes, 0, 4) === "OggS" },
  ".wav": {
    contentType: "audio/wav",
    signature: (bytes) => ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE",
  },
};

export function validateTaskEvidenceFile(
  fileName: string,
  declaredType: string,
  bytes: Uint8Array,
) {
  return validateFile(fileName, declaredType, bytes, evidenceTypes);
}

export function validateTaskVoiceFile(
  fileName: string,
  declaredType: string,
  bytes: Uint8Array,
) {
  return validateFile(fileName, declaredType, bytes, voiceTypes);
}

export function sanitizeTaskFileName(fileName: string) {
  return fileName
    .replace(/^.*[\\/]/, "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 255);
}

function validateFile(
  fileName: string,
  declaredType: string,
  bytes: Uint8Array,
  allowed: Record<string, { contentType: string; signature: (bytes: Uint8Array) => boolean }>,
) {
  const cleanName = sanitizeTaskFileName(fileName);
  const extension = cleanName.slice(cleanName.lastIndexOf(".")).toLowerCase();
  const expected = allowed[extension];
  if (!cleanName || !expected || bytes.length === 0 || !expected.signature(bytes)) {
    return null;
  }

  const normalizedType = declaredType.split(";")[0].trim().toLowerCase();
  if (
    normalizedType &&
    normalizedType !== "application/octet-stream" &&
    normalizedType !== expected.contentType
  ) {
    return null;
  }
  return { fileName: cleanName, contentType: expected.contentType };
}

function startsWith(bytes: Uint8Array, signature: number[]) {
  return signature.every((byte, index) => bytes[index] === byte);
}

function isOleDocument(bytes: Uint8Array) {
  return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
}

function isZip(bytes: Uint8Array) {
  return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
}

function isJpeg(bytes: Uint8Array) {
  return startsWith(bytes, [0xff, 0xd8, 0xff]);
}

function isMp4(bytes: Uint8Array) {
  return ascii(bytes, 4, 4) === "ftyp";
}

function ascii(bytes: Uint8Array, offset: number, length: number) {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}
