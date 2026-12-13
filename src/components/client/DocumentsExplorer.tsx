"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { getDocumentExpiry } from "@/lib/documents/documentExpiry";
import { isDocumentObject, loadDocumentList, updateWorkspaceDocument } from "@/lib/documents/clientData";
import { captureDropSources, collectDroppedFiles } from "@/lib/documents/dropFiles";
import { folderTemplates, resolveFolderTemplateSelection, type FolderTemplateSelection } from "@/lib/documents/folderTemplates";
import { clientBusinessToday } from "@/lib/clientWorkspaceSelectors";
import DocumentMonitoring, { DocumentEditor, type Document, type Folder } from "./DocumentMonitoring";
import DocumentUpload, { loadDocumentOptions, type Named, type UploadPreset, type UploadPresetFile } from "./DocumentUpload";

type Version = {
  id: string;
  document_id: string;
  version_number: number;
  original_filename: string;
  checksum: string;
  content_type: string;
  size_bytes: number;
  uploaded_by: string;
  created_at: string;
};
type Link = { document_id: string; record_id: string };
type Lists = { documents: Document[]; versions: Version[]; links: Link[]; options: { team: Named[]; records: Named[] } };
type ItemRef = { kind: "folder" | "document"; id: string };
type Clipboard = { action: "copy" | "cut"; items: ItemRef[] };
type Panel = "library" | "upload" | "settings" | "properties" | "versions" | "links" | "monitoring" | "preview" | null;
type FolderDialog = { action: "create" | "rename" | "move"; id?: string; name: string; parentId: string };
type FileDialog = { action: "rename" | "move"; id: string; name: string; folderId: string };
type Preferences = {
  view: "list" | "grid";
  sort: "name" | "type" | "expiry";
  showMonitoring: boolean;
  useOriginalNames: boolean;
};
type ContextMenu = { x: number; y: number; target: ItemRef | null };
type Preview = { url: string; type: string; name: string; text?: string };

const defaultPreferences: Preferences = {
  view: "list", sort: "name", showMonitoring: true, useOriginalNames: true,
};

function isDocument(value: unknown): value is Document {
  return isDocumentObject(value) && typeof value.id === "string" &&
    (value.folder_id === null || typeof value.folder_id === "string") &&
    typeof value.display_name === "string" && typeof value.category === "string" &&
    (value.issue_date === null || typeof value.issue_date === "string") &&
    (value.expiry_date === null || typeof value.expiry_date === "string") &&
    (value.responsible_user_id === null || typeof value.responsible_user_id === "string") &&
    (value.archived_at === null || typeof value.archived_at === "string") &&
    (value.renewal_status === "none" || value.renewal_status === "pending" || value.renewal_status === "renewed");
}

function isVersion(value: unknown): value is Version {
  return isDocumentObject(value) && typeof value.id === "string" && typeof value.document_id === "string" &&
    typeof value.version_number === "number" && typeof value.original_filename === "string" &&
    typeof value.checksum === "string" && typeof value.content_type === "string" &&
    typeof value.size_bytes === "number" && typeof value.uploaded_by === "string" &&
    typeof value.created_at === "string";
}

function isLink(value: unknown): value is Link {
  return isDocumentObject(value) && typeof value.document_id === "string" && typeof value.record_id === "string";
}

function isPreferences(value: unknown): value is Preferences {
  return isDocumentObject(value) &&
    (value.view === "list" || value.view === "grid") &&
    (value.sort === "name" || value.sort === "type" || value.sort === "expiry") &&
    typeof value.showMonitoring === "boolean" &&
    typeof value.useOriginalNames === "boolean";
}

function ExplorerDialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return (
    <dialog ref={ref} aria-label={title} className="dm-explorer-dialog" onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}>
      <header className="dm-dialog-header">
        <h2 className="dm-section-heading">{title}</h2>
        <button type="button" aria-label={`Close ${title}`} onClick={onClose}>×</button>
      </header>
      <div className="dm-dialog-body">{children}</div>
    </dialog>
  );
}

function itemKey(item: ItemRef) {
  return `${item.kind}:${item.id}`;
}

export default function DocumentsExplorer({
  workspace,
  folders,
  createFolder,
  updateFolder,
  refreshFolders,
}: {
  workspace: string;
  folders: Folder[];
  createFolder: (name: string, parent: string | null, template: string | null) => Promise<string>;
  updateFolder: (folderId: string, operation: "rename" | "move" | "archive" | "restore", name: string | null, parentId: string | null) => Promise<void>;
  refreshFolders: () => Promise<void>;
}) {
  const [lists, setLists] = useState<Lists | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [history, setHistory] = useState<(string | null)[]>([null]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<Clipboard | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [viewOpen, setViewOpen] = useState(false);
  const [showRecycle, setShowRecycle] = useState(false);
  const [folderDialog, setFolderDialog] = useState<FolderDialog | null>(null);
  const [fileDialog, setFileDialog] = useState<FileDialog | null>(null);
  const [templateSelections, setTemplateSelections] = useState<string[]>([]);
  const [contextMenu, setContextMenu] = useState<ContextMenu | null>(null);
  const [preferencesState, setPreferencesState] = useState<{ workspace: string; value: Preferences } | null>(null);
  const [initialBatch, setInitialBatch] = useState<UploadPreset | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [linkSelections, setLinkSelections] = useState<string[]>([]);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [folderToDelete, setFolderToDelete] = useState<ItemRef | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const openedQueryFolder = useRef("");
  const today = clientBusinessToday();
  const preferences = preferencesState?.workspace === workspace ? preferencesState.value : defaultPreferences;

  const loadData = useCallback(async () => {
    const [documents, versions, links, options] = await Promise.all([
      loadDocumentList(workspace, "documents", isDocument),
      loadDocumentList(workspace, "versions", isVersion),
      loadDocumentList(workspace, "links", isLink),
      loadDocumentOptions(workspace),
    ]);
    return { documents, versions, links, options };
  }, [workspace]);

  const refresh = useCallback(async () => {
    setLists(await loadData());
  }, [loadData]);

  useEffect(() => {
    let active = true;
    void loadData().then((data) => {
      if (active) setLists(data);
    }).catch(() => {
      if (active) setError("Documents could not be loaded. Check Workspace access and try again.");
    });
    return () => { active = false; };
  }, [loadData]);

  useEffect(() => {
    let active = true;
    const frame = window.requestAnimationFrame(() => {
      try {
        const saved = localStorage.getItem(`dm.documents.preferences:${workspace}`);
        const value: unknown = saved ? JSON.parse(saved) : null;
        if (active) setPreferencesState({ workspace, value: isPreferences(value) ? value : defaultPreferences });
      } catch {
        if (active) {
          setError("Display preferences could not be loaded.");
          setPreferencesState({ workspace, value: defaultPreferences });
        }
      }
    });
    return () => {
      active = false;
      window.cancelAnimationFrame(frame);
    };
  }, [workspace]);

  useEffect(() => {
    if (!contextMenu) return;
    contextMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    function dismiss(event: PointerEvent) {
      if (!contextMenuRef.current?.contains(event.target as Node)) setContextMenu(null);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [contextMenu]);

  useEffect(() => {
    return () => { if (preview?.url) URL.revokeObjectURL(preview.url); };
  }, [preview?.url]);

  const activeFolders = folders.filter((folder) => !folder.archived_at);
  const selectedItems = useMemo(() => selectedKeys.map((key) => {
    const [kind, ...id] = key.split(":");
    return { kind: kind as ItemRef["kind"], id: id.join(":") };
  }), [selectedKeys]);
  const selectedDocument = lists?.documents.find((document) => selectedKeys.includes(itemKey({ kind: "document", id: document.id }))) ?? null;
  const selectedFolder = folders.find((folder) => selectedKeys.includes(itemKey({ kind: "folder", id: folder.id }))) ?? null;

  const currentPath = useMemo(() => {
    const path: Folder[] = [];
    const seen = new Set<string>();
    let id = currentFolder;
    while (id && !seen.has(id)) {
      seen.add(id);
      const folder = folders.find((item) => item.id === id);
      if (!folder) break;
      path.unshift(folder);
      id = folder.parent_id;
    }
    return path;
  }, [currentFolder, folders]);
  const mainFolders = activeFolders.filter((folder) => folder.parent_id === null);
  const selectedMainFolderId = currentPath[0]?.id ?? null;
  const folderDocumentCounts = useMemo(() => {
    const parents = new Map(folders.filter((folder) => !folder.archived_at).map((folder) => [folder.id, folder.parent_id]));
    const counts = new Map<string, number>();
    for (const document of lists?.documents ?? []) {
      if (document.archived_at) continue;
      const seen = new Set<string>();
      let id = document.folder_id;
      while (id && parents.has(id) && !seen.has(id)) {
        seen.add(id);
        counts.set(id, (counts.get(id) ?? 0) + 1);
        id = parents.get(id) ?? null;
      }
    }
    return counts;
  }, [folders, lists?.documents]);

  function folderLocation(folderId: string | null) {
    const path: string[] = [];
    const seen = new Set<string>();
    let id = folderId;
    while (id && !seen.has(id)) {
      seen.add(id);
      const folder = folders.find((item) => item.id === id);
      if (!folder) break;
      path.unshift(folder.name);
      id = folder.parent_id;
    }
    return path.join(" / ") || "Documents";
  }

  const currentFolders = (showRecycle ? folders.filter((folder) => Boolean(folder.archived_at)) :
    activeFolders.filter((folder) => search
      ? folder.name.toLowerCase().includes(search.toLowerCase())
      : folder.parent_id === currentFolder))
    .filter((folder) => !search || folder.name.toLowerCase().includes(search.toLowerCase()));
  const currentDocuments = (lists?.documents ?? []).filter((document) => {
    if (showRecycle !== Boolean(document.archived_at)) return false;
    if (!showRecycle && !search && document.folder_id !== currentFolder) return false;
    if (categoryFilter && !document.category.toLowerCase().includes(categoryFilter.toLowerCase())) return false;
    const documentVersions = (lists?.versions ?? []).filter((version) => version.document_id === document.id);
    const filename = documentVersions.map((version) => version.original_filename).join(" ");
    if (search && !`${document.display_name} ${document.category} ${filename}`.toLowerCase().includes(search.toLowerCase())) return false;
    if (statusFilter && getDocumentExpiry(document.expiry_date, today, [90, 60, 30, 7], document.renewal_status).status !== statusFilter &&
        document.renewal_status !== statusFilter) return false;
    return true;
  });
  const orderedDocuments = [...currentDocuments].sort((a, b) => {
    if (preferences.sort === "type") return a.category.localeCompare(b.category) || a.display_name.localeCompare(b.display_name);
    if (preferences.sort === "expiry") return (a.expiry_date ?? "9999").localeCompare(b.expiry_date ?? "9999") || a.display_name.localeCompare(b.display_name);
    return a.display_name.localeCompare(b.display_name);
  });
  const allRefs = selectedItems.filter((item) => item.kind === "folder" || item.kind === "document");

  function updatePreferences(patch: Partial<Preferences>) {
    const value = { ...preferences, ...patch };
    setPreferencesState({ workspace, value });
    try {
      localStorage.setItem(`dm.documents.preferences:${workspace}`, JSON.stringify(value));
    } catch {
      setError("Display preferences could not be saved.");
    }
  }

  function navigate(folderId: string | null, addHistory = true) {
    setCurrentFolder(folderId);
    setSelectedKeys([]);
    setShowRecycle(false);
    if (addHistory) {
      const next = [...history.slice(0, historyIndex + 1), folderId];
      setHistory(next);
      setHistoryIndex(next.length - 1);
    }
  }

  useEffect(() => {
    const folderId = new URLSearchParams(window.location.search).get("folder");
    if (!folderId) return;
    const key = `${workspace}:${folderId}`;
    if (openedQueryFolder.current === key) return;
    const frame = window.requestAnimationFrame(() => {
      openedQueryFolder.current = key;
      if (!folders.some((folder) => folder.id === folderId && !folder.archived_at)) {
        setError("The requested document folder is unavailable in this Workspace.");
        return;
      }
      setCurrentFolder(folderId);
      setSelectedKeys([]);
      setShowRecycle(false);
      setHistory([null, folderId]);
      setHistoryIndex(1);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [folders, workspace]);

  function selectItem(item: ItemRef, event?: React.MouseEvent) {
    const key = itemKey(item);
    setSelectedKeys((previous) => {
      if (event?.ctrlKey || event?.metaKey) {
        return previous.includes(key) ? previous.filter((entry) => entry !== key) : [...previous, key];
      }
      return [key];
    });
  }

  async function reviewDroppedFiles(sources: ReturnType<typeof captureDropSources>, destination: string | null) {
    setBusy(true);
    setError("");
    try {
      const files = await collectDroppedFiles(sources);
      setInitialBatch({
        id: crypto.randomUUID(),
        files: files.map(({ file, relativePath }) => ({ file, relativePath, folderId: destination })),
      });
      setPanel("upload");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The files could not be read.");
    } finally {
      setBusy(false);
    }
  }

  function openMenu(event: React.MouseEvent, target: ItemRef | null) {
    event.preventDefault();
    event.stopPropagation();
    if (target) {
      const key = itemKey(target);
      if (!selectedKeys.includes(key)) setSelectedKeys([key]);
    } else {
      setSelectedKeys([]);
    }
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 220)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 360)),
      target,
    });
  }

  function latestVersion(documentId: string) {
    return (lists?.versions ?? []).filter((version) => version.document_id === documentId)
      .sort((a, b) => b.version_number - a.version_number)[0];
  }

  function currentRecordIds(documentId: string) {
    return lists?.links.filter((link) => link.document_id === documentId).map((link) => link.record_id) ?? [];
  }

  async function runDocument(operation: object) {
    setBusy(true);
    setError("");
    try {
      await updateWorkspaceDocument(workspace, operation);
      await Promise.all([refresh(), refreshFolders()]);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The document operation could not be completed.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function openPreview(document: Document) {
    const version = latestVersion(document.id);
    if (!version) {
      setError("No downloadable version is available for this document.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/client/documents/download?workspace=${encodeURIComponent(workspace)}&version=${encodeURIComponent(version.id)}`);
      if (!response.ok) throw new Error("The document preview could not be loaded.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const text = version.content_type === "text/plain" ? await blob.text() : undefined;
      setPreview({ url, type: version.content_type, name: version.original_filename, text });
      setPanel("preview");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The document preview could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  function openItem(item: ItemRef) {
    if (item.kind === "folder") {
      navigate(item.id);
      return;
    }
    const document = lists?.documents.find((entry) => entry.id === item.id);
    if (document) void openPreview(document);
  }

  function selectedRefs(target?: ItemRef | null) {
    if (target && !selectedKeys.includes(itemKey(target))) return [target];
    return allRefs;
  }

  function handleAction(action: string) {
    const target = contextMenu?.target;
    const refs = selectedRefs(target);
    setContextMenu(null);
    if (action === "create-folder") {
      setFolderDialog({ action: "create", name: "", parentId: currentFolder ?? "" });
    } else if (action === "upload-files" || action === "upload-folder") {
      setPanel("upload");
    } else if (action === "refresh") {
      void Promise.all([refresh(), refreshFolders()]).catch(() => setError("Documents could not be refreshed."));
    } else if (action === "paste") {
      void paste();
    } else if (action === "open" && target) {
      openItem(target);
    } else if (action === "rename" && refs.length === 1) {
      const item = refs[0];
      if (item.kind === "folder") {
        const folder = folders.find((entry) => entry.id === item.id);
        if (folder) setFolderDialog({ action: "rename", id: folder.id, name: folder.name, parentId: folder.parent_id ?? "" });
      } else {
        const document = lists?.documents.find((entry) => entry.id === item.id);
        if (document) setFileDialog({ action: "rename", id: document.id, name: document.display_name, folderId: document.folder_id ?? "" });
      }
    } else if (action === "move" && refs.length === 1) {
      const item = refs[0];
      if (item.kind === "folder") {
        const folder = folders.find((entry) => entry.id === item.id);
        if (folder) setFolderDialog({ action: "move", id: folder.id, name: folder.name, parentId: folder.parent_id ?? "" });
      } else {
        const document = lists?.documents.find((entry) => entry.id === item.id);
        if (document) setFileDialog({ action: "move", id: document.id, name: document.display_name, folderId: document.folder_id ?? "" });
      }
    } else if ((action === "copy" || action === "cut") && refs.length > 0) {
      setClipboard({ action, items: refs });
    } else if (action === "delete" || action === "restore") {
      if (refs.some((item) => item.kind === "folder") && refs.length !== 1) {
        setError("Delete or restore one folder at a time.");
      } else if (action === "delete" && refs[0]?.kind === "folder") {
        if (!lists) setError("Wait for documents to load before deleting a folder.");
        else setFolderToDelete(refs[0]);
      } else {
        void changeDeletedState(refs, action === "delete");
      }
    } else if (action === "properties" && refs.length === 1) {
      setSelectedKeys([itemKey(refs[0])]);
      setPanel("properties");
    } else if (action === "versions" && target?.kind === "document") {
      setSelectedKeys([itemKey(target)]);
      setPanel("versions");
    } else if (action === "links" && target?.kind === "document") {
      const documentLinks = lists?.links.filter((link) => link.document_id === target.id).map((link) => link.record_id) ?? [];
      setLinkSelections(documentLinks);
      setSelectedKeys([itemKey(target)]);
      setPanel("links");
    } else if (action === "monitoring") {
      setPanel("monitoring");
    }
  }

  async function changeDeletedState(items: ItemRef[], deleted: boolean) {
    setBusy(true);
    setError("");
    try {
      for (const item of items) {
        if (item.kind === "folder") {
          await updateFolder(item.id, deleted ? "archive" : "restore", null, null);
        } else {
          await updateWorkspaceDocument(workspace, {
            operation: deleted ? "archive" : "restore",
            documentId: item.id,
          });
        }
      }
      setSelectedKeys([]);
      await Promise.all([refresh(), refreshFolders()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The item could not be moved to the Recycle Bin.");
    } finally {
      setBusy(false);
    }
  }

  async function queueDocumentCopy(document: Document, folderId: string | null, relativePath = ""): Promise<UploadPresetFile> {
    const version = latestVersion(document.id);
    if (!version) throw new Error(`No downloadable version is available for ${document.display_name}.`);
    const response = await fetch(`/api/client/documents/download?workspace=${encodeURIComponent(workspace)}&version=${encodeURIComponent(version.id)}`);
    if (!response.ok) throw new Error(`Could not copy ${document.display_name}.`);
    const blob = await response.blob();
    const file = new File([blob], version.original_filename, { type: version.content_type });
    return {
      file,
      folderId,
      relativePath,
      displayName: `Copy of ${document.display_name}`,
      category: document.category,
      issueDate: document.issue_date,
      expiryDate: document.expiry_date,
      responsibleId: document.responsible_user_id,
      recordIds: lists?.links.filter((link) => link.document_id === document.id).map((link) => link.record_id) ?? [],
    };
  }

  function descendantFolderIds(rootId: string) {
    const result = new Set<string>([rootId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of activeFolders) {
        if (folder.parent_id && result.has(folder.parent_id) && !result.has(folder.id)) {
          result.add(folder.id);
          changed = true;
        }
      }
    }
    return result;
  }

  async function cloneFolder(
    sourceId: string,
    targetParent: string | null,
    cloned: Map<string, string>,
    reservedNames: Map<string, Set<string>>,
  ): Promise<void> {
    if (cloned.has(sourceId)) return;
    const source = folders.find((folder) => folder.id === sourceId);
    if (!source) throw new Error("The source folder is unavailable.");
    const parentKey = targetParent ?? "";
    const names = reservedNames.get(parentKey) ?? new Set(
      activeFolders.filter((folder) => folder.parent_id === targetParent).map((folder) => folder.name.toLowerCase()),
    );
    const baseName = `${source.name} (Copy)`;
    let name = baseName;
    let suffix = 2;
    while (names.has(name.toLowerCase())) {
      name = `${baseName} ${suffix++}`;
    }
    names.add(name.toLowerCase());
    reservedNames.set(parentKey, names);
    const copiedId = await createFolder(name, targetParent, null);
    cloned.set(sourceId, copiedId);
    for (const child of activeFolders.filter((folder) => folder.parent_id === source.id)) {
      await cloneFolder(child.id, copiedId, cloned, reservedNames);
    }
  }

  async function moveItems(items: ItemRef[]) {
    const selectedFolders = new Set(items.filter((item) => item.kind === "folder").map((item) => item.id));
    const parents = new Map(folders.map((folder) => [folder.id, folder.parent_id]));
    function insideSelectedFolder(folderId: string | null) {
      const seen = new Set<string>();
      while (folderId && !seen.has(folderId)) {
        if (selectedFolders.has(folderId)) return true;
        seen.add(folderId);
        folderId = parents.get(folderId) ?? null;
      }
      return false;
    }

    for (const item of items) {
      if (item.kind === "folder") {
        if (!insideSelectedFolder(parents.get(item.id) ?? null)) {
          await updateFolder(item.id, "move", null, currentFolder);
        }
      } else {
        const document = lists?.documents.find((entry) => entry.id === item.id);
        if (!document || insideSelectedFolder(document.folder_id)) continue;
        await updateWorkspaceDocument(workspace, {
          operation: "metadata", renewal: document.renewal_status,
          metadata: {
            documentId: document.id, folderId: currentFolder, displayName: document.display_name,
            category: document.category, issueDate: document.issue_date, expiryDate: document.expiry_date,
            responsibleId: document.responsible_user_id, recordIds: currentRecordIds(document.id),
          },
        });
      }
    }
  }

  async function paste() {
    if (!clipboard?.items.length) {
      setError("Nothing is available to paste.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (clipboard.action === "cut") {
        await moveItems(clipboard.items);
        setClipboard(null);
        await Promise.all([refresh(), refreshFolders()]);
        return;
      }

      const selectedFolders = new Set(clipboard.items.filter((item) => item.kind === "folder").map((item) => item.id));
      const folderRoots = clipboard.items.filter((item) => item.kind === "folder").filter((item) => {
        let parentId = folders.find((folder) => folder.id === item.id)?.parent_id ?? null;
        while (parentId) {
          if (selectedFolders.has(parentId)) return false;
          parentId = folders.find((folder) => folder.id === parentId)?.parent_id ?? null;
        }
        return true;
      });
      const copiedDocuments = new Map<string, string | null>();
      for (const item of clipboard.items) {
        if (item.kind === "document") copiedDocuments.set(item.id, currentFolder);
      }
      for (const root of folderRoots) {
        for (const folderId of descendantFolderIds(root.id)) {
          for (const document of lists?.documents.filter((entry) => entry.folder_id === folderId && !entry.archived_at) ?? []) {
            copiedDocuments.set(document.id, document.folder_id);
          }
        }
      }
      if (copiedDocuments.size > 50) throw new Error("Copy up to 50 files at a time.");

      const sourceDocuments = [...copiedDocuments.keys()].map((id) => lists?.documents.find((document) => document.id === id))
        .filter((document): document is Document => Boolean(document));
      const preparedFiles = await Promise.all(sourceDocuments.map((document) => queueDocumentCopy(document, null)));
      const clonedFolders = new Map<string, string>();
      const reservedNames = new Map<string, Set<string>>();
      for (const root of folderRoots) await cloneFolder(root.id, currentFolder, clonedFolders, reservedNames);
      const files = preparedFiles.map((file, index) => {
        const sourceFolder = copiedDocuments.get(sourceDocuments[index]?.id ?? "");
        return { ...file, folderId: sourceFolder ? clonedFolders.get(sourceFolder) ?? currentFolder : currentFolder };
      });
      if (files.length) {
        setInitialBatch({ id: crypto.randomUUID(), files });
        setPanel("upload");
      }
      setClipboard(null);
      await Promise.all([refresh(), refreshFolders()]);
      if (!files.length) setError("Folder structure copied. The selected folder contains no active files.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The selected items could not be copied.");
    } finally {
      setBusy(false);
    }
  }

  async function moveSelectedHere() {
    if (!allRefs.length) return;
    setBusy(true);
    setError("");
    try {
      await moveItems(allRefs);
      setSelectedKeys([]);
      await Promise.all([refresh(), refreshFolders()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The selected items could not be moved.");
    } finally {
      setBusy(false);
    }
  }

  async function submitFolderDialog(event: React.FormEvent) {
    event.preventDefault();
    if (!folderDialog) return;
    setBusy(true);
    setError("");
    try {
      if (folderDialog.action === "create") {
        const created = await createFolder(folderDialog.name.trim(), currentFolder, null);
        await refreshFolders();
        navigate(created);
      } else if (folderDialog.id) {
        await updateFolder(
          folderDialog.id,
          folderDialog.action,
          folderDialog.action === "rename" ? folderDialog.name.trim() : null,
          folderDialog.action === "move" ? folderDialog.parentId || null : null,
        );
        await refreshFolders();
      }
      setFolderDialog(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The folder could not be changed.");
    } finally {
      setBusy(false);
    }
  }

  async function submitFileDialog(event: React.FormEvent) {
    event.preventDefault();
    if (!fileDialog) return;
    const document = lists?.documents.find((entry) => entry.id === fileDialog.id);
    if (!document) return;
    const success = await runDocument({
      operation: "metadata", renewal: document.renewal_status,
      metadata: {
        documentId: document.id,
        folderId: fileDialog.action === "move" ? fileDialog.folderId || null : document.folder_id,
        displayName: fileDialog.action === "rename" ? fileDialog.name.trim() : document.display_name,
        category: document.category, issueDate: document.issue_date, expiryDate: document.expiry_date,
        responsibleId: document.responsible_user_id, recordIds: currentRecordIds(document.id),
      },
    });
    if (success) setFileDialog(null);
  }

  async function applyTemplates() {
    const choices: FolderTemplateSelection[] = templateSelections.map((key) => {
      const [categoryId, childId] = key.split("/");
      return childId ? { categoryId, childId } : { categoryId };
    });
    const selections = resolveFolderTemplateSelection(choices);
    const current = new Map(folders.filter((folder) => folder.template_key && !folder.archived_at)
      .map((folder) => [folder.template_key!, folder.id]));
    setBusy(true);
    setError("");
    try {
      for (const category of selections) {
        const categoryId = current.get(category.id) ?? await createFolder(category.name, null, category.id);
        current.set(category.id, categoryId);
        for (const child of category.children) {
          const key = `${category.id}/${child.id}`;
          if (!current.has(key)) current.set(key, await createFolder(child.name, categoryId, key));
        }
      }
      setTemplateSelections([]);
      setPanel(null);
      await refreshFolders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Selected folders could not be added.");
    } finally {
      setBusy(false);
    }
  }

  async function saveLinks() {
    if (!selectedDocument || !lists) return;
    const existing = lists.links.filter((link) => link.document_id === selectedDocument.id).map((link) => link.record_id);
    const toRemove = existing.filter((id) => !linkSelections.includes(id));
    const toAdd = linkSelections.filter((id) => !existing.includes(id));
    setBusy(true);
    setError("");
    try {
      for (const recordId of toRemove) {
        await updateWorkspaceDocument(workspace, { operation: "unlink", documentId: selectedDocument.id, recordId });
      }
      for (const recordId of toAdd) {
        await updateWorkspaceDocument(workspace, { operation: "link", documentId: selectedDocument.id, recordId });
      }
      await refresh();
      setPanel(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Monitored Record links could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const buttonClass = "dm-control-text dm-toolbar-button";
  const selectedDocVersion = selectedDocument ? latestVersion(selectedDocument.id) : null;
  const menuVersion = contextMenu?.target?.kind === "document" ? latestVersion(contextMenu.target.id) : null;
  const disabledMoveTargets = new Set<string>();
  if (folderDialog?.action === "move" && folderDialog.id) {
    const addDescendants = (parent: string) => {
      for (const child of activeFolders.filter((folder) => folder.parent_id === parent)) {
        if (disabledMoveTargets.has(child.id)) continue;
        disabledMoveTargets.add(child.id);
        addDescendants(child.id);
      }
    };
    disabledMoveTargets.add(folderDialog.id);
    addDescendants(folderDialog.id);
  }

  return (
    <section className="dm-explorer" aria-label="Workspace Documents">
      {error && <p role="alert" className="dm-explorer-alert">{error}</p>}
      <div className="dm-explorer-toolbar" role="toolbar" aria-label="Documents toolbar">
        <button type="button" className={buttonClass} onClick={() => setFolderDialog({ action: "create", name: "", parentId: currentFolder ?? "" })}>＋ Create Folder</button>
        <button type="button" className={buttonClass} onClick={() => setPanel("library")}>Folder Library</button>
        <button type="button" className={buttonClass} onClick={() => setPanel("upload")}>↑ Upload</button>
        <button type="button" className={buttonClass} aria-expanded={searchOpen} onClick={() => setSearchOpen((open) => !open)}>⌕ Search</button>
        <button type="button" className={buttonClass} aria-expanded={viewOpen} onClick={() => setViewOpen((open) => !open)}>View</button>
        <button type="button" className={`${buttonClass} ${showRecycle ? "is-selected" : ""}`} aria-pressed={showRecycle}
          onClick={() => { setShowRecycle((current) => !current); setCurrentFolder(null); setSelectedKeys([]); }}>Recycle Bin</button>
        <button type="button" className={buttonClass} onClick={() => setPanel("settings")}>Settings</button>
        <button type="button" className={buttonClass} onClick={() => setPanel("monitoring")}>Monitoring</button>
        <button type="button" className={`${buttonClass} dm-toolbar-refresh`} disabled={busy}
          onClick={() => { void Promise.all([refresh(), refreshFolders()]).catch(() => setError("Documents could not be refreshed.")); }}>Refresh</button>
      </div>

      {searchOpen && <div className="dm-explorer-search" role="search">
        <label>Search files and folders <input autoFocus type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label>Category <input value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} /></label>
        <label>Status <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="">All statuses</option><option value="current">Current</option><option value="expiring_soon">Expiring soon</option>
          <option value="expired">Expired</option><option value="no_expiry">No expiry</option><option value="pending">Renewal pending</option>
        </select></label>
        <button type="button" className="dm-control-text" onClick={() => { setSearch(""); setCategoryFilter(""); setStatusFilter(""); }}>Clear filters</button>
      </div>}

      {viewOpen && <div className="dm-view-menu" role="menu" aria-label="View options">
        <button role="menuitemradio" type="button" aria-checked={preferences.view === "list"} onClick={() => { updatePreferences({ view: "list" }); setViewOpen(false); }}>List view</button>
        <button role="menuitemradio" type="button" aria-checked={preferences.view === "grid"} onClick={() => { updatePreferences({ view: "grid" }); setViewOpen(false); }}>Grid view</button>
        <label>Sort by <select value={preferences.sort} onChange={(event) => {
          const value = event.target.value;
          if (value === "name" || value === "type" || value === "expiry") updatePreferences({ sort: value });
        }}><option value="name">Name</option><option value="type">Type</option><option value="expiry">Expiry date</option></select></label>
      </div>}

      <div className="dm-explorer-location">
        <div className="dm-history-buttons">
          <button type="button" aria-label="Back" title="Back" disabled={historyIndex <= 0} onClick={() => {
            const index = historyIndex - 1;
            setHistoryIndex(index);
            navigate(history[index] ?? null, false);
          }}>←</button>
          <button type="button" aria-label="Forward" title="Forward" disabled={historyIndex >= history.length - 1} onClick={() => {
            const index = historyIndex + 1;
            setHistoryIndex(index);
            navigate(history[index] ?? null, false);
          }}>→</button>
        </div>
        <nav className="dm-breadcrumbs" aria-label="Folder path">
          <button type="button" onClick={() => navigate(null)}>{showRecycle ? "Recycle Bin" : "Documents"}</button>
          {!showRecycle && currentPath.map((folder) => <span key={folder.id}>
            <span aria-hidden="true">›</span><button type="button" onClick={() => navigate(folder.id)}>{folder.name}</button>
          </span>)}
        </nav>
        <span className="dm-item-count">{currentFolders.length} folders · {orderedDocuments.length} files</span>
      </div>

      <div className="dm-explorer-body">
        <aside className="dm-explorer-sidebar" aria-label="Folder navigation">
          <button type="button" className={`dm-tree-item ${currentFolder === null && !showRecycle ? "is-active" : ""}`} onClick={() => navigate(null)}>▣ Documents</button>
          <ul className="dm-tree-root">{mainFolders.map((folder) => <li key={folder.id}>
            <button type="button"
              className={`dm-tree-item ${selectedMainFolderId === folder.id ? "is-active" : ""}`}
              aria-current={selectedMainFolderId === folder.id ? "page" : undefined}
              onClick={() => navigate(folder.id)}
              onContextMenu={(event) => openMenu(event, { kind: "folder", id: folder.id })}>▸ {folder.name}</button>
          </li>)}</ul>
          <button type="button" className={`dm-tree-item ${showRecycle ? "is-active" : ""}`} onClick={() => { setShowRecycle(true); setCurrentFolder(null); }}>♲ Recycle Bin</button>
        </aside>
        <main className={`dm-explorer-content${draggingFiles ? " dm-drop-active" : ""}`}
          aria-label={showRecycle ? "Recycle Bin contents" : "Folder contents"} tabIndex={0}
          onDragOver={(event) => {
            if (!Array.from(event.dataTransfer.types).includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = showRecycle || busy ? "none" : "copy";
            if (!showRecycle && !busy) setDraggingFiles(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDraggingFiles(false);
          }}
          onDrop={(event) => {
            if (!Array.from(event.dataTransfer.types).includes("Files")) return;
            event.preventDefault();
            setDraggingFiles(false);
            if (showRecycle || busy) {
              setError(showRecycle ? "Files cannot be uploaded to the Recycle Bin." : "Wait for the current operation to finish.");
              return;
            }
            void reviewDroppedFiles(captureDropSources(event.dataTransfer.items), currentFolder);
          }}
          onPaste={(event) => {
            const target = event.target as HTMLElement;
            if (showRecycle || busy || target.closest("input, textarea, select, [contenteditable='true']")) return;
            const sources = captureDropSources(event.clipboardData.items);
            if (!sources.length) return;
            event.preventDefault();
            void reviewDroppedFiles(sources, currentFolder);
          }}
          onContextMenu={(event) => {
            if ((event.target as HTMLElement).closest("[data-explorer-item]")) return;
            openMenu(event, null);
          }}>
          {lists === null ? <p role="status">Loading files…</p> : (
            <>
              {showRecycle && <p className="dm-recycle-note">Deleted items can be restored for 30 days. Permanent deletion is disabled.</p>}
              {preferences.view === "grid" && currentFolders.length > 0 && (
                <div className="dm-explorer-grid">
                  {currentFolders.map((folder) => <div data-explorer-item key={folder.id}
                    className={`dm-explorer-item ${selectedKeys.includes(itemKey({ kind: "folder", id: folder.id })) ? "is-selected" : ""}`}
                    onContextMenu={(event) => openMenu(event, { kind: "folder", id: folder.id })}>
                    <button type="button" className="dm-explorer-item-main" aria-pressed={selectedKeys.includes(itemKey({ kind: "folder", id: folder.id }))}
                      onClick={(event) => selectItem({ kind: "folder", id: folder.id }, event)}
                      onDoubleClick={() => { if (!showRecycle) navigate(folder.id); }}
                      onKeyDown={(event) => { if (!showRecycle && event.key === "Enter") navigate(folder.id); }}>
                      <span className="dm-item-icon" aria-hidden="true">📁</span>
                      <span className="dm-item-name">{folder.name}{showRecycle ? " · Deleted" : ""}</span>
                      <span className="dm-item-meta">{search ? folderLocation(folder.parent_id) : "Folder"}</span>
                    </button>
                    <button type="button" className="dm-item-more" aria-label={`More options for ${folder.name}`} aria-haspopup="menu"
                      onClick={(event) => openMenu(event, { kind: "folder", id: folder.id })}>⋯</button>
                  </div>)}
                </div>
              )}
              {preferences.view === "list" ? (
                <div className="dm-file-list-wrap">
                  <table className="dm-file-list">
                    <thead><tr>
                      <th scope="col">Name</th>
                      <th scope="col">Type</th>
                      <th scope="col">Documents</th>
                      {preferences.showMonitoring && <th scope="col" className="dm-monitor-status-column">Status</th>}
                      <th scope="col" title="Date the latest version was uploaded">Date Uploaded</th>
                      {preferences.showMonitoring && <th scope="col" className="dm-expiry-column">Expiry Date</th>}
                      <th scope="col" className="dm-responsible-column">Responsible Person</th>
                      {search && <th scope="col">Location</th>}
                      <th scope="col"><span className="sr-only">Actions</span></th>
                    </tr></thead>
                    <tbody>
                      {currentFolders.map((folder) => {
                        const selected = selectedKeys.includes(itemKey({ kind: "folder", id: folder.id }));
                        return <tr key={folder.id} data-explorer-item aria-selected={selected}
                          onContextMenu={(event) => openMenu(event, { kind: "folder", id: folder.id })}>
                          <td><button type="button" className="dm-file-name" aria-pressed={selected}
                            onClick={(event) => selectItem({ kind: "folder", id: folder.id }, event)}
                            onDoubleClick={() => { if (!showRecycle) navigate(folder.id); }}
                            onKeyDown={(event) => { if (!showRecycle && event.key === "Enter") navigate(folder.id); }}>
                            <span className="dm-item-icon" aria-hidden="true">📁</span>
                            <span>{folder.name}{showRecycle ? " · Deleted" : ""}</span>
                          </button></td>
                          <td>Folder</td>
                          <td>{folderDocumentCounts.get(folder.id) ?? 0}</td>
                          {preferences.showMonitoring && <td className="dm-monitor-status-column" />}
                          <td />
                          {preferences.showMonitoring && <td className="dm-expiry-column" />}
                          <td className="dm-responsible-column" />
                          {search && <td>{folderLocation(folder.parent_id)}</td>}
                          <td><button type="button" className="dm-item-more" aria-label={`More options for ${folder.name}`} aria-haspopup="menu"
                            onClick={(event) => openMenu(event, { kind: "folder", id: folder.id })}>⋯</button></td>
                        </tr>;
                      })}
                      {orderedDocuments.map((document) => {
                        const version = latestVersion(document.id);
                        const expiry = getDocumentExpiry(document.expiry_date, today, [90, 60, 30, 7], document.renewal_status);
                        const selected = selectedKeys.includes(itemKey({ kind: "document", id: document.id }));
                        return <tr key={document.id} data-explorer-item aria-selected={selected}
                          onContextMenu={(event) => openMenu(event, { kind: "document", id: document.id })}>
                          <td><button type="button" className="dm-file-name" aria-pressed={selected}
                            onClick={(event) => selectItem({ kind: "document", id: document.id }, event)}
                            onDoubleClick={() => void openPreview(document)}
                            onKeyDown={(event) => { if (event.key === "Enter") void openPreview(document); }}>
                            <span className="dm-item-icon" aria-hidden="true">📄</span>
                            <span>{document.display_name}{showRecycle ? " · Deleted" : ""}</span>
                          </button></td>
                          <td>{document.category || version?.content_type || "Document"}</td>
                          <td />
                          {preferences.showMonitoring && <td className="dm-monitor-status-column">{document.archived_at ? "Deleted" : expiry.status.replaceAll("_", " ")}</td>}
                          <td>{version?.created_at.slice(0, 10) ?? ""}</td>
                          {preferences.showMonitoring && <td className="dm-expiry-column">{document.expiry_date ?? "Not set"}</td>}
                          <td className="dm-responsible-column">{lists?.options.team.find((member) => member.id === document.responsible_user_id)?.name ?? "Unassigned"}</td>
                          {search && <td>{folderLocation(document.folder_id)}</td>}
                          <td><button type="button" className="dm-item-more" aria-label={`More options for ${document.display_name}`} aria-haspopup="menu"
                            onClick={(event) => openMenu(event, { kind: "document", id: document.id })}>⋯</button></td>
                        </tr>;
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="dm-explorer-grid">
                  {orderedDocuments.map((document) => {
                    const version = latestVersion(document.id);
                    const expiry = getDocumentExpiry(document.expiry_date, today, [90, 60, 30, 7], document.renewal_status);
                    return <div data-explorer-item key={document.id}
                      className={`dm-explorer-item dm-file-card ${selectedKeys.includes(itemKey({ kind: "document", id: document.id })) ? "is-selected" : ""}`}
                      onContextMenu={(event) => openMenu(event, { kind: "document", id: document.id })}>
                      <button type="button" className="dm-explorer-item-main" aria-pressed={selectedKeys.includes(itemKey({ kind: "document", id: document.id }))}
                        onClick={(event) => selectItem({ kind: "document", id: document.id }, event)}
                        onDoubleClick={() => void openPreview(document)}
                        onKeyDown={(event) => { if (event.key === "Enter") void openPreview(document); }}>
                        <span className="dm-item-icon" aria-hidden="true">📄</span>
                        <span className="dm-item-name">{document.display_name}{showRecycle ? " · Deleted" : ""}</span>
                        <span className="dm-item-meta">{version?.content_type ?? "Document"}{preferences.showMonitoring ? ` · ${expiry.status.replaceAll("_", " ")}` : ""}
                          {search ? ` · ${folderLocation(document.folder_id)}` : ""}</span>
                      </button>
                      <button type="button" className="dm-item-more" aria-label={`More options for ${document.display_name}`} aria-haspopup="menu"
                        onClick={(event) => openMenu(event, { kind: "document", id: document.id })}>⋯</button>
                    </div>;
                  })}
                </div>
              )}
              {!currentFolders.length && !orderedDocuments.length && <p className="dm-empty-folder">
                {search || categoryFilter || statusFilter ? "No items match these filters." : showRecycle ? "The Recycle Bin is empty." : "This folder is empty. Create a folder or upload files to get started."}
              </p>}
            </>
          )}
        </main>
      </div>

      {selectedKeys.length > 0 && <div className="dm-selection-bar" role="status">
        {selectedKeys.length} selected <button type="button" onClick={() => setSelectedKeys([])}>Clear selection</button>
        {!showRecycle && <>
          <button type="button" onClick={() => handleAction("cut")}>Cut</button>
          <button type="button" onClick={() => handleAction("copy")}>Copy</button>
          <button type="button" disabled={busy} onClick={() => void moveSelectedHere()}>Move here</button>
        </>}
        <button type="button" onClick={() => handleAction(showRecycle ? "restore" : "delete")}>{showRecycle ? "Restore" : "Delete"}</button>
      </div>}

      {contextMenu && <div ref={contextMenuRef} role="menu" aria-label={contextMenu.target ? "Item actions" : "Folder actions"}
        className="dm-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }}
        onKeyDown={(event) => { if (event.key === "Escape") setContextMenu(null); }}>
        {contextMenu.target === null ? <>
          <button role="menuitem" type="button" onClick={() => handleAction("create-folder")}>Create Folder</button>
          <button role="menuitem" type="button" onClick={() => handleAction("upload-files")}>Upload Files</button>
          <button role="menuitem" type="button" onClick={() => handleAction("upload-folder")}>Upload Folder</button>
          <button role="menuitem" type="button" disabled={!clipboard} onClick={() => handleAction("paste")}>Paste</button>
          <button role="menuitem" type="button" onClick={() => handleAction("refresh")}>Refresh</button>
        </> : contextMenu.target.kind === "folder" ? <>
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("open")}>Open</button>}
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("rename")}>Rename</button>}
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("move")}>Move</button>}
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("copy")}>Copy</button>}
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("cut")}>Cut</button>}
          <button role="menuitem" type="button" onClick={() => handleAction(showRecycle ? "restore" : "delete")}>{showRecycle ? "Restore" : "Delete"}</button>
          <button role="menuitem" type="button" onClick={() => handleAction("properties")}>Properties</button>
        </> : <>
          <button role="menuitem" type="button" onClick={() => handleAction("open")}>Open / Preview</button>
          {!showRecycle && menuVersion && <a role="menuitem"
            href={`/api/client/documents/download?workspace=${encodeURIComponent(workspace)}&version=${encodeURIComponent(menuVersion.id)}`}>Download</a>}
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("links")}>Link to Monitored Record</button>}
          <button role="menuitem" type="button" onClick={() => handleAction("monitoring")}>Document Monitoring</button>
          <button role="menuitem" type="button" onClick={() => handleAction("versions")}>Version History</button>
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("rename")}>Rename</button>}
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("copy")}>Copy</button>}
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("cut")}>Cut</button>}
          {!showRecycle && <button role="menuitem" type="button" onClick={() => handleAction("move")}>Move</button>}
          <button role="menuitem" type="button" onClick={() => handleAction(showRecycle ? "restore" : "delete")}>{showRecycle ? "Restore" : "Delete"}</button>
          <button role="menuitem" type="button" onClick={() => handleAction("properties")}>Properties</button>
        </>}
      </div>}

      {folderToDelete && <ExplorerDialog title="Delete folder" onClose={() => setFolderToDelete(null)}>
        <p>Delete {folders.find((folder) => folder.id === folderToDelete.id)?.name} and its contents?</p>
        <p>{folderDocumentCounts.get(folderToDelete.id) ?? 0} active {folderDocumentCounts.get(folderToDelete.id) === 1 ? "document" : "documents"}, including those in subfolders, will be moved to the Recycle Bin. The count may change if another user edits the folder.</p>
        <div className="dm-dialog-actions">
          <button type="button" onClick={() => setFolderToDelete(null)}>Cancel</button>
          <button type="button" disabled={busy} onClick={() => {
            const item = folderToDelete;
            setFolderToDelete(null);
            void changeDeletedState([item], true);
          }}>Delete</button>
        </div>
      </ExplorerDialog>}

      {folderDialog && <ExplorerDialog title={folderDialog.action === "create" ? "Create folder" : folderDialog.action === "rename" ? "Rename folder" : "Move folder"}
        onClose={() => setFolderDialog(null)}>
        <form className="dm-form-grid" onSubmit={(event) => void submitFolderDialog(event)}>
          {folderDialog.action !== "move" ? <label>Folder name<input autoFocus required maxLength={200} value={folderDialog.name}
            onChange={(event) => setFolderDialog((state) => state ? { ...state, name: event.target.value } : null)} /></label> :
            <label>New location<select value={folderDialog.parentId} onChange={(event) => setFolderDialog((state) => state ? { ...state, parentId: event.target.value } : null)}>
              <option value="">Documents (root)</option>{activeFolders.filter((folder) => !disabledMoveTargets.has(folder.id)).map((folder) =>
                <option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select></label>}
          {folderDialog.action === "create" && <p className="dm-supporting-text">Created in {currentPath.map((folder) => folder.name).join(" / ") || "Documents"}.</p>}
          <div className="dm-dialog-actions"><button type="button" onClick={() => setFolderDialog(null)}>Cancel</button><button type="submit" disabled={busy}>{folderDialog.action === "create" ? "Create" : "Save"}</button></div>
        </form>
      </ExplorerDialog>}

      {fileDialog && <ExplorerDialog title={fileDialog.action === "rename" ? "Rename file" : "Move file"} onClose={() => setFileDialog(null)}>
        <form className="dm-form-grid" onSubmit={(event) => void submitFileDialog(event)}>
          {fileDialog.action === "rename" ? <label>File name<input autoFocus required maxLength={200} value={fileDialog.name}
            onChange={(event) => setFileDialog((state) => state ? { ...state, name: event.target.value } : null)} /></label> :
            <label>New location<select value={fileDialog.folderId} onChange={(event) => setFileDialog((state) => state ? { ...state, folderId: event.target.value } : null)}>
              <option value="">Unfiled</option>{activeFolders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select></label>}
          <div className="dm-dialog-actions"><button type="button" onClick={() => setFileDialog(null)}>Cancel</button><button type="submit" disabled={busy}>Save</button></div>
        </form>
      </ExplorerDialog>}

      {panel === "library" && <ExplorerDialog title="Folder Library" onClose={() => setPanel(null)}>
        <p className="dm-supporting-text">Select categories or subfolders. Nothing is created until you choose Add selected folders.</p>
        <div className="dm-template-grid">{folderTemplates.map((category) => <fieldset key={category.id}>
          <legend><label><input type="checkbox" checked={templateSelections.includes(category.id)}
            onChange={(event) => setTemplateSelections((previous) => event.target.checked
              ? [...previous.filter((key) => !key.startsWith(`${category.id}/`)), category.id]
              : previous.filter((key) => key !== category.id))} /> {category.name}</label></legend>
          {category.children.map((child) => {
            const key = `${category.id}/${child.id}`;
            return <label key={key}><input type="checkbox" checked={templateSelections.includes(category.id) || templateSelections.includes(key)}
              disabled={templateSelections.includes(category.id)} onChange={(event) => setTemplateSelections((previous) =>
                event.target.checked ? [...previous, key] : previous.filter((entry) => entry !== key))} /> {child.name}</label>;
          })}
        </fieldset>)}</div>
        <div className="dm-dialog-actions"><span>{templateSelections.length} selected</span><button type="button" onClick={() => setPanel(null)}>Cancel</button>
          <button type="button" disabled={busy || templateSelections.length === 0} onClick={() => void applyTemplates()}>Add selected folders</button></div>
      </ExplorerDialog>}

      {panel === "upload" && <ExplorerDialog title="Upload files" onClose={() => setPanel(null)}>
        {!lists ? <p role="status">Loading upload options…</p> :
          <DocumentUpload workspace={workspace} folders={folders} versions={lists.versions} activeDocumentIds={lists.documents.filter((document) => !document.archived_at).map((document) => document.id)} options={lists.options}
            createFolder={createFolder} defaultFolderId={currentFolder} initialBatch={initialBatch}
            onInitialBatchConsumed={(id) => setInitialBatch((batch) => batch?.id === id ? null : batch)}
            useOriginalNames={preferences.useOriginalNames}
            refresh={async () => { await Promise.all([refresh(), refreshFolders()]); }} />}
      </ExplorerDialog>}

      {panel === "settings" && <ExplorerDialog title="Documents settings" onClose={() => setPanel(null)}>
        <div className="dm-settings-list">
          <label>Default view<select value={preferences.view} onChange={(event) => {
            const value = event.target.value;
            if (value === "list" || value === "grid") updatePreferences({ view: value });
          }}><option value="list">List</option><option value="grid">Grid</option></select></label>
          <label>Sort by<select value={preferences.sort} onChange={(event) => {
            const value = event.target.value;
            if (value === "name" || value === "type" || value === "expiry") updatePreferences({ sort: value });
          }}><option value="name">Name</option><option value="type">Category</option><option value="expiry">Expiry date</option></select></label>
          <label className="dm-check-setting"><input type="checkbox" checked={preferences.showMonitoring} onChange={(event) => updatePreferences({ showMonitoring: event.target.checked })} /> Show monitoring status and expiry</label>
          <label className="dm-check-setting"><input type="checkbox" checked={preferences.useOriginalNames} onChange={(event) => updatePreferences({ useOriginalNames: event.target.checked })} /> Use original filenames for new display names</label>
          <p>Uploads always require review. Duplicate detection and confirmation cannot be disabled.</p>
          <p>Recycle Bin items can be restored for 30 days. Permanent deletion is disabled.</p>
          <button type="button" onClick={() => { setPanel("library"); }}>Folder templates…</button>
        </div>
      </ExplorerDialog>}

      {panel === "properties" && selectedDocument && lists && <ExplorerDialog title="Document properties" onClose={() => setPanel(null)}>
        <dl className="dm-properties">
          <div><dt>Original file</dt><dd>{selectedDocVersion?.original_filename ?? "Unavailable"}</dd></div>
          <div><dt>File type</dt><dd>{selectedDocVersion?.content_type ?? "Unknown"}</dd></div>
          <div><dt>Size</dt><dd>{selectedDocVersion ? `${Math.ceil(selectedDocVersion.size_bytes / 1024)} KB` : "Unknown"}</dd></div>
          <div><dt>Next reminder</dt><dd>Not configured</dd></div>
          <div><dt>Replacement date</dt><dd>Not configured</dd></div>
        </dl>
        <DocumentEditor document={selectedDocument} folders={folders} team={lists.options.team} busy={busy}
          save={runDocument} cancel={() => setPanel(null)} />
      </ExplorerDialog>}

      {panel === "properties" && selectedFolder && <ExplorerDialog title="Folder properties" onClose={() => setPanel(null)}>
        <dl className="dm-properties">
          <div><dt>Name</dt><dd>{selectedFolder.name}</dd></div>
          <div><dt>Location</dt><dd>{folders.find((folder) => folder.id === selectedFolder.parent_id)?.name ?? "Documents"}</dd></div>
          <div><dt>Folder library template</dt><dd>{selectedFolder.template_key ?? "Custom folder"}</dd></div>
          <div><dt>Status</dt><dd>{selectedFolder.archived_at ? "In Recycle Bin" : "Available"}</dd></div>
        </dl>
      </ExplorerDialog>}

      {panel === "versions" && selectedDocument && <ExplorerDialog title={`Version history · ${selectedDocument.display_name}`} onClose={() => setPanel(null)}>
        <ol className="dm-version-list">{(lists?.versions ?? []).filter((version) => version.document_id === selectedDocument.id)
          .sort((a, b) => b.version_number - a.version_number).map((version) => <li key={version.id}>
            <span>Version {version.version_number} · {version.original_filename} · {version.content_type}</span>
            <a href={`/api/client/documents/download?workspace=${encodeURIComponent(workspace)}&version=${encodeURIComponent(version.id)}`}>Download</a>
          </li>)}</ol>
      </ExplorerDialog>}

      {panel === "links" && selectedDocument && <ExplorerDialog title={`Monitored Record links · ${selectedDocument.display_name}`} onClose={() => setPanel(null)}>
        <p className="dm-supporting-text">Links are limited to records in this Workspace. Removing a link does not delete the file.</p>
        <div className="dm-link-list">{lists?.options.records.map((record) => <label key={record.id}>
          <input type="checkbox" checked={linkSelections.includes(record.id)} disabled={busy}
            onChange={(event) => setLinkSelections((previous) => event.target.checked
              ? [...previous, record.id] : previous.filter((id) => id !== record.id))} /> {record.name}
        </label>)}</div>
        <div className="dm-dialog-actions"><button type="button" onClick={() => setPanel(null)}>Cancel</button>
          <button type="button" disabled={busy} onClick={() => void saveLinks()}>Save links</button></div>
      </ExplorerDialog>}

      {panel === "monitoring" && <ExplorerDialog title="Document monitoring" onClose={() => setPanel(null)}>
        <DocumentMonitoring workspace={workspace} folders={folders} createFolder={createFolder}
          refreshFolders={refreshFolders} includeUpload={false} />
      </ExplorerDialog>}

      {panel === "preview" && preview && <ExplorerDialog title={`Preview · ${preview.name}`} onClose={() => { setPanel(null); setPreview(null); }}>
        {preview.type.startsWith("image/") ? <Image className="dm-image-preview" src={preview.url} alt={preview.name} width={1280} height={960} unoptimized /> :
          preview.type === "application/pdf" ? <iframe className="dm-pdf-preview" src={preview.url} title={preview.name} /> :
            preview.text !== undefined ? <pre className="dm-text-preview">{preview.text}</pre> :
              <p>Preview is not available for this file type. <a href={preview.url} download={preview.name}>Download instead</a></p>}
      </ExplorerDialog>}

    </section>
  );
}
