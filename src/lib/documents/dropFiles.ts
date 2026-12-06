export type DroppedFile = { file: File; relativePath: string };

type DropSource = { entry: FileSystemEntry | null; file: File | null };

export function captureDropSources(items: DataTransferItemList): DropSource[] {
  return Array.from(items).filter((item) => item.kind === "file").map((item) => ({
    entry: typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null,
    file: item.getAsFile(),
  }));
}

export async function collectDroppedFiles(sources: DropSource[], limit = 50): Promise<DroppedFile[]> {
  const files: DroppedFile[] = [];
  async function visit(entry: FileSystemEntry, path: string): Promise<void> {
    const relativePath = path ? `${path}/${entry.name}` : entry.name;
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((resolve, reject) => fileEntry.file(resolve, reject));
      files.push({ file, relativePath: path ? relativePath : "" });
      if (files.length > limit) throw new Error(`Choose at most ${limit} files.`);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await visit(child, relativePath);
      }
    } else {
      throw new Error("An item could not be read. Choose files or use Browse Folder.");
    }
  }
  for (const source of sources) {
    if (source.entry) await visit(source.entry, "");
    else if (source.file) {
      files.push({ file: source.file, relativePath: "" });
      if (files.length > limit) throw new Error(`Choose at most ${limit} files.`);
    } else throw new Error("An item could not be read. Choose files or use Browse Folder.");
  }
  if (!files.length) throw new Error("No files were found. Empty folders cannot be uploaded.");
  return files;
}
