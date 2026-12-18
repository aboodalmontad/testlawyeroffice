import {
  ARCHIVE_HANDLES_STORE_NAME,
  ARCHIVE_JOURNAL_STORE_NAME,
  ARCHIVE_LOGS_STORE_NAME,
  ARCHIVE_MANIFEST_STORE_NAME,
  ARCHIVE_TOMBSTONES_STORE_NAME,
  get_db,
} from "./db";
import type { Case } from "../types";
import type {
  ArchiveDiskScanResult,
  ArchiveFileSystemAdapter,
  ArchiveManifestEntry,
  ArchiveScannedDiskFile,
  ArchiveStateStore,
  ArchiveSyncJournal,
  ArchiveSyncLogEntry,
  ArchiveTombstoneEntry,
  ArchiveWriteResult,
} from "./localArchiveTypes";

const IGNORED_SYSTEM_FILES = new Set([
  ".ds_store",
  "thumbs.db",
  "desktop.ini",
  ".localized",
]);

export function isIgnoredSystemFile(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return !lower || IGNORED_SYSTEM_FILES.has(lower) || lower.startsWith("~$");
}

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function sanitizeArchiveSegment(
  rawName: string,
  fallback = "بدون_اسم",
  maxLength = 120,
): string {
  const cleaned = String(rawName || "")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/g, "")
    .slice(0, maxLength)
    .replace(/[. ]+$/g, "")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return fallback;
  }
  const baseWithoutExt = cleaned.split(".")[0] || cleaned;
  if (WINDOWS_RESERVED_NAMES.test(baseWithoutExt)) {
    return `_${cleaned}`.slice(0, maxLength);
  }
  return cleaned;
}

export function normalizeArchiveMatchKey(name: string): string {
  return sanitizeArchiveSegment(name, "", 190)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function buildCaseArchiveFolderName(caseItem: Case): string {
  const subjectPart = sanitizeArchiveSegment(caseItem.subject, "قضية", 80);
  const parts: string[] = [subjectPart];

  const opponent = String(caseItem.opponent_name || "")
    .replace(/\s+/g, " ")
    .trim();
  if (opponent) {
    parts.push(`ضد ${opponent}`);
  }

  const stageParts: string[] = [];
  for (const st of caseItem.stages || []) {
    const stSegments: string[] = [];
    const court = String(st.court || "")
      .replace(/\s+/g, " ")
      .trim();
    const caseNum = String(st.case_number || "")
      .replace(/\s+/g, " ")
      .trim();
    const decNum = String(st.decision_number || "")
      .replace(/\s+/g, " ")
      .trim();
    const decDateRaw = String(st.decision_date || "").trim();
    const decDate = decDateRaw ? decDateRaw.split("T")[0].slice(0, 10) : "";

    if (court && court !== "غير محدد") {
      stSegments.push(court);
    }
    if (caseNum) {
      stSegments.push(`أساس ${caseNum}`);
    }
    if (decNum) {
      stSegments.push(`قرار ${decNum}`);
    } else if (decDate) {
      stSegments.push(`حسم ${decDate}`);
    }

    if (stSegments.length > 0) {
      stageParts.push(stSegments.join(" "));
    }
  }
  if (stageParts.length > 0) {
    parts.push(stageParts.join(" ، "));
  }

  return sanitizeArchiveSegment(parts.join(" - "), "قضية", 190);
}

export function buildArchiveRelativePath(
  clientName: string,
  caseFolderOrSubject: string,
  fileName: string,
): string {
  const clientFolder = sanitizeArchiveSegment(clientName, "موكل", 120);
  const caseFolder = sanitizeArchiveSegment(caseFolderOrSubject, "قضية", 190);
  const safeFileName = sanitizeArchiveSegment(fileName, "document", 120);
  return `${clientFolder}/${caseFolder}/${safeFileName}`;
}

export function inferMimeTypeFromName(fileName: string): string {
  const ext = fileName.includes(".")
    ? fileName.split(".").pop()?.toLowerCase() || ""
    : "";
  const map: Record<string, string> = {
    pdf: "application/pdf",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    txt: "text/plain",
    csv: "text/csv",
    json: "application/json",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    bmp: "image/bmp",
    zip: "application/zip",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    mp4: "video/mp4",
  };
  return map[ext] || "application/octet-stream";
}

export async function computeSha256(
  data: Blob | ArrayBuffer | Uint8Array,
): Promise<string> {
  let buffer: ArrayBuffer;
  if (data instanceof ArrayBuffer) {
    buffer = data;
  } else if (data instanceof Uint8Array) {
    buffer = data.buffer.slice(
      data.byteOffset,
      data.byteOffset + data.byteLength,
    ) as ArrayBuffer;
  } else {
    buffer = await data.arrayBuffer();
  }

  const subtle =
    typeof globalThis !== "undefined" ? globalThis.crypto?.subtle : undefined;
  if (!subtle) {
    throw new Error("Web Crypto SHA-256 غير متاح في هذه البيئة.");
  }

  const digest = await subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function buildManifestPathMap(
  knownEntries?: Record<string, ArchiveManifestEntry>,
): Map<string, ArchiveManifestEntry> {
  const byPath = new Map<string, ArchiveManifestEntry>();
  if (!knownEntries) return byPath;
  for (const entry of Object.values(knownEntries)) {
    if (entry?.relativePath) {
      byPath.set(entry.relativePath, entry);
    }
  }
  return byPath;
}

export function canReuseIndexedDiskHash(
  size: number,
  lastModified: number,
  known?: ArchiveManifestEntry,
  forceFullVerify?: boolean,
): boolean {
  if (forceFullVerify || !known || !known.sha256) return false;
  if (known.size !== size || known.lastModified !== lastModified) return false;
  // Avoid same-second/rapid-write timestamp collisions on coarse filesystems
  return Date.now() - lastModified > 2500;
}

const activeArchiveSyncLocks = new Set<string>();

export function isArchiveSyncInProgress(officeKey: string): boolean {
  return activeArchiveSyncLocks.has(officeKey || "local");
}

export async function runWithArchiveSyncLock<T>(
  officeKey: string,
  task: () => Promise<T>,
): Promise<{ skipped: true; result?: undefined } | { skipped: false; result: T }> {
  const key = officeKey || "local";
  if (activeArchiveSyncLocks.has(key)) {
    return { skipped: true };
  }
  activeArchiveSyncLocks.add(key);
  try {
    const result = await task();
    return { skipped: false, result };
  } finally {
    activeArchiveSyncLocks.delete(key);
  }
}

export function isEmbeddedIframe(): boolean {
  try {
    return typeof window !== "undefined" && window.self !== window.top;
  } catch {
    return true;
  }
}

export function isCrossOriginPickerError(err: unknown): boolean {
  const name = String((err as any)?.name || "");
  const message = String((err as any)?.message || "").toLowerCase();
  return (
    name === "SecurityError" ||
    message.includes("cross origin sub frame") ||
    message.includes("cross-origin") ||
    message.includes("sub frame")
  );
}

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as any).showDirectoryPicker === "function"
  );
}

export async function pickArchiveDirectoryHandle(): Promise<FileSystemDirectoryHandle> {
  if (!isFileSystemAccessSupported()) {
    throw new Error(
      "المتصفح الحالي لا يدعم الوصول المباشر للمجلدات (File System Access API).",
    );
  }
  const picker = (window as any).showDirectoryPicker;
  return await picker({ mode: "readwrite" });
}

export class BrowserFsaArchiveAdapter implements ArchiveFileSystemAdapter {
  readonly isReadOnly = false;
  readonly rootName: string;
  private readonly rootHandle: FileSystemDirectoryHandle;

  constructor(rootHandle: FileSystemDirectoryHandle) {
    this.rootHandle = rootHandle;
    this.rootName = rootHandle.name || "الأرشيف المحلي";
  }

  async checkPermission(
    mode: "read" | "readwrite",
  ): Promise<"granted" | "prompt" | "denied" | "unsupported"> {
    try {
      const fn = (this.rootHandle as any).queryPermission;
      if (typeof fn !== "function") return "unsupported";
      return await fn.call(this.rootHandle, { mode });
    } catch {
      return "denied";
    }
  }

  async requestPermission(
    mode: "read" | "readwrite",
  ): Promise<"granted" | "denied" | "unsupported"> {
    try {
      const fn = (this.rootHandle as any).requestPermission;
      if (typeof fn !== "function") return "unsupported";
      const res = await fn.call(this.rootHandle, { mode });
      return res === "granted" ? "granted" : "denied";
    } catch {
      return "denied";
    }
  }

  private async resolveFileHandle(
    relativePath: string,
    createDirs: boolean,
    createFile: boolean,
  ): Promise<{
    caseDir: FileSystemDirectoryHandle;
    fileHandle: FileSystemFileHandle;
    fileName: string;
  } | null> {
    const parts = relativePath.split("/").filter(Boolean);
    if (parts.length !== 3) {
      throw new Error(`مسار أرشيف غير صالح: ${relativePath}`);
    }
    const [clientFolder, caseFolder, fileName] = parts;
    try {
      const clientDir = await this.rootHandle.getDirectoryHandle(clientFolder, {
        create: createDirs,
      });
      const caseDir = await clientDir.getDirectoryHandle(caseFolder, {
        create: createDirs,
      });
      const fileHandle = await caseDir.getFileHandle(fileName, {
        create: createFile,
      });
      return { caseDir, fileHandle, fileName };
    } catch (err: any) {
      if (err?.name === "NotFoundError" && !createFile) {
        return null;
      }
      throw err;
    }
  }

  async scanArchive(
    knownEntries?: Record<string, ArchiveManifestEntry>,
    options?: { forceFullVerify?: boolean },
  ): Promise<ArchiveDiskScanResult> {
    const files: ArchiveScannedDiskFile[] = [];
    const scanErrors: string[] = [];
    const knownByPath = buildManifestPathMap(knownEntries);

    const perm = await this.checkPermission("readwrite");
    if (perm !== "granted") {
      return {
        scanComplete: false,
        permissionValid: false,
        isReadOnly: false,
        rootName: this.rootName,
        files: [],
        scanErrors: ["فقد التطبيق صلاحية الوصول إلى مجلد الأرشيف."],
      };
    }

    try {
      const rootEntries = (this.rootHandle as any).entries();
      for await (const [clientName, clientEntry] of rootEntries) {
        if (clientEntry.kind !== "directory") continue;
        if (clientName.startsWith(".")) continue;
        try {
          const clientEntries = clientEntry.entries();
          for await (const [caseName, caseEntry] of clientEntries) {
            if (caseEntry.kind !== "directory") continue;
            if (caseName.startsWith(".")) continue;
            try {
              const caseEntries = caseEntry.entries();
              for await (const [fileName, fileEntry] of caseEntries) {
                if (fileEntry.kind !== "file") continue;
                if (isIgnoredSystemFile(fileName)) continue;
                try {
                  const file = await (fileEntry as FileSystemFileHandle).getFile();
                  const relativePath = `${clientName}/${caseName}/${fileName}`;
                  const known = knownByPath.get(relativePath);
                  const reuseHash = canReuseIndexedDiskHash(
                    file.size,
                    file.lastModified,
                    known,
                    options?.forceFullVerify,
                  );
                  const sha256 = reuseHash
                    ? known!.sha256
                    : await computeSha256(file);
                  files.push({
                    clientFolder: clientName,
                    caseFolder: caseName,
                    fileName,
                    relativePath,
                    size: file.size,
                    lastModified: file.lastModified,
                    type: file.type || inferMimeTypeFromName(fileName),
                    sha256,
                    reusedIndexedHash: reuseHash,
                  });
                } catch (fileErr: any) {
                  scanErrors.push(
                    `تعذر قراءة الملف ${clientName}/${caseName}/${fileName}: ${fileErr?.message || fileErr}`,
                  );
                }
              }
            } catch (caseErr: any) {
              scanErrors.push(
                `تعذر فحص مجلد القضية ${clientName}/${caseName}: ${caseErr?.message || caseErr}`,
              );
            }
          }
        } catch (clientErr: any) {
          scanErrors.push(
            `تعذر فحص مجلد الموكل ${clientName}: ${clientErr?.message || clientErr}`,
          );
        }
      }
    } catch (rootErr: any) {
      return {
        scanComplete: false,
        permissionValid: false,
        isReadOnly: false,
        rootName: this.rootName,
        files: [],
        scanErrors: [
          `تعذر فحص مجلد الأرشيف الرئيسي: ${rootErr?.message || rootErr}`,
        ],
      };
    }

    return {
      scanComplete: scanErrors.length === 0,
      permissionValid: true,
      isReadOnly: false,
      rootName: this.rootName,
      files,
      scanErrors,
    };
  }

  async readFile(relativePath: string): Promise<File | null> {
    const resolved = await this.resolveFileHandle(relativePath, false, false);
    if (!resolved) return null;
    const rawFile = await resolved.fileHandle.getFile();
    const type = rawFile.type || inferMimeTypeFromName(resolved.fileName);
    if (rawFile.type === type) return rawFile;
    return new File([rawFile], resolved.fileName, {
      type,
      lastModified: rawFile.lastModified,
    });
  }

  async ensureDirectory(
    clientFolder: string,
    caseFolder?: string,
  ): Promise<void> {
    const safeClient = sanitizeArchiveSegment(clientFolder, "موكل", 120);
    const clientDir = await this.rootHandle.getDirectoryHandle(safeClient, {
      create: true,
    });
    if (caseFolder) {
      const safeCase = sanitizeArchiveSegment(caseFolder, "قضية", 190);
      await clientDir.getDirectoryHandle(safeCase, { create: true });
    }
  }

  async writeFile(
    relativePath: string,
    file: File | Blob,
  ): Promise<ArchiveWriteResult> {
    const resolved = await this.resolveFileHandle(relativePath, true, true);
    if (!resolved) {
      throw new Error(`تعذر إنشاء الملف في المسار: ${relativePath}`);
    }
    const writable = await resolved.fileHandle.createWritable();
    try {
      await writable.write(file);
    } finally {
      await writable.close();
    }
    const written = await resolved.fileHandle.getFile();
    const sha256 = await computeSha256(written);
    return {
      size: written.size,
      lastModified: written.lastModified,
      sha256,
    };
  }

  async deleteFile(relativePath: string): Promise<boolean> {
    const parts = relativePath.split("/").filter(Boolean);
    if (parts.length !== 3) {
      throw new Error(`مسار أرشيف غير صالح للحذف: ${relativePath}`);
    }
    const [clientFolder, caseFolder, fileName] = parts;
    try {
      const clientDir = await this.rootHandle.getDirectoryHandle(clientFolder, {
        create: false,
      });
      const caseDir = await clientDir.getDirectoryHandle(caseFolder, {
        create: false,
      });
      await caseDir.removeEntry(fileName);
      const stillExists = await this.fileExists(relativePath);
      return !stillExists;
    } catch (err: any) {
      if (err?.name === "NotFoundError") {
        return true;
      }
      throw err;
    }
  }

  async fileExists(relativePath: string): Promise<boolean> {
    try {
      const resolved = await this.resolveFileHandle(relativePath, false, false);
      return resolved !== null;
    } catch {
      return false;
    }
  }
}

export class ReadOnlyFileListArchiveAdapter implements ArchiveFileSystemAdapter {
  readonly isReadOnly = true;
  readonly rootName: string;
  private readonly fileMap = new Map<string, File>();
  private readonly scanned: ArchiveScannedDiskFile[] = [];
  private prepared = false;

  constructor(files: FileList | File[], rootName = "مجلد الأرشيف (قراءة فقط)") {
    const list = Array.from(files);
    let detectedRoot = rootName;
    for (const file of list) {
      const rel = ((file as any).webkitRelativePath || file.name) as string;
      const parts = rel.split("/").filter(Boolean);
      // Expected: [rootFolder, clientFolder, caseFolder, fileName]
      if (parts.length === 4) {
        detectedRoot = parts[0];
        const [, clientFolder, caseFolder, fileName] = parts;
        if (!isIgnoredSystemFile(fileName)) {
          const normalizedPath = `${clientFolder}/${caseFolder}/${fileName}`;
          this.fileMap.set(normalizedPath, file);
        }
      } else if (parts.length === 3) {
        const [clientFolder, caseFolder, fileName] = parts;
        if (!isIgnoredSystemFile(fileName)) {
          const normalizedPath = `${clientFolder}/${caseFolder}/${fileName}`;
          this.fileMap.set(normalizedPath, file);
        }
      }
    }
    this.rootName = detectedRoot;
  }

  async checkPermission(
    mode: "read" | "readwrite",
  ): Promise<"granted" | "prompt" | "denied" | "unsupported"> {
    return mode === "read" ? "granted" : "unsupported";
  }

  async requestPermission(
    mode: "read" | "readwrite",
  ): Promise<"granted" | "denied" | "unsupported"> {
    return mode === "read" ? "granted" : "unsupported";
  }

  async scanArchive(
    knownEntries?: Record<string, ArchiveManifestEntry>,
    options?: { forceFullVerify?: boolean },
  ): Promise<ArchiveDiskScanResult> {
    if (!this.prepared || options?.forceFullVerify) {
      this.scanned.length = 0;
      const knownByPath = buildManifestPathMap(knownEntries);
      for (const [relativePath, file] of this.fileMap.entries()) {
        const [clientFolder, caseFolder, fileName] = relativePath.split("/");
        const known = knownByPath.get(relativePath);
        const reuseHash = canReuseIndexedDiskHash(
          file.size,
          file.lastModified,
          known,
          options?.forceFullVerify,
        );
        const sha256 = reuseHash
          ? known!.sha256
          : await computeSha256(file);
        this.scanned.push({
          clientFolder,
          caseFolder,
          fileName,
          relativePath,
          size: file.size,
          lastModified: file.lastModified,
          type: file.type || inferMimeTypeFromName(fileName),
          sha256,
          reusedIndexedHash: reuseHash,
        });
      }
      this.prepared = true;
    }

    return {
      scanComplete: true,
      permissionValid: true,
      isReadOnly: true,
      rootName: this.rootName,
      files: [...this.scanned],
      scanErrors: [],
    };
  }

  async readFile(relativePath: string): Promise<File | null> {
    return this.fileMap.get(relativePath) || null;
  }

  async writeFile(): Promise<ArchiveWriteResult> {
    throw new Error(
      "المتصفح الحالي يعمل بوضع القراءة فقط ولا يدعم الكتابة المباشرة في مجلد الجهاز.",
    );
  }

  async deleteFile(): Promise<boolean> {
    throw new Error(
      "المتصفح الحالي يعمل بوضع القراءة فقط ولا يدعم حذف الملفات من مجلد الجهاز.",
    );
  }

  async fileExists(relativePath: string): Promise<boolean> {
    return this.fileMap.has(relativePath);
  }
}

export async function saveArchiveDirectoryHandle(
  officeKey: string,
  handle: FileSystemDirectoryHandle,
): Promise<void> {
  const db = await get_db();
  await db.put(ARCHIVE_HANDLES_STORE_NAME, handle, officeKey);
}

export async function loadArchiveDirectoryHandle(
  officeKey: string,
): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await get_db();
    return (await db.get(ARCHIVE_HANDLES_STORE_NAME, officeKey)) || null;
  } catch {
    return null;
  }
}

export async function clearArchiveDirectoryHandle(
  officeKey: string,
): Promise<void> {
  try {
    const db = await get_db();
    await db.delete(ARCHIVE_HANDLES_STORE_NAME, officeKey);
  } catch {
    // ignore
  }
}

export class IndexedDbArchiveStateStore implements ArchiveStateStore {
  private readonly officeKey: string;

  constructor(officeKey: string) {
    this.officeKey = officeKey || "local";
  }

  async getManifest(): Promise<Record<string, ArchiveManifestEntry>> {
    const db = await get_db();
    return (await db.get(ARCHIVE_MANIFEST_STORE_NAME, this.officeKey)) || {};
  }

  async saveManifest(
    manifest: Record<string, ArchiveManifestEntry>,
  ): Promise<void> {
    const db = await get_db();
    await db.put(ARCHIVE_MANIFEST_STORE_NAME, manifest, this.officeKey);
  }

  async getTombstones(): Promise<ArchiveTombstoneEntry[]> {
    const db = await get_db();
    return (await db.get(ARCHIVE_TOMBSTONES_STORE_NAME, this.officeKey)) || [];
  }

  async saveTombstones(tombstones: ArchiveTombstoneEntry[]): Promise<void> {
    const db = await get_db();
    await db.put(ARCHIVE_TOMBSTONES_STORE_NAME, tombstones, this.officeKey);
  }

  async getJournal(): Promise<ArchiveSyncJournal | null> {
    const db = await get_db();
    return (await db.get(ARCHIVE_JOURNAL_STORE_NAME, this.officeKey)) || null;
  }

  async saveJournal(journal: ArchiveSyncJournal | null): Promise<void> {
    const db = await get_db();
    if (journal === null) {
      await db.delete(ARCHIVE_JOURNAL_STORE_NAME, this.officeKey);
    } else {
      await db.put(ARCHIVE_JOURNAL_STORE_NAME, journal, this.officeKey);
    }
  }

  async getLogs(): Promise<ArchiveSyncLogEntry[]> {
    try {
      const db = await get_db();
      return (await db.get(ARCHIVE_LOGS_STORE_NAME, this.officeKey)) || [];
    } catch {
      return [];
    }
  }

  async appendLogs(entries: ArchiveSyncLogEntry[]): Promise<void> {
    if (!entries || entries.length === 0) return;
    const db = await get_db();
    const existing: ArchiveSyncLogEntry[] =
      (await db.get(ARCHIVE_LOGS_STORE_NAME, this.officeKey)) || [];
    const combined = [...entries, ...existing].slice(0, 1000);
    await db.put(ARCHIVE_LOGS_STORE_NAME, combined, this.officeKey);
  }

  async markLogRestored(logId: string, restoredAt: string): Promise<void> {
    const db = await get_db();
    const existing: ArchiveSyncLogEntry[] =
      (await db.get(ARCHIVE_LOGS_STORE_NAME, this.officeKey)) || [];
    const updated = existing.map((item) =>
      item.id === logId ? { ...item, restoredAt } : item,
    );
    await db.put(ARCHIVE_LOGS_STORE_NAME, updated, this.officeKey);
  }

  async clearLogs(): Promise<void> {
    const db = await get_db();
    await db.delete(ARCHIVE_LOGS_STORE_NAME, this.officeKey);
  }
}
