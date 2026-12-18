import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CaseDocument, Client } from "../types";
import {
  buildCaseArchiveFolderName,
  buildManifestPathMap,
  canReuseIndexedDiskHash,
  computeSha256,
  inferMimeTypeFromName,
  isIgnoredSystemFile,
} from "../utils/localArchiveAdapter";
import {
  confirmPendingArchiveDeletions,
  resolveArchiveConflict,
  restoreArchiveLogEntry,
  runLocalArchiveSync,
} from "../utils/localArchiveSyncEngine";
import type {
  AppDocumentBridge,
  ArchiveDiskScanResult,
  ArchiveFileSystemAdapter,
  ArchiveManifestEntry,
  ArchiveScannedDiskFile,
  ArchiveStateStore,
  ArchiveSyncJournal,
  ArchiveSyncLogEntry,
  ArchiveTombstoneEntry,
  ArchiveWriteResult,
} from "../utils/localArchiveTypes";

class NodeFsArchiveAdapter implements ArchiveFileSystemAdapter {
  readonly isReadOnly: boolean;
  readonly rootName: string;
  private readonly rootDir: string;
  public permission: "granted" | "prompt" | "denied" = "granted";
  public simulateScanFailure = false;
  public writeCount = 0;
  public deleteCount = 0;
  public scanHashComputeCount = 0;

  constructor(rootDir: string, isReadOnly = false) {
    this.rootDir = rootDir;
    this.isReadOnly = isReadOnly;
    this.rootName = path.basename(rootDir);
  }

  async checkPermission(
    mode: "read" | "readwrite",
  ): Promise<"granted" | "prompt" | "denied" | "unsupported"> {
    if (this.isReadOnly && mode === "readwrite") return "unsupported";
    return this.permission;
  }

  async requestPermission(
    mode: "read" | "readwrite",
  ): Promise<"granted" | "denied" | "unsupported"> {
    if (this.isReadOnly && mode === "readwrite") return "unsupported";
    return this.permission === "granted" ? "granted" : "denied";
  }

  private resolveSafePath(relativePath: string): string {
    const parts = relativePath.split("/").filter(Boolean);
    if (parts.length !== 3) {
      throw new Error(`Invalid archive relative path: ${relativePath}`);
    }
    const target = path.resolve(this.rootDir, ...parts);
    const rootResolved = path.resolve(this.rootDir);
    if (!target.startsWith(rootResolved + path.sep)) {
      throw new Error("Path traversal blocked");
    }
    return target;
  }

  async scanArchive(
    knownEntries?: Record<string, ArchiveManifestEntry>,
    options?: { forceFullVerify?: boolean },
  ): Promise<ArchiveDiskScanResult> {
    if (this.permission !== "granted") {
      return {
        scanComplete: false,
        permissionValid: false,
        isReadOnly: this.isReadOnly,
        rootName: this.rootName,
        files: [],
        scanErrors: ["تم رفض صلاحية الوصول للمجلد."],
      };
    }

    if (this.simulateScanFailure) {
      return {
        scanComplete: false,
        permissionValid: true,
        isReadOnly: this.isReadOnly,
        rootName: this.rootName,
        files: [],
        scanErrors: ["تعذر قراءة أحد مجلدات الأرشيف أثناء الفحص."],
      };
    }

    const files: ArchiveScannedDiskFile[] = [];
    const knownByPath = buildManifestPathMap(knownEntries);
    const clientEntries = await fs.readdir(this.rootDir, {
      withFileTypes: true,
    });

    for (const clientEnt of clientEntries) {
      if (!clientEnt.isDirectory() || clientEnt.name.startsWith(".")) continue;
      const clientDir = path.join(this.rootDir, clientEnt.name);
      const caseEntries = await fs.readdir(clientDir, { withFileTypes: true });
      for (const caseEnt of caseEntries) {
        if (!caseEnt.isDirectory() || caseEnt.name.startsWith(".")) continue;
        const caseDir = path.join(clientDir, caseEnt.name);
        const fileEntries = await fs.readdir(caseDir, { withFileTypes: true });
        for (const fileEnt of fileEntries) {
          if (!fileEnt.isFile() || isIgnoredSystemFile(fileEnt.name)) continue;
          const fullPath = path.join(caseDir, fileEnt.name);
          const stat = await fs.stat(fullPath);
          const relativePath = `${clientEnt.name}/${caseEnt.name}/${fileEnt.name}`;
          const known = knownByPath.get(relativePath);
          const reuseHash = canReuseIndexedDiskHash(
            stat.size,
            stat.mtimeMs,
            known,
            options?.forceFullVerify,
          );
          let sha256: string;
          if (reuseHash) {
            sha256 = known!.sha256;
          } else {
            const buf = await fs.readFile(fullPath);
            sha256 = await computeSha256(
              new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
            );
            this.scanHashComputeCount++;
          }
          files.push({
            clientFolder: clientEnt.name,
            caseFolder: caseEnt.name,
            fileName: fileEnt.name,
            relativePath,
            size: stat.size,
            lastModified: stat.mtimeMs,
            type: inferMimeTypeFromName(fileEnt.name),
            sha256,
            reusedIndexedHash: reuseHash,
          });
        }
      }
    }

    return {
      scanComplete: true,
      permissionValid: true,
      isReadOnly: this.isReadOnly,
      rootName: this.rootName,
      files,
      scanErrors: [],
    };
  }

  async readFile(relativePath: string): Promise<File | null> {
    try {
      const fullPath = this.resolveSafePath(relativePath);
      const buf = await fs.readFile(fullPath);
      const stat = await fs.stat(fullPath);
      const fileName = path.basename(fullPath);
      return new File(
        [new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)],
        fileName,
        {
          type: inferMimeTypeFromName(fileName),
          lastModified: stat.mtimeMs,
        },
      );
    } catch (err: any) {
      if (err?.code === "ENOENT") return null;
      throw err;
    }
  }

  async writeFile(
    relativePath: string,
    file: File | Blob,
  ): Promise<ArchiveWriteResult> {
    if (this.isReadOnly) throw new Error("ReadOnly mode");
    const fullPath = this.resolveSafePath(relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    const ab = await file.arrayBuffer();
    const u8 = new Uint8Array(ab);
    await fs.writeFile(fullPath, u8);
    this.writeCount++;
    const stat = await fs.stat(fullPath);
    const sha256 = await computeSha256(u8);
    return {
      size: stat.size,
      lastModified: stat.mtimeMs,
      sha256,
    };
  }

  async deleteFile(relativePath: string): Promise<boolean> {
    if (this.isReadOnly) throw new Error("ReadOnly mode");
    const fullPath = this.resolveSafePath(relativePath);
    try {
      await fs.unlink(fullPath);
      this.deleteCount++;
      return true;
    } catch (err: any) {
      if (err?.code === "ENOENT") return true;
      throw err;
    }
  }

  async fileExists(relativePath: string): Promise<boolean> {
    try {
      const fullPath = this.resolveSafePath(relativePath);
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  async ensureDirectory(
    clientFolder: string,
    caseFolder?: string,
  ): Promise<void> {
    if (this.isReadOnly) throw new Error("ReadOnly mode");
    const target = caseFolder
      ? path.resolve(this.rootDir, clientFolder, caseFolder)
      : path.resolve(this.rootDir, clientFolder);
    const rootResolved = path.resolve(this.rootDir);
    if (!target.startsWith(rootResolved + path.sep)) {
      throw new Error("Path traversal blocked");
    }
    await fs.mkdir(target, { recursive: true });
  }
}

class MemoryArchiveStateStore implements ArchiveStateStore {
  manifest: Record<string, ArchiveManifestEntry> = {};
  tombstones: ArchiveTombstoneEntry[] = [];
  journal: ArchiveSyncJournal | null = null;
  logs: ArchiveSyncLogEntry[] = [];

  async getManifest() {
    return structuredClone(this.manifest);
  }
  async saveManifest(m: Record<string, ArchiveManifestEntry>) {
    this.manifest = structuredClone(m);
  }
  async getTombstones() {
    return structuredClone(this.tombstones);
  }
  async saveTombstones(t: ArchiveTombstoneEntry[]) {
    this.tombstones = structuredClone(t);
  }
  async getJournal() {
    return structuredClone(this.journal);
  }
  async saveJournal(j: ArchiveSyncJournal | null) {
    this.journal = structuredClone(j);
  }
  async getLogs() {
    return structuredClone(this.logs);
  }
  async appendLogs(entries: ArchiveSyncLogEntry[]) {
    this.logs = [...structuredClone(entries), ...this.logs].slice(0, 1000);
  }
  async markLogRestored(logId: string, restoredAt: string) {
    this.logs = this.logs.map((l) =>
      l.id === logId ? { ...l, restoredAt } : l,
    );
  }
  async clearLogs() {
    this.logs = [];
  }
}

class MemoryAppBridge implements AppDocumentBridge {
  clients: Client[];
  documents: CaseDocument[] = [];
  deletedDocIds: string[] = [];
  files = new Map<string, File>();
  public localOnlyMode = false;
  private seq = 1;

  constructor(clients: Client[], localOnlyMode = false) {
    this.clients = clients;
    this.localOnlyMode = localOnlyMode;
  }

  getClients() {
    return this.clients;
  }
  getDocuments() {
    return this.documents;
  }
  getDeletedDocIds() {
    return this.deletedDocIds;
  }
  async getDocumentFile(docId: string) {
    return this.files.get(docId);
  }

  async addDocumentFromDisk(caseId: string, file: File): Promise<CaseDocument> {
    const id = `doc-${this.seq++}`;
    const now = new Date().toISOString();
    const doc: CaseDocument = {
      id,
      case_id: caseId,
      user_id: "user-1",
      name: file.name,
      type: file.type || inferMimeTypeFromName(file.name),
      size: file.size,
      added_at: now,
      storage_path: this.localOnlyMode ? "" : `user-1/${caseId}/${id}`,
      local_state: this.localOnlyMode
        ? "synced"
        : file.size > 5 * 1024 * 1024
          ? "error"
          : "pending_upload",
      updated_at: now,
    };
    this.files.set(id, file);
    this.documents.push(doc);
    return doc;
  }

  async updateDocumentFromDisk(
    docId: string,
    file: File,
  ): Promise<CaseDocument | null> {
    const idx = this.documents.findIndex((d) => d.id === docId);
    if (idx === -1) return null;
    this.files.set(docId, file);
    const updated: CaseDocument = {
      ...this.documents[idx],
      name: file.name,
      type: file.type || this.documents[idx].type,
      size: file.size,
      updated_at: new Date().toISOString(),
      local_state: this.localOnlyMode
        ? "synced"
        : file.size > 5 * 1024 * 1024
          ? "error"
          : "pending_upload",
    };
    this.documents[idx] = updated;
    return updated;
  }

  async moveOrRenameDocumentInApp(
    docId: string,
    targetCaseId: string,
    file?: File,
  ): Promise<CaseDocument | null> {
    const idx = this.documents.findIndex((d) => d.id === docId);
    if (idx === -1) return null;
    if (file) {
      this.files.set(docId, file);
    }
    const moved: CaseDocument = {
      ...this.documents[idx],
      case_id: targetCaseId,
      name: file?.name || this.documents[idx].name,
      type: file?.type || this.documents[idx].type,
      size: file ? file.size : this.documents[idx].size,
      updated_at: new Date().toISOString(),
      local_state: this.localOnlyMode
        ? "synced"
        : this.documents[idx].local_state,
    };
    this.documents[idx] = moved;
    return moved;
  }

  async deleteDocumentFromApp(doc: CaseDocument): Promise<void> {
    this.files.delete(doc.id);
    this.documents = this.documents.filter((d) => d.id !== doc.id);
    if (!this.localOnlyMode && !this.deletedDocIds.includes(doc.id)) {
      this.deletedDocIds.push(doc.id);
    }
  }
}

function createSampleClients(): Client[] {
  return [
    {
      id: "client-1",
      name: "أحمد محمد",
      contact_info: "0999111222",
      cases: [
        {
          id: "case-1",
          client_id: "client-1",
          client_name: "أحمد محمد",
          subject: "دعوى إخلاء مأجور",
          opponent_name: "خالد سعيد",
          stages: [],
          fee_agreement: "",
          status: "active",
        },
        {
          id: "case-2",
          client_id: "client-1",
          client_name: "أحمد محمد",
          subject: "دعوى تثبيت بيع عقاري",
          opponent_name: "سمير محمود",
          stages: [],
          fee_agreement: "",
          status: "active",
        },
      ],
    },
  ];
}

const SAMPLE_CLIENTS_TEMPLATE = createSampleClients();
const CASE1_FOLDER = buildCaseArchiveFolderName(
  SAMPLE_CLIENTS_TEMPLATE[0].cases[0],
);
const CASE2_FOLDER = buildCaseArchiveFolderName(
  SAMPLE_CLIENTS_TEMPLATE[0].cases[1],
);

async function withTempArchive(
  fn: (ctx: {
    tempDir: string;
    adapter: NodeFsArchiveAdapter;
    stateStore: MemoryArchiveStateStore;
    appBridge: MemoryAppBridge;
  }) => Promise<void>,
) {
  const tempDir = await fs.mkdtemp(
    path.join(os.tmpdir(), "lawyer-archive-test-"),
  );
  try {
    const adapter = new NodeFsArchiveAdapter(tempDir);
    const stateStore = new MemoryArchiveStateStore();
    const appBridge = new MemoryAppBridge(createSampleClients());
    await fn({ tempDir, adapter, stateStore, appBridge });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

test("1. إضافة وثيقة من التطبيق والتحقق من ظهورها على الجهاز بالهيكل الحصري", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const file = new File(["محتوى الوكالة الرسمية"], "وكالة_عدلية.txt", {
      type: "text/plain",
    });
    const doc = await appBridge.addDocumentFromDisk("case-1", file);

    const summary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary.newCount, 1);
    assert.equal(summary.failedCount, 0);

    const expectedPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "وكالة_عدلية.txt",
    );
    const diskContent = await fs.readFile(expectedPath, "utf8");
    assert.equal(diskContent, "محتوى الوكالة الرسمية");
    assert.equal(
      stateStore.manifest[doc.id].relativePath,
      `أحمد محمد/${CASE1_FOLDER}/وكالة_عدلية.txt`,
    );

    // Verify folder hierarchy in archive root (client -> all its cases)
    const rootEntries = await fs.readdir(tempDir);
    assert.deepEqual(rootEntries, ["أحمد محمد"]);
    const clientEntries = (await fs.readdir(path.join(tempDir, "أحمد محمد"))).sort();
    assert.deepEqual(clientEntries, [CASE1_FOLDER, CASE2_FOLDER].sort());
  });
});

test("2. إضافة ملف من الجهاز والتحقق من ظهوره داخل التطبيق", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const caseDir = path.join(tempDir, "أحمد محمد", CASE1_FOLDER);
    await fs.mkdir(caseDir, { recursive: true });
    await fs.writeFile(
      path.join(caseDir, "عقد_إيجار.pdf"),
      Buffer.from("%PDF-1.4 sample contract content"),
    );

    const summary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary.newCount, 1);
    assert.equal(appBridge.documents.length, 1);
    assert.equal(appBridge.documents[0].name, "عقد_إيجار.pdf");
    assert.equal(appBridge.documents[0].case_id, "case-1");
    const storedBlob = await appBridge.getDocumentFile(appBridge.documents[0].id);
    assert.ok(storedBlob);
    assert.equal(await storedBlob.text(), "%PDF-1.4 sample contract content");
  });
});

test("3. تعديل وثيقة من التطبيق والتحقق من تحديث الملف المحلي", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["النسخة الأولى"], "لائحة_الدعوى.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    // Edit document inside app preserving doc.id
    await appBridge.updateDocumentFromDisk(
      doc.id,
      new File(["النسخة المعدلة من التطبيق"], "لائحة_الدعوى.txt", {
        type: "text/plain",
      }),
    );

    const summary2 = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary2.modifiedCount, 1);
    const diskText = await fs.readFile(
      path.join(tempDir, "أحمد محمد", CASE1_FOLDER, "لائحة_الدعوى.txt"),
      "utf8",
    );
    assert.equal(diskText, "النسخة المعدلة من التطبيق");
  });
});

test("4. تعديل ملف من الجهاز والتحقق من تحديث الوثيقة داخل التطبيق مع ثبات المعرف", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["نص أولي"], "مذكرة.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    // Modify file on disk
    const diskFilePath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "مذكرة.txt",
    );
    await fs.writeFile(diskFilePath, "نص محدث خارج التطبيق");

    const summary2 = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary2.modifiedCount, 1);
    assert.equal(appBridge.documents.length, 1);
    assert.equal(appBridge.documents[0].id, doc.id); // ID preserved!
    const appBlob = await appBridge.getDocumentFile(doc.id);
    assert.equal(await appBlob?.text(), "نص محدث خارج التطبيق");
  });
});

test("5. حذف وثيقة من التطبيق والتحقق من حذف الملف المحلي ومنع عودته عبر Tombstone", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["للحذف"], "مستند_مؤقت.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    await appBridge.deleteDocumentFromApp(doc);

    const summary2 = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary2.deletedCount, 1);
    const diskPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "مستند_مؤقت.txt",
    );
    await assert.rejects(() => fs.access(diskPath));
    assert.equal(stateStore.tombstones.length, 1);
    assert.equal(stateStore.tombstones[0].deletedBy, "app");

    // Re-sync again: file stays deleted
    const summary3 = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(summary3.newCount, 0);
    assert.equal(appBridge.documents.length, 0);
  });
});

test("6. حذف ملف من الجهاز والتحقق من انعكاس الحذف داخل التطبيق ومنع عودته عبر Tombstone", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["سيحذف من الجهاز"], "سند.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    const diskPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "سند.txt",
    );
    await fs.unlink(diskPath);

    const summary2 = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary2.deletedCount, 1);
    assert.equal(appBridge.documents.length, 0);
    assert.ok(appBridge.deletedDocIds.includes(doc.id));
    assert.equal(stateStore.tombstones[0].deletedBy, "disk");

    // Simulate stale re-appearance in app with same doc.id -> tombstone blocks resurrection onto disk!
    appBridge.documents.push(doc);
    appBridge.files.set(doc.id, new File(["سيحذف من الجهاز"], "سند.txt"));
    const summary3 = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(summary3.deletedCount, 1);
    assert.equal(appBridge.documents.length, 0);
    assert.equal(await adapter.fileExists(`أحمد محمد/${CASE1_FOLDER}/سند.txt`), false);
  });
});

test("7. إعادة المزامنة عدة مرات بدون تكرار وبدون إعادة كتابة الملفات المتطابقة + اكتشاف التكرار المحتمل", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["محتوى ثابت"], "وثيقة.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    const writesAfterFirst = adapter.writeCount;
    assert.equal(writesAfterFirst, 1);

    // Run sync 3 more times
    for (let i = 0; i < 3; i++) {
      const s = await runLocalArchiveSync({ adapter, appBridge, stateStore });
      assert.equal(s.newCount, 0);
      assert.equal(s.modifiedCount, 0);
      assert.equal(s.deletedCount, 0);
      assert.equal(s.identicalCount, 1);
    }

    // Never rewrote unchanged file!
    assert.equal(adapter.writeCount, writesAfterFirst);

    // Add duplicate-content file with different name on disk -> warn without duplicating or deleting!
    const dupPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "وثيقة_نسخة.txt",
    );
    await fs.writeFile(dupPath, "محتوى ثابت");
    const dupSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(dupSummary.newCount, 0);
    assert.equal(dupSummary.duplicates.length, 1);
    assert.equal(appBridge.documents.length, 1);
    // Duplicate on disk was NOT auto-deleted
    await fs.access(dupPath);
  });
});

test("8. اختبار تعارض تعديل الملف من الطرفين وحل التعارض باختيار المستخدم", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["الأصل"], "عقد.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    // Modify in App AND on Disk independently
    await appBridge.updateDocumentFromDisk(
      doc.id,
      new File(["تعديل المحامي في التطبيق"], "عقد.txt", { type: "text/plain" }),
    );
    const diskPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "عقد.txt",
    );
    await fs.writeFile(diskPath, "تعديل خارجي على الجهاز");

    const conflictSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(conflictSummary.conflictCount, 1);
    assert.equal(conflictSummary.conflicts.length, 1);

    // Verify neither side was overwritten automatically
    assert.equal(await fs.readFile(diskPath, "utf8"), "تعديل خارجي على الجهاز");
    assert.equal(
      await (await appBridge.getDocumentFile(doc.id))?.text(),
      "تعديل المحامي في التطبيق",
    );

    // User resolves conflict choosing App version
    const resolvedReport = await resolveArchiveConflict({
      conflict: conflictSummary.conflicts[0],
      choice: "keep_app",
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(resolvedReport.statusLabel, "تعديل");
    assert.equal(await fs.readFile(diskPath, "utf8"), "تعديل المحامي في التطبيق");

    // Subsequent sync shows identical & clean
    const postSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(postSummary.conflictCount, 0);
    assert.equal(postSummary.identicalCount, 1);
  });
});

test("9. اختبار انقطاع المزامنة في المنتصف واستئنافها بدون تكرار أو تلف", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["ملف 1"], "1.txt", { type: "text/plain" }),
    );
    await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["ملف 2"], "2.txt", { type: "text/plain" }),
    );
    await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["ملف 3"], "3.txt", { type: "text/plain" }),
    );

    let stepsRun = 0;
    const interruptedSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
      shouldInterrupt: () => {
        stepsRun++;
        return stepsRun > 1; // Interrupt after 1st operation!
      },
    });

    assert.equal(interruptedSummary.interrupted, true);
    assert.equal(interruptedSummary.hasPendingResume, true);
    assert.equal(interruptedSummary.newCount, 1);

    const savedJournal = await stateStore.getJournal();
    assert.ok(savedJournal);
    assert.equal(savedJournal.status, "interrupted");

    // Resume sync cleanly
    const resumedSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
      resumeIfPending: true,
    });

    assert.equal(resumedSummary.interrupted, undefined);
    assert.equal(resumedSummary.failedCount, 0);
    assert.equal(await stateStore.getJournal(), null);

    // All 3 files exist on disk without duplicates
    const caseDir = path.join(tempDir, "أحمد محمد", CASE1_FOLDER);
    const filesOnDisk = (await fs.readdir(caseDir)).sort();
    assert.deepEqual(filesOnDisk, ["1.txt", "2.txt", "3.txt"]);
  });
});

test("10. اختبار فقدان إذن الوصول وفشل فحص المجلد والتأكد من عدم حدوث حذف خاطئ", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["مستند حساس"], "حكم_قطعي.pdf", { type: "application/pdf" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    // Even if disk file was deleted or unreachable, losing permission MUST abort with 0 deletions!
    const diskPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "حكم_قطعي.pdf",
    );
    await fs.unlink(diskPath);
    adapter.permission = "denied";

    const deniedSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.ok(deniedSummary.abortedReason);
    assert.equal(deniedSummary.deletedCount, 0);
    assert.equal(appBridge.documents.length, 1); // NOT deleted!

    // Restore permission, simulate mid-scan error -> MUST also block deletions!
    adapter.permission = "granted";
    adapter.simulateScanFailure = true;
    const scanErrSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.ok(scanErrSummary.abortedReason);
    assert.equal(scanErrSummary.deletedCount, 0);
    assert.equal(appBridge.documents.length, 1);
    assert.equal(appBridge.documents[0].id, doc.id);
  });
});

test("11. اختبار الملفات الكبيرة (>6MB) وأنواع الملفات المختلفة وأسماء عربية", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    // 6.5 MB binary file (larger than Supabase 5MB cloud limit!)
    const largeBytes = new Uint8Array(6.5 * 1024 * 1024);
    for (let i = 0; i < largeBytes.length; i += 4096) {
      largeBytes[i] = i % 256;
    }
    const largePdf = new File([largeBytes], "ملف_ضخم_مرافعة.pdf", {
      type: "application/pdf",
    });

    // DOCX & JPG from disk
    const caseDir = path.join(tempDir, "أحمد محمد", CASE1_FOLDER);
    await fs.mkdir(caseDir, { recursive: true });
    await fs.writeFile(
      path.join(caseDir, "صورة_هوية.jpg"),
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    );
    await fs.writeFile(
      path.join(caseDir, "تقرير_خبرة.docx"),
      Buffer.from("PK\x03\x04docx-binary-content"),
    );

    const largeDoc = await appBridge.addDocumentFromDisk("case-1", largePdf);
    assert.equal(largeDoc.local_state, "error"); // Exceeds 5MB cloud cap, MUST still sync locally!

    const summary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary.newCount, 3);
    assert.equal(summary.failedCount, 0);

    const diskLargeStat = await fs.stat(
      path.join(caseDir, "ملف_ضخم_مرافعة.pdf"),
    );
    assert.equal(diskLargeStat.size, largeBytes.length);
    assert.equal(appBridge.documents.length, 3);
    assert.ok(appBridge.documents.some((d) => d.name === "صورة_هوية.jpg"));
    assert.ok(appBridge.documents.some((d) => d.name === "تقرير_خبرة.docx"));
  });
});

test("12. استعادة الملف من مجلد الجهاز عند غياب نسخته المحلية في التطبيق دون فشل", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const caseDir = path.join(tempDir, "أحمد محمد", CASE1_FOLDER);
    await fs.mkdir(caseDir, { recursive: true });
    await fs.writeFile(
      path.join(caseDir, "صورة_وكالة.txt"),
      "محتوى موجود على القرص",
    );

    // Simulate cloud document metadata whose binary blob was cleared from IndexedDB
    appBridge.documents.push({
      id: "doc-missing-blob",
      case_id: "case-1",
      user_id: "user-1",
      name: "صورة_وكالة.txt",
      type: "text/plain",
      size: 22,
      added_at: new Date().toISOString(),
      storage_path: "user-1/case-1/doc-missing-blob.txt",
      local_state: "error",
      updated_at: new Date().toISOString(),
    });

    const summary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary.failedCount, 0);
    assert.equal(summary.modifiedCount, 1);
    const restoredBlob = await appBridge.getDocumentFile("doc-missing-blob");
    assert.ok(restoredBlob);
    assert.equal(await restoredBlob.text(), "محتوى موجود على القرص");
  });
});

test("13. السماح بإعادة وضع ملف على الجهاز بعد حذفه سابقاً من الجهاز دون أن يحذفه سجل الحذف", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["مستند مرفق"], "إيصال.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    const diskPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "إيصال.txt",
    );
    // User deletes from disk -> app deletes doc (doc.id enters deletedDocIds) & records deletedBy: "disk"
    await fs.unlink(diskPath);
    const afterDiskDelete = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(afterDiskDelete.deletedCount, 1);
    assert.ok(appBridge.deletedDocIds.includes(doc.id));

    // Later, while old deletedDocIds still contains doc.id, user places a file back at the same disk path
    await fs.writeFile(diskPath, "مستند مرفق");
    const afterReAdd = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(afterReAdd.newCount, 1);
    assert.equal(appBridge.documents.length, 1);
    assert.equal(appBridge.documents[0].name, "إيصال.txt");
    assert.notEqual(appBridge.documents[0].id, doc.id);
    assert.equal(await adapter.fileExists(`أحمد محمد/${CASE1_FOLDER}/إيصال.txt`), true);
  });
});

test("14. منع استبدال ملفات مختلفة بنفس الاسم داخل نفس القضية ومعالجة إعادة التسمية دون ترك مخلفات", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc1 = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["المحتوى الأول"], "مذكرة_مشتركة.txt", { type: "text/plain" }),
    );
    await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["المحتوى الثاني المختلف"], "مذكرة_مشتركة.txt", { type: "text/plain" }),
    );

    const collisionSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    // Doc1 is written; Doc2 with same path & different hash fails cleanly without overwriting Doc1
    assert.equal(collisionSummary.newCount, 1);
    assert.equal(collisionSummary.failedCount, 1);
    const diskPathOld = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "مذكرة_مشتركة.txt",
    );
    assert.equal(await fs.readFile(diskPathOld, "utf8"), "المحتوى الأول");

    // Now simulate updating/renaming doc1 inside the app -> old disk file moves cleanly to new name
    await appBridge.updateDocumentFromDisk(
      doc1.id,
      new File(["المحتوى الأول المحدث"], "مذكرة_نهائية.txt", {
        type: "text/plain",
      }),
    );
    // Remove colliding duplicate doc2 from app for clean second sync check
    const doc2 = appBridge.documents.find((d) => d.id !== doc1.id)!;
    await appBridge.deleteDocumentFromApp(doc2);

    const renameSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(renameSummary.movedCount, 1);
    assert.equal(renameSummary.failedCount, 0);
    await assert.rejects(() => fs.access(diskPathOld));
    assert.equal(
      await fs.readFile(
        path.join(tempDir, "أحمد محمد", CASE1_FOLDER, "مذكرة_نهائية.txt"),
        "utf8",
      ),
      "المحتوى الأول المحدث",
    );
  });
});

test("15. نقل ملف بين قضيتين على الجهاز يحافظ على معرف الوثيقة الأصلي في التطبيق", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["عقد موثق للمنقول"], "عقد_أصلي.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    // Move file on disk from Case 1 to Case 2 with a new name!
    const oldPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "عقد_أصلي.txt",
    );
    const newCaseDir = path.join(tempDir, "أحمد محمد", CASE2_FOLDER);
    await fs.mkdir(newCaseDir, { recursive: true });
    const newPath = path.join(newCaseDir, "عقد_منقول.txt");
    await fs.rename(oldPath, newPath);

    const moveSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
      confirmDeletions: true,
    });

    assert.equal(moveSummary.movedCount, 1);
    assert.equal(moveSummary.deletedCount, 0);
    assert.equal(moveSummary.newCount, 0);
    assert.equal(moveSummary.pendingDeletions.length, 0);
    assert.equal(appBridge.documents.length, 1);
    assert.equal(appBridge.documents[0].id, doc.id); // ID preserved!
    assert.equal(appBridge.documents[0].case_id, "case-2");
    assert.equal(appBridge.documents[0].name, "عقد_منقول.txt");
    assert.equal(
      stateStore.manifest[doc.id].relativePath,
      `أحمد محمد/${CASE2_FOLDER}/عقد_منقول.txt`,
    );
  });
});

test("16. تأكيد الحذف المسبق قبل التنفيذ وخيار الاستعادة الآمن", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const docDelete = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["سيتم تأكيد حذفه"], "ملف_1.txt", { type: "text/plain" }),
    );
    const docRestore = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["سيتم التراجع واستعادته"], "ملف_2.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    // Delete both on disk
    await fs.unlink(
      path.join(tempDir, "أحمد محمد", CASE1_FOLDER, "ملف_1.txt"),
    );
    await fs.unlink(
      path.join(tempDir, "أحمد محمد", CASE1_FOLDER, "ملف_2.txt"),
    );

    const syncWithConfirm = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
      confirmDeletions: true,
    });

    assert.equal(syncWithConfirm.needsDeletionConfirmation, true);
    assert.equal(syncWithConfirm.pendingDeletions.length, 2);
    assert.equal(syncWithConfirm.deletedCount, 0);
    // Neither document was deleted before user approval
    assert.equal(appBridge.documents.length, 2);

    const pending1 = syncWithConfirm.pendingDeletions.find(
      (p) => p.docId === docDelete.id,
    )!;
    const pending2 = syncWithConfirm.pendingDeletions.find(
      (p) => p.docId === docRestore.id,
    )!;

    const confirmRes = await confirmPendingArchiveDeletions({
      decisions: [
        { pending: pending1, decision: "confirm_delete" },
        { pending: pending2, decision: "restore" },
      ],
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(confirmRes.deletedCount, 1);
    assert.equal(confirmRes.restoredCount, 1);
    assert.equal(appBridge.documents.length, 1);
    assert.equal(appBridge.documents[0].id, docRestore.id);
    // Restored file re-written back to disk!
    assert.equal(
      await fs.readFile(
        path.join(tempDir, "أحمد محمد", CASE1_FOLDER, "ملف_2.txt"),
        "utf8",
      ),
      "سيتم التراجع واستعادته",
    );
  });
});

test("17. حل تعارض تعديل الطرفين بخيار الاحتفاظ بالنسختين بدون فقدان", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["الأصل"], "اتفاقية.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    await appBridge.updateDocumentFromDisk(
      doc.id,
      new File(["نسخة التطبيق المعدلة"], "اتفاقية.txt", { type: "text/plain" }),
    );
    const diskPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "اتفاقية.txt",
    );
    await fs.writeFile(diskPath, "نسخة الكمبيوتر المعدلة");

    const conflictSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(conflictSummary.conflictCount, 1);

    const keepBothReport = await resolveArchiveConflict({
      conflict: conflictSummary.conflicts[0],
      choice: "keep_both",
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(keepBothReport.statusLabel, "إضافة");
    assert.equal(appBridge.documents.length, 2);
    assert.equal(await fs.readFile(diskPath, "utf8"), "نسخة التطبيق المعدلة");
    const copyPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "اتفاقية (نسخة الجهاز).txt",
    );
    assert.equal(await fs.readFile(copyPath, "utf8"), "نسخة الكمبيوتر المعدلة");

    // Subsequent sync is completely clean & identical
    const cleanSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(cleanSummary.conflictCount, 0);
    assert.equal(cleanSummary.identicalCount, 2);
  });
});

test("18. سجل العمليات الدائم الخالي من المحتوى السري وإمكانية الاستعادة منه", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const secretText = "سر قانوني فائق الحساسية لا يجب حفظه في السجل";
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File([secretText], "مذكرة_سرية.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    // Delete on app and sync delete to disk
    await appBridge.deleteDocumentFromApp(doc);
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    const logs = await stateStore.getLogs();
    assert.ok(logs.length >= 2);
    const serialized = JSON.stringify(logs);
    assert.equal(serialized.includes(secretText), false);

    const deleteLog = logs.find((l) => l.action === "حذف")!;
    assert.ok(deleteLog);
    assert.equal(stateStore.tombstones.length, 1);

    // Put file back in app and verify log restore clears tombstone & writes back to disk
    appBridge.documents.push(doc);
    appBridge.files.set(
      doc.id,
      new File([secretText], "مذكرة_سرية.txt", { type: "text/plain" }),
    );
    const restoreOutcome = await restoreArchiveLogEntry({
      logEntry: deleteLog,
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(restoreOutcome.restoredBytes, true);
    assert.equal(stateStore.tombstones.length, 0);
    assert.equal(
      await fs.readFile(
        path.join(tempDir, "أحمد محمد", CASE1_FOLDER, "مذكرة_سرية.txt"),
        "utf8",
      ),
      secretText,
    );
  });
});

test("19. الفهرسة التدريجية تتخطى إعادة قراءة الملفات غير المعدلة بعد استقرار طابعها الزمني", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["ملف فهرسة ثابت"], "ملف_ثابت.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    const diskPath = path.join(
      tempDir,
      "أحمد محمد",
      CASE1_FOLDER,
      "ملف_ثابت.txt",
    );
    // Backdate mtime by 10 seconds to simulate a stable existing file beyond the 2.5s guard
    const pastTime = new Date(Date.now() - 10_000);
    await fs.utimes(diskPath, pastTime, pastTime);
    const statAfterUtimes = await fs.stat(diskPath);
    const onlyDocId = Object.keys(stateStore.manifest)[0];
    stateStore.manifest[onlyDocId].lastModified = statAfterUtimes.mtimeMs;

    adapter.scanHashComputeCount = 0;
    const fastSync = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });
    assert.equal(fastSync.identicalCount, 1);
    assert.equal(adapter.scanHashComputeCount, 0); // Skipped full SHA-256 disk read!

    // Deep verify forces full SHA-256 recompute
    const fullVerifySync = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
      forceFullVerify: true,
    });
    assert.equal(fullVerifySync.identicalCount, 1);
    assert.equal(adapter.scanHashComputeCount, 1);
  });
});

test("20. عزل المزامنة المحلية عن السحابة ودعم الأسماء العربية الطويلة والامتدادات المتعددة", async () => {
  await withTempArchive(async ({ tempDir }) => {
    const adapter = new NodeFsArchiveAdapter(tempDir);
    const stateStore = new MemoryArchiveStateStore();
    const localBridge = new MemoryAppBridge(createSampleClients(), true);

    const longArabicName =
      "مرافعة_الدفاع_التفصيلية_في_قضية_إخلاء_العقار_التجاري_مع_المستندات_الثبوتية_المعدلة_عام_2026.docx";
    const caseDir = path.join(tempDir, "أحمد محمد", CASE1_FOLDER);
    await fs.mkdir(caseDir, { recursive: true });
    await fs.writeFile(path.join(caseDir, longArabicName), "PK\x03\x04docx-long");
    await fs.writeFile(path.join(caseDir, "صورة_محضر.png"), Buffer.from([137, 80, 78, 71]));
    await fs.writeFile(path.join(caseDir, "حكم.pdf"), "%PDF-1.4");

    const summary = await runLocalArchiveSync({
      adapter,
      appBridge: localBridge,
      stateStore,
      confirmDeletions: true,
    });

    assert.equal(summary.newCount, 3);
    assert.equal(summary.failedCount, 0);
    // Verify ZERO docs imported from disk got flagged for Supabase upload!
    for (const d of localBridge.documents) {
      assert.equal(d.storage_path, "");
      assert.equal(d.local_state, "synced");
    }
    assert.equal(localBridge.deletedDocIds.length, 0);
  });
});

test("21. تخطي الوثائق غير المحمّلة محلياً دون فشل ومزامنة الملفات المحمّلة داخل التطبيق فقط", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    // Cloud metadata document whose binary was NOT downloaded into local IndexedDB
    appBridge.documents.push({
      id: "doc-cloud-only",
      case_id: "case-1",
      user_id: "user-1",
      name: "ملف_سحابي_غير_محمل.pdf",
      type: "application/pdf",
      size: 1024,
      added_at: new Date().toISOString(),
      storage_path: "user-1/case-1/doc-cloud-only.pdf",
      local_state: "synced",
      updated_at: new Date().toISOString(),
    });

    // Locally loaded document inside the app
    await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["ملف محلي محمل"], "ملف_محمل_بالتطبيق.txt", {
        type: "text/plain",
      }),
    );

    const summary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary.newCount, 1);
    assert.equal(summary.skippedNotLoadedCount, 1);
    assert.equal(summary.failedCount, 0);

    // Only the locally downloaded document was written to disk
    const caseDir = path.join(tempDir, "أحمد محمد", CASE1_FOLDER);
    const filesOnDisk = await fs.readdir(caseDir);
    assert.deepEqual(filesOnDisk, ["ملف_محمل_بالتطبيق.txt"]);
  });
});

test("22. وضع الجوال أو القراءة فقط يستورد من الجهاز ويسجل الملفات المحمّلة للحفظ اليدوي", async () => {
  await withTempArchive(async ({ tempDir, stateStore, appBridge }) => {
    const readOnlyAdapter = new NodeFsArchiveAdapter(tempDir, true);
    const caseDir = path.join(tempDir, "أحمد محمد", CASE1_FOLDER);
    await fs.mkdir(caseDir, { recursive: true });
    await fs.writeFile(
      path.join(caseDir, "من_الجوال.txt"),
      "وثيقة محفوظة في مجلد الجوال",
    );

    const appOnlyDoc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["وثيقة في التطبيق"], "من_التطبيق.txt", {
        type: "text/plain",
      }),
    );

    const summary = await runLocalArchiveSync({
      adapter: readOnlyAdapter,
      appBridge,
      stateStore,
    });

    // Disk file imported cleanly into the app
    assert.equal(summary.newCount, 1);
    assert.ok(appBridge.documents.some((d) => d.name === "من_الجوال.txt"));

    // App-resident file queued as readOnlyExportCandidate for mobile manual save
    assert.equal(summary.readOnlyExportCandidates?.length, 1);
    assert.equal(summary.readOnlyExportCandidates?.[0].docId, appOnlyDoc.id);
    assert.equal(
      summary.readOnlyExportCandidates?.[0].fileName,
      "من_التطبيق.txt",
    );
  });
});

test("23. عنوان مجلد القضية يتضمن كافة معلومات القضية عند المزامنة", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore }) => {
    const fullClients: Client[] = [
      {
        id: "c-full",
        name: "سامر العبدالله",
        contact_info: "0999000111",
        cases: [
          {
            id: "case-full",
            client_id: "c-full",
            client_name: "سامر العبدالله",
            subject: "دعوى تعويض",
            opponent_name: "شركة النور",
            status: "on_hold",
            fee_agreement: "15% من المحصل",
            stages: [
              {
                id: "st-1",
                court: "البداية المدنية",
                case_number: "452/2026",
                decision_number: "18",
                sessions: [],
              },
            ],
          },
        ],
      },
    ];
    const bridge = new MemoryAppBridge(fullClients);
    await bridge.addDocumentFromDisk(
      "case-full",
      new File(["نص الحكم"], "حكم.txt", { type: "text/plain" }),
    );

    const summary = await runLocalArchiveSync({
      adapter,
      appBridge: bridge,
      stateStore,
    });
    assert.equal(summary.newCount, 1);
    assert.equal(summary.failedCount, 0);

    const clientFolders = await fs.readdir(path.join(tempDir, "سامر العبدالله"));
    assert.equal(clientFolders.length, 1);
    const createdCaseFolder = clientFolders[0];
    assert.ok(createdCaseFolder.includes("دعوى تعويض"));
    assert.ok(createdCaseFolder.includes("ضد شركة النور"));
    assert.ok(createdCaseFolder.includes("البداية المدنية"));
    assert.ok(createdCaseFolder.includes("أساس 452_2026"));
    assert.ok(createdCaseFolder.includes("قرار 18"));
    assert.equal(createdCaseFolder.includes("الحالة"), false);
    assert.equal(createdCaseFolder.includes("الأتعاب"), false);
  });
});

test("24. تحديث بيانات القضية في التطبيق ينقل الملفات تلقائياً لعنوان المجلد المحدث دون تكرار", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    const doc = await appBridge.addDocumentFromDisk(
      "case-1",
      new File(["مذكرة دفاع"], "مذكرة.txt", { type: "text/plain" }),
    );
    await runLocalArchiveSync({ adapter, appBridge, stateStore });

    // Edit case details inside app: add court/case_number, fee_agreement, and change status
    const targetCase = appBridge.clients[0].cases[0];
    targetCase.status = "closed";
    targetCase.fee_agreement = "3000 دولار";
    targetCase.stages = [
      {
        id: "st-2",
        court: "الاستئناف",
        case_number: "99",
        sessions: [],
      },
    ];

    const newFolderName = buildCaseArchiveFolderName(targetCase);
    const updateSummary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(updateSummary.failedCount, 0);
    assert.equal(appBridge.documents.length, 1);
    assert.equal(
      stateStore.manifest[doc.id].relativePath,
      `أحمد محمد/${newFolderName}/مذكرة.txt`,
    );
    assert.equal(
      await fs.readFile(
        path.join(tempDir, "أحمد محمد", newFolderName, "مذكرة.txt"),
        "utf8",
      ),
      "مذكرة دفاع",
    );
    // Old file removed cleanly from old folder path
    await assert.rejects(() =>
      fs.access(path.join(tempDir, "أحمد محمد", CASE1_FOLDER, "مذكرة.txt")),
    );
  });
});

test("25. التعرف على مجلدات القضايا السابقة المسماة بموضوع القضية فقط واستيراد ملفاتها بأمان", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore, appBridge }) => {
    // Legacy/manual folder named solely with case subject (without full details)
    const legacyDir = path.join(tempDir, "أحمد محمد", "دعوى إخلاء مأجور");
    await fs.mkdir(legacyDir, { recursive: true });
    await fs.writeFile(path.join(legacyDir, "مستند_قديم.txt"), "ملف من أرشيف سابق");

    const summary = await runLocalArchiveSync({
      adapter,
      appBridge,
      stateStore,
    });

    assert.equal(summary.newCount, 1);
    assert.equal(summary.failedCount, 0);
    assert.equal(appBridge.documents.length, 1);
    assert.equal(appBridge.documents[0].case_id, "case-1");
    assert.equal(appBridge.documents[0].name, "مستند_قديم.txt");
  });
});

test("26. إنشاء مجلدات لكل الموكلين والقضايا عند المزامنة حتى لو كانت بدون وثائق أو قضايا", async () => {
  await withTempArchive(async ({ tempDir, adapter, stateStore }) => {
    const clientsWithEmpties: Client[] = [
      {
        id: "c-no-cases",
        name: "موكل بدون قضايا",
        contact_info: "0911111111",
        cases: [],
      },
      {
        id: "c-empty-cases",
        name: "موكل بقضايا فارغة",
        contact_info: "0922222222",
        cases: [
          {
            id: "case-empty-1",
            client_id: "c-empty-cases",
            client_name: "موكل بقضايا فارغة",
            subject: "دعوى عمالية",
            opponent_name: "شركة الأمل",
            stages: [],
            fee_agreement: "",
            status: "active",
          },
          {
            id: "case-empty-2",
            client_id: "c-empty-cases",
            client_name: "موكل بقضايا فارغة",
            subject: "دعوى تجارية",
            opponent_name: "مؤسسة البناء",
            stages: [],
            fee_agreement: "",
            status: "active",
          },
        ],
      },
    ];

    const bridge = new MemoryAppBridge(clientsWithEmpties);
    const summary = await runLocalArchiveSync({
      adapter,
      appBridge: bridge,
      stateStore,
    });

    assert.equal(summary.failedCount, 0);
    assert.equal(summary.newCount, 0);
    assert.equal(summary.identicalCount, 0);

    const rootFolders = (await fs.readdir(tempDir)).sort();
    assert.deepEqual(
      rootFolders,
      ["موكل بدون قضايا", "موكل بقضايا فارغة"].sort(),
    );

    const noCasesEntries = await fs.readdir(
      path.join(tempDir, "موكل بدون قضايا"),
    );
    assert.deepEqual(noCasesEntries, []);

    const expectedCase1 = buildCaseArchiveFolderName(
      clientsWithEmpties[1].cases[0],
    );
    const expectedCase2 = buildCaseArchiveFolderName(
      clientsWithEmpties[1].cases[1],
    );
    const emptyCasesEntries = (
      await fs.readdir(path.join(tempDir, "موكل بقضايا فارغة"))
    ).sort();
    assert.deepEqual(
      emptyCasesEntries,
      [expectedCase1, expectedCase2].sort(),
    );

    // Re-syncing keeps folders intact without errors or phantom file counts
    const summary2 = await runLocalArchiveSync({
      adapter,
      appBridge: bridge,
      stateStore,
    });
    assert.equal(summary2.failedCount, 0);
    assert.equal(summary2.newCount, 0);

    // Read-only adapter skips directory creation without throwing
    const roDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "lawyer-archive-ro-"),
    );
    try {
      const roAdapter = new NodeFsArchiveAdapter(roDir, true);
      const roSummary = await runLocalArchiveSync({
        adapter: roAdapter,
        appBridge: bridge,
        stateStore: new MemoryArchiveStateStore(),
      });
      assert.equal(roSummary.failedCount, 0);
      assert.deepEqual(await fs.readdir(roDir), []);
    } finally {
      await fs.rm(roDir, { recursive: true, force: true });
    }
  });
});





