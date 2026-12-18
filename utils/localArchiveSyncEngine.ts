import type { Case, CaseDocument, Client } from "../types";
import {
  buildArchiveRelativePath,
  buildCaseArchiveFolderName,
  computeSha256,
  inferMimeTypeFromName,
  normalizeArchiveMatchKey,
  sanitizeArchiveSegment,
} from "./localArchiveAdapter";
import type {
  AppDocumentBridge,
  ArchiveConflictChoice,
  ArchiveConflictItem,
  ArchiveDiskScanResult,
  ArchiveDuplicateWarning,
  ArchiveFileSystemAdapter,
  ArchiveManifestEntry,
  ArchiveOperationReportItem,
  ArchivePendingDeletion,
  ArchivePlannedOperation,
  ArchiveScannedDiskFile,
  ArchiveStateStore,
  ArchiveSyncJournal,
  ArchiveSyncLogEntry,
  ArchiveSyncPhase,
  ArchiveSyncSummary,
  ArchiveTombstoneEntry,
} from "./localArchiveTypes";

export interface RunLocalArchiveSyncOptions {
  adapter: ArchiveFileSystemAdapter;
  appBridge: AppDocumentBridge;
  stateStore: ArchiveStateStore;
  isAppDataLoading?: boolean;
  resumeIfPending?: boolean;
  confirmDeletions?: boolean;
  forceFullVerify?: boolean;
  shouldInterrupt?: () => boolean;
  onPhaseChange?: (phase: ArchiveSyncPhase) => void;
  onStatusMessage?: (message: string) => void;
  onProgress?: (
    completed: number,
    total: number,
    currentOp: ArchivePlannedOperation,
  ) => void;
}

interface CaseTargetInfo {
  client: Client;
  caseItem: Case;
  clientFolder: string;
  caseFolder: string;
}

function buildCaseLookups(clients: Client[]): {
  byCaseId: Map<string, CaseTargetInfo>;
  byFolderPair: Map<string, CaseTargetInfo>;
} {
  const byCaseId = new Map<string, CaseTargetInfo>();
  const byFolderPair = new Map<string, CaseTargetInfo>();

  for (const client of clients) {
    const clientFolder = sanitizeArchiveSegment(client.name, "موكل", 120);
    const clientKey = normalizeArchiveMatchKey(client.name);
    for (const caseItem of client.cases || []) {
      const caseFolder = buildCaseArchiveFolderName(caseItem);
      const caseKey = normalizeArchiveMatchKey(caseFolder);
      const info: CaseTargetInfo = {
        client,
        caseItem,
        clientFolder,
        caseFolder,
      };
      byCaseId.set(caseItem.id, info);
      const pairKey = `${clientKey}::${caseKey}`;
      if (!byFolderPair.has(pairKey)) {
        byFolderPair.set(pairKey, info);
      }
    }
  }

  // Fallback pass: still recognize legacy or manual disk folders named solely by case subject
  for (const info of byCaseId.values()) {
    const clientKey = normalizeArchiveMatchKey(info.client.name);
    const subjectKey = `${clientKey}::${normalizeArchiveMatchKey(info.caseItem.subject)}`;
    if (!byFolderPair.has(subjectKey)) {
      byFolderPair.set(subjectKey, info);
    }
  }

  return { byCaseId, byFolderPair };
}

function createOpId(prefix: string): string {
  const rand =
    typeof globalThis !== "undefined" && globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}-${rand}`;
}

function upsertTombstone(
  tombstones: ArchiveTombstoneEntry[],
  entry: ArchiveTombstoneEntry,
): ArchiveTombstoneEntry[] {
  const filtered = tombstones.filter(
    (t) =>
      !(
        (entry.docId && t.docId === entry.docId) ||
        t.relativePath === entry.relativePath
      ),
  );
  return [...filtered, entry].slice(-2000);
}

function findMatchingTombstone(
  tombstones: ArchiveTombstoneEntry[],
  opts: { docId?: string; relativePath?: string; sha256?: string },
): ArchiveTombstoneEntry | undefined {
  return tombstones.find((t) => {
    if (opts.docId && t.docId && t.docId === opts.docId) return true;
    if (
      opts.relativePath &&
      t.relativePath === opts.relativePath &&
      (!opts.sha256 || t.sha256 === opts.sha256)
    ) {
      return true;
    }
    return false;
  });
}

function removeTombstoneFor(
  tombstones: ArchiveTombstoneEntry[],
  opts: { docId?: string; relativePath?: string },
): ArchiveTombstoneEntry[] {
  return tombstones.filter((t) => {
    if (opts.docId && t.docId === opts.docId) return false;
    if (opts.relativePath && t.relativePath === opts.relativePath) return false;
    return true;
  });
}

function toFileObject(
  blob: File | Blob,
  name: string,
  type?: string,
  lastModified?: number,
): File {
  if (blob instanceof File && blob.name === name) {
    return blob;
  }
  return new File([blob], name, {
    type: type || blob.type || inferMimeTypeFromName(name),
    lastModified: lastModified ?? Date.now(),
  });
}

function mapActionSource(
  direction: ArchiveOperationReportItem["direction"],
): ArchiveSyncLogEntry["source"] {
  if (direction === "app_to_disk") return "التطبيق";
  if (direction === "disk_to_app") return "الكمبيوتر";
  return "النظام";
}

function reportItemToLogEntry(
  item: ArchiveOperationReportItem,
  extra?: {
    docId?: string;
    caseId?: string;
    clientId?: string;
    sha256?: string;
    deletedBy?: "app" | "disk";
  },
): ArchiveSyncLogEntry | null {
  if (item.statusLabel === "متزامن") {
    // Do not spam persistent log with unchanged files
    return null;
  }
  return {
    id: createOpId("log"),
    timestamp: new Date().toISOString(),
    action: item.statusLabel,
    fileName: item.fileName,
    clientName: item.clientName,
    caseSubject: item.caseSubject,
    relativePath: item.relativePath,
    source: mapActionSource(item.direction),
    result: item.statusLabel === "فشل" ? "فشل" : "نجاح",
    errorReason: item.statusLabel === "فشل" ? item.message : undefined,
    docId: extra?.docId,
    caseId: extra?.caseId,
    clientId: extra?.clientId,
    sha256: extra?.sha256,
    deletedBy: extra?.deletedBy,
  };
}

async function safeAppendLogs(
  stateStore: ArchiveStateStore,
  entries: ArchiveSyncLogEntry[],
): Promise<void> {
  if (!stateStore.appendLogs || entries.length === 0) return;
  try {
    await stateStore.appendLogs(entries);
  } catch {
    // Logging should never abort a successful sync
  }
}

async function buildUniqueCopyNameOnDisk(
  adapter: ArchiveFileSystemAdapter,
  clientName: string,
  caseSubject: string,
  originalName: string,
  existingAppDocNames: Set<string>,
): Promise<{ fileName: string; relativePath: string }> {
  const dotIdx = originalName.lastIndexOf(".");
  const base = dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName;
  const ext = dotIdx > 0 ? originalName.slice(dotIdx) : "";

  for (let i = 0; i < 50; i++) {
    const suffix = i === 0 ? " (نسخة الجهاز)" : ` (نسخة الجهاز ${i + 1})`;
    const candidateName = sanitizeArchiveSegment(`${base}${suffix}${ext}`, `copy${ext}`);
    const candidatePath = buildArchiveRelativePath(
      clientName,
      caseSubject,
      candidateName,
    );
    const existsDisk = await adapter.fileExists(candidatePath);
    const existsApp = existingAppDocNames.has(
      normalizeArchiveMatchKey(candidateName),
    );
    if (!existsDisk && !existsApp) {
      return { fileName: candidateName, relativePath: candidatePath };
    }
  }

  const fallbackName = sanitizeArchiveSegment(
    `${base} (${Date.now()})${ext}`,
    `copy_${Date.now()}${ext}`,
  );
  return {
    fileName: fallbackName,
    relativePath: buildArchiveRelativePath(clientName, caseSubject, fallbackName),
  };
}

async function executeSingleOperation(
  op: ArchivePlannedOperation,
  adapter: ArchiveFileSystemAdapter,
  appBridge: AppDocumentBridge,
  manifest: Record<string, ArchiveManifestEntry>,
  tombstones: ArchiveTombstoneEntry[],
): Promise<{
  reportItem: ArchiveOperationReportItem;
  tombstones: ArchiveTombstoneEntry[];
  resolvedDocId?: string;
  resolvedHash?: string;
  deletedBy?: "app" | "disk";
}> {
  const nowIso = new Date().toISOString();

  if (op.kind === "write_to_disk" || op.kind === "update_disk") {
    if (adapter.isReadOnly) {
      throw new Error(
        "وضع القراءة فقط لا يسمح بكتابة الملفات مباشرة إلى مجلد الجهاز.",
      );
    }
    if (!op.docId) {
      throw new Error("معرف الوثيقة مفقود لتنفيذ الكتابة على الجهاز.");
    }
    const appDoc = appBridge.getDocuments().find((d) => d.id === op.docId);
    const appBlob = await appBridge.getDocumentFile(op.docId);
    if (!appDoc || !appBlob) {
      throw new Error("ملف الوثيقة غير متوفر في قاعدة التطبيق المحلية.");
    }

    const isMoveOrRename = Boolean(
      op.previousRelativePath && op.previousRelativePath !== op.relativePath,
    );
    const appHash = await computeSha256(appBlob);
    const existingDiskFile = await adapter.readFile(op.relativePath);
    if (existingDiskFile) {
      const existingHash = await computeSha256(existingDiskFile);
      if (existingHash === appHash) {
        if (op.previousRelativePath && op.previousRelativePath !== op.relativePath) {
          await adapter.deleteFile(op.previousRelativePath);
        }
        manifest[appDoc.id] = {
          docId: appDoc.id,
          clientId: op.clientId,
          clientName: op.clientName,
          caseId: op.caseId,
          caseSubject: op.caseSubject,
          fileName: op.fileName,
          relativePath: op.relativePath,
          size: existingDiskFile.size,
          sha256: existingHash,
          lastModified: existingDiskFile.lastModified,
          appUpdatedAt: appDoc.updated_at || appDoc.added_at || nowIso,
          syncState: "synced",
          lastSyncedAt: nowIso,
        };
        return {
          reportItem: {
            id: op.opId,
            statusLabel: isMoveOrRename
              ? "نقل"
              : op.kind === "write_to_disk"
                ? "إضافة"
                : "تعديل",
            direction: "app_to_disk",
            fileName: op.fileName,
            clientName: op.clientName,
            caseSubject: op.caseSubject,
            relativePath: op.relativePath,
            message: isMoveOrRename
              ? "تم نقل الملف على الجهاز ومطابقة بصمته بنجاح."
              : "تم التحقق من تطابق الملف على الجهاز مسبقاً.",
          },
          tombstones: removeTombstoneFor(tombstones, {
            docId: appDoc.id,
            relativePath: op.relativePath,
          }),
          resolvedDocId: appDoc.id,
          resolvedHash: existingHash,
        };
      }
    }

    const writeResult = await adapter.writeFile(
      op.relativePath,
      toFileObject(appBlob, op.fileName, appDoc.type),
    );
    if (writeResult.sha256 !== appHash) {
      throw new Error("فشل التحقق من بصمة الملف بعد الكتابة إلى الجهاز.");
    }

    if (op.previousRelativePath && op.previousRelativePath !== op.relativePath) {
      await adapter.deleteFile(op.previousRelativePath);
    }

    manifest[appDoc.id] = {
      docId: appDoc.id,
      clientId: op.clientId,
      clientName: op.clientName,
      caseId: op.caseId,
      caseSubject: op.caseSubject,
      fileName: op.fileName,
      relativePath: op.relativePath,
      size: writeResult.size,
      sha256: writeResult.sha256,
      lastModified: writeResult.lastModified,
      appUpdatedAt: appDoc.updated_at || appDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };

    return {
      reportItem: {
        id: op.opId,
        statusLabel: isMoveOrRename
          ? "نقل"
          : op.kind === "write_to_disk"
            ? "إضافة"
            : "تعديل",
        direction: "app_to_disk",
        fileName: op.fileName,
        clientName: op.clientName,
        caseSubject: op.caseSubject,
        relativePath: op.relativePath,
        message:
          op.kind === "write_to_disk"
            ? "تم إنشاء الملف في مجلد القضية على الجهاز والتحقق من بصمته."
            : isMoveOrRename
              ? "تم نقل/تحديث الملف على الجهاز وفق الاسم والمسار المحدث في التطبيق."
              : "تم تحديث الملف على الجهاز وفق نسخة التطبيق.",
      },
      tombstones: removeTombstoneFor(tombstones, {
        docId: appDoc.id,
        relativePath: op.relativePath,
      }),
      resolvedDocId: appDoc.id,
      resolvedHash: writeResult.sha256,
    };
  }

  if (op.kind === "import_to_app") {
    const diskFile = await adapter.readFile(op.relativePath);
    if (!diskFile) {
      throw new Error("لم يتم العثور على الملف على الجهاز أثناء الاستيراد.");
    }
    const diskHash = await computeSha256(diskFile);

    const existingManifest = Object.values(manifest).find(
      (m) => m.relativePath === op.relativePath,
    );
    if (existingManifest) {
      const existingDoc = appBridge
        .getDocuments()
        .find((d) => d.id === existingManifest.docId);
      if (existingDoc) {
        const existingBlob = await appBridge.getDocumentFile(existingDoc.id);
        if (existingBlob) {
          const existingAppHash = await computeSha256(existingBlob);
          if (existingAppHash === diskHash) {
            return {
              reportItem: {
                id: op.opId,
                statusLabel: "متزامن",
                direction: "none",
                fileName: op.fileName,
                clientName: op.clientName,
                caseSubject: op.caseSubject,
                relativePath: op.relativePath,
                message: "الملف مستورد ومتزامن مسبقاً.",
              },
              tombstones,
              resolvedDocId: existingDoc.id,
              resolvedHash: existingAppHash,
            };
          }
        }
      }
    }

    const caseDocs = appBridge
      .getDocuments()
      .filter((d) => d.case_id === op.caseId);
    for (const d of caseDocs) {
      const blob = await appBridge.getDocumentFile(d.id);
      if (blob && (await computeSha256(blob)) === diskHash) {
        manifest[d.id] = {
          docId: d.id,
          clientId: op.clientId,
          clientName: op.clientName,
          caseId: op.caseId,
          caseSubject: op.caseSubject,
          fileName: op.fileName,
          relativePath: op.relativePath,
          size: diskFile.size,
          sha256: diskHash,
          lastModified: diskFile.lastModified,
          appUpdatedAt: d.updated_at || d.added_at || nowIso,
          syncState: "synced",
          lastSyncedAt: nowIso,
        };
        return {
          reportItem: {
            id: op.opId,
            statusLabel: "متزامن",
            direction: "none",
            fileName: op.fileName,
            clientName: op.clientName,
            caseSubject: op.caseSubject,
            relativePath: op.relativePath,
            message: "تم ربط الملف بوثيقة مطابقة موجودة دون تكرار.",
          },
          tombstones,
          resolvedDocId: d.id,
          resolvedHash: diskHash,
        };
      }
    }

    const createdDoc = await appBridge.addDocumentFromDisk(op.caseId, diskFile);
    const verifiedBlob = await appBridge.getDocumentFile(createdDoc.id);
    if (!verifiedBlob) {
      throw new Error("فشل التحقق من حفظ الوثيقة داخل التطبيق بعد الاستيراد.");
    }
    const verifiedHash = await computeSha256(verifiedBlob);
    if (verifiedHash !== diskHash) {
      throw new Error("عدم تطابق البصمة بعد استيراد الملف إلى التطبيق.");
    }

    manifest[createdDoc.id] = {
      docId: createdDoc.id,
      clientId: op.clientId,
      clientName: op.clientName,
      caseId: op.caseId,
      caseSubject: op.caseSubject,
      fileName: op.fileName,
      relativePath: op.relativePath,
      size: diskFile.size,
      sha256: diskHash,
      lastModified: diskFile.lastModified,
      appUpdatedAt: createdDoc.updated_at || createdDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };

    return {
      reportItem: {
        id: op.opId,
        statusLabel: "إضافة",
        direction: "disk_to_app",
        fileName: op.fileName,
        clientName: op.clientName,
        caseSubject: op.caseSubject,
        relativePath: op.relativePath,
        message: "تم اكتشاف الملف من الجهاز وإضافته إلى وثائق القضية.",
      },
      tombstones: removeTombstoneFor(tombstones, {
        docId: createdDoc.id,
        relativePath: op.relativePath,
      }),
      resolvedDocId: createdDoc.id,
      resolvedHash: diskHash,
    };
  }

  if (op.kind === "update_app") {
    if (!op.docId) {
      throw new Error("معرف الوثيقة مفقود لتحديث الوثيقة داخل التطبيق.");
    }
    const diskFile = await adapter.readFile(op.relativePath);
    if (!diskFile) {
      throw new Error("الملف غير موجود على الجهاز لتحديث التطبيق.");
    }
    const diskHash = await computeSha256(diskFile);
    const updatedDoc = await appBridge.updateDocumentFromDisk(
      op.docId,
      diskFile,
    );
    if (!updatedDoc) {
      throw new Error("تعذر العثور على الوثيقة المستهدفة داخل التطبيق.");
    }
    const verifiedBlob = await appBridge.getDocumentFile(op.docId);
    if (!verifiedBlob || (await computeSha256(verifiedBlob)) !== diskHash) {
      throw new Error("فشل التحقق من تحديث محتوى الوثيقة داخل التطبيق.");
    }

    manifest[op.docId] = {
      docId: op.docId,
      clientId: op.clientId,
      clientName: op.clientName,
      caseId: op.caseId,
      caseSubject: op.caseSubject,
      fileName: op.fileName,
      relativePath: op.relativePath,
      size: diskFile.size,
      sha256: diskHash,
      lastModified: diskFile.lastModified,
      appUpdatedAt: updatedDoc.updated_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };

    return {
      reportItem: {
        id: op.opId,
        statusLabel: "تعديل",
        direction: "disk_to_app",
        fileName: op.fileName,
        clientName: op.clientName,
        caseSubject: op.caseSubject,
        relativePath: op.relativePath,
        message: "تم تحديث محتوى الوثيقة داخل التطبيق وفق التعديل المحلي.",
      },
      tombstones,
      resolvedDocId: op.docId,
      resolvedHash: diskHash,
    };
  }

  if (op.kind === "move_in_app") {
    if (!op.docId) {
      throw new Error("معرف الوثيقة مفقود لتنفيذ النقل داخل التطبيق.");
    }
    const diskFile = await adapter.readFile(op.relativePath);
    if (!diskFile) {
      throw new Error("لم يتم العثور على الملف المنقول على الجهاز.");
    }
    const diskHash = await computeSha256(diskFile);

    let movedDoc: CaseDocument | null = null;
    if (appBridge.moveOrRenameDocumentInApp) {
      movedDoc = await appBridge.moveOrRenameDocumentInApp(
        op.docId,
        op.caseId,
        diskFile,
      );
    } else {
      movedDoc = await appBridge.updateDocumentFromDisk(op.docId, diskFile);
    }

    if (!movedDoc) {
      throw new Error("تعذر نقل/إعادة تسمية الوثيقة داخل التطبيق.");
    }

    manifest[op.docId] = {
      docId: op.docId,
      clientId: op.clientId,
      clientName: op.clientName,
      caseId: op.caseId,
      caseSubject: op.caseSubject,
      fileName: diskFile.name,
      relativePath: op.relativePath,
      size: diskFile.size,
      sha256: diskHash,
      lastModified: diskFile.lastModified,
      appUpdatedAt: movedDoc.updated_at || movedDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };

    let nextTombs = removeTombstoneFor(tombstones, {
      docId: op.docId,
      relativePath: op.relativePath,
    });
    if (op.previousRelativePath) {
      nextTombs = removeTombstoneFor(nextTombs, {
        relativePath: op.previousRelativePath,
      });
    }

    return {
      reportItem: {
        id: op.opId,
        statusLabel: "نقل",
        direction: "disk_to_app",
        fileName: diskFile.name,
        clientName: op.clientName,
        caseSubject: op.caseSubject,
        relativePath: op.relativePath,
        message:
          op.previousRelativePath &&
          op.previousRelativePath.split("/")[1] !==
            op.relativePath.split("/")[1]
            ? `تم نقل الوثيقة في التطبيق إلى قضية «${op.caseSubject}» مع الحفاظ على معرفها الأصلي.`
            : "تم تحديث اسم/مسار الوثيقة داخل التطبيق بعد نقلها أو إعادة تسميتها على الجهاز.",
      },
      tombstones: nextTombs,
      resolvedDocId: op.docId,
      resolvedHash: diskHash,
    };
  }

  if (op.kind === "delete_from_disk") {
    if (adapter.isReadOnly) {
      throw new Error(
        "وضع القراءة فقط لا يسمح بحذف الملفات من مجلد الجهاز.",
      );
    }
    const perm = await adapter.checkPermission("readwrite");
    if (perm !== "granted") {
      throw new Error("فقد التطبيق صلاحية الكتابة/الحذف في مجلد الأرشيف.");
    }

    const diskFile = await adapter.readFile(op.relativePath);
    if (diskFile && op.expectedHash) {
      const currentHash = await computeSha256(diskFile);
      if (currentHash !== op.expectedHash) {
        throw new Error(
          "تم تعديل الملف على الجهاز قبل الحذف؛ تم إيقاف الحذف لحماية البيانات.",
        );
      }
    }

    const deleted = await adapter.deleteFile(op.relativePath);
    if (!deleted || (await adapter.fileExists(op.relativePath))) {
      throw new Error("فشل التحقق من حذف الملف من مجلد الأرشيف.");
    }

    if (op.docId) {
      delete manifest[op.docId];
    }

    const nextTombstones = upsertTombstone(tombstones, {
      docId: op.docId,
      relativePath: op.relativePath,
      clientId: op.clientId,
      caseId: op.caseId,
      fileName: op.fileName,
      sha256: op.expectedHash || "",
      deletedBy: "app",
      deletedAt: nowIso,
    });

    return {
      reportItem: {
        id: op.opId,
        statusLabel: "حذف",
        direction: "app_to_disk",
        fileName: op.fileName,
        clientName: op.clientName,
        caseSubject: op.caseSubject,
        relativePath: op.relativePath,
        message: "تم حذف الملف من مجلد الأرشيف بعد حذفه من التطبيق.",
      },
      tombstones: nextTombstones,
      resolvedDocId: op.docId,
      resolvedHash: op.expectedHash,
      deletedBy: "app",
    };
  }

  if (op.kind === "delete_from_app") {
    const perm = await adapter.checkPermission(
      adapter.isReadOnly ? "read" : "readwrite",
    );
    if (perm !== "granted") {
      throw new Error("لا يمكن حذف الوثيقة من التطبيق بعد فقدان إذن المجلد.");
    }
    if (await adapter.fileExists(op.relativePath)) {
      throw new Error("الملف ما زال موجوداً على الجهاز؛ تم إلغاء الحذف.");
    }

    const targetDoc = op.docId
      ? appBridge.getDocuments().find((d) => d.id === op.docId)
      : undefined;
    if (targetDoc) {
      await appBridge.deleteDocumentFromApp(targetDoc);
      const stillInApp = appBridge
        .getDocuments()
        .some((d) => d.id === targetDoc.id);
      if (stillInApp) {
        throw new Error("فشل التحقق من إزالة الوثيقة من قائمة وثائق القضية.");
      }
    }

    if (op.docId) {
      delete manifest[op.docId];
    }

    const nextTombstones = upsertTombstone(tombstones, {
      docId: op.docId,
      relativePath: op.relativePath,
      clientId: op.clientId,
      caseId: op.caseId,
      fileName: op.fileName,
      sha256: op.expectedHash || "",
      deletedBy: "disk",
      deletedAt: nowIso,
    });

    return {
      reportItem: {
        id: op.opId,
        statusLabel: "حذف",
        direction: "disk_to_app",
        fileName: op.fileName,
        clientName: op.clientName,
        caseSubject: op.caseSubject,
        relativePath: op.relativePath,
        message: "تمت إزالة الوثيقة من التطبيق بعد حذف ملفها من الجهاز.",
      },
      tombstones: nextTombstones,
      resolvedDocId: op.docId,
      resolvedHash: op.expectedHash,
      deletedBy: "disk",
    };
  }

  if (op.kind === "link_existing") {
    if (!op.docId) {
      throw new Error("معرف الوثيقة مفقود للربط.");
    }
    const appDoc = appBridge.getDocuments().find((d) => d.id === op.docId);
    const diskFile = await adapter.readFile(op.relativePath);
    if (!appDoc || !diskFile) {
      throw new Error("تعذر التحقق من طرفي الربط.");
    }
    const diskHash = await computeSha256(diskFile);
    manifest[appDoc.id] = {
      docId: appDoc.id,
      clientId: op.clientId,
      clientName: op.clientName,
      caseId: op.caseId,
      caseSubject: op.caseSubject,
      fileName: op.fileName,
      relativePath: op.relativePath,
      size: diskFile.size,
      sha256: diskHash,
      lastModified: diskFile.lastModified,
      appUpdatedAt: appDoc.updated_at || appDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };
    return {
      reportItem: {
        id: op.opId,
        statusLabel: "متزامن",
        direction: "none",
        fileName: op.fileName,
        clientName: op.clientName,
        caseSubject: op.caseSubject,
        relativePath: op.relativePath,
        message: "تم التحقق من تطابق المحتوى وربط الوثيقة بالملف دون إعادة كتابة.",
      },
      tombstones,
      resolvedDocId: appDoc.id,
      resolvedHash: diskHash,
    };
  }

  throw new Error(`نوع عملية غير مدعوم: ${op.kind}`);
}

async function ensureClientAndCaseDirectories(params: {
  clients: Client[];
  adapter: ArchiveFileSystemAdapter;
  summary: ArchiveSyncSummary;
  onStatusMessage?: (message: string) => void;
}): Promise<void> {
  const { clients, adapter, summary, onStatusMessage } = params;
  if (adapter.isReadOnly || typeof adapter.ensureDirectory !== "function") {
    return;
  }
  if (clients.length === 0) return;

  onStatusMessage?.("يجري إنشاء وتجهيز مجلدات الموكلين والقضايا...");

  const ensuredClients = new Set<string>();
  const ensuredPairs = new Set<string>();

  for (const client of clients) {
    const clientFolder = sanitizeArchiveSegment(client.name, "موكل", 120);
    const clientKey = normalizeArchiveMatchKey(clientFolder);
    const cases = client.cases || [];

    if (cases.length === 0) {
      if (ensuredClients.has(clientKey)) continue;
      ensuredClients.add(clientKey);
      try {
        await adapter.ensureDirectory(clientFolder);
      } catch (err: any) {
        summary.failedCount++;
        summary.operations.push({
          id: createOpId("ensure-dir"),
          statusLabel: "فشل",
          direction: "app_to_disk",
          fileName: "مجلد الموكل",
          clientName: client.name,
          caseSubject: "",
          relativePath: clientFolder,
          message:
            err?.message || `تعذر إنشاء مجلد الموكل: ${clientFolder}`,
        });
      }
      continue;
    }

    for (const caseItem of cases) {
      const caseFolder = buildCaseArchiveFolderName(caseItem);
      const pairKey = `${clientKey}::${normalizeArchiveMatchKey(caseFolder)}`;
      if (ensuredPairs.has(pairKey)) continue;
      ensuredPairs.add(pairKey);
      ensuredClients.add(clientKey);
      try {
        await adapter.ensureDirectory(clientFolder, caseFolder);
      } catch (err: any) {
        summary.failedCount++;
        summary.operations.push({
          id: createOpId("ensure-dir"),
          statusLabel: "فشل",
          direction: "app_to_disk",
          fileName: "مجلد القضية",
          clientName: client.name,
          caseSubject: caseItem.subject,
          relativePath: `${clientFolder}/${caseFolder}`,
          message:
            err?.message ||
            `تعذر إنشاء مجلد القضية: ${clientFolder}/${caseFolder}`,
        });
      }
    }
  }
}

export async function runLocalArchiveSync(
  options: RunLocalArchiveSyncOptions,
): Promise<ArchiveSyncSummary> {
  const {
    adapter,
    appBridge,
    stateStore,
    isAppDataLoading = false,
    resumeIfPending = true,
    confirmDeletions = false,
    forceFullVerify = false,
    shouldInterrupt,
    onPhaseChange,
    onStatusMessage,
    onProgress,
  } = options;

  const summary: ArchiveSyncSummary = {
    newCount: 0,
    modifiedCount: 0,
    movedCount: 0,
    deletedCount: 0,
    identicalCount: 0,
    conflictCount: 0,
    failedCount: 0,
    skippedNotLoadedCount: 0,
    readOnlyExportCandidates: [],
    operations: [],
    conflicts: [],
    pendingDeletions: [],
    needsDeletionConfirmation: false,
    duplicates: [],
    unmatchedDiskFiles: [],
  };

  const pendingLogs: ArchiveSyncLogEntry[] = [];

  if (isAppDataLoading) {
    summary.abortedReason =
      "بيانات التطبيق لا تزال قيد التحميل؛ تم إيقاف المزامنة لمنع أي تغييرات غير دقيقة.";
    onPhaseChange?.("failed");
    return summary;
  }

  const requiredMode = adapter.isReadOnly ? "read" : "readwrite";
  const perm = await adapter.checkPermission(requiredMode);
  if (perm !== "granted") {
    summary.abortedReason =
      "فقد التطبيق صلاحية الوصول إلى مجلد الأرشيف. يرجى منح الإذن أو إعادة تحديد المجلد.";
    onPhaseChange?.("failed");
    return summary;
  }

  let manifest = { ...(await stateStore.getManifest()) };
  let tombstones = [...(await stateStore.getTombstones())];

  // Phase 0: Resume interrupted operations if pending
  const existingJournal = await stateStore.getJournal();
  if (
    existingJournal &&
    existingJournal.status !== "completed" &&
    resumeIfPending
  ) {
    const pendingOps = existingJournal.operations.filter(
      (o) => o.status === "pending" || o.status === "in_progress",
    );
    if (pendingOps.length > 0) {
      onPhaseChange?.("transferring");
      existingJournal.status = "running";
      await stateStore.saveJournal(existingJournal);

      for (let i = 0; i < existingJournal.operations.length; i++) {
        const op = existingJournal.operations[i];
        if (op.status === "completed") continue;
        if (shouldInterrupt?.()) {
          existingJournal.status = "interrupted";
          await stateStore.saveJournal(existingJournal);
          summary.interrupted = true;
          summary.hasPendingResume = true;
          summary.abortedReason =
            "تم إيقاف استئناف المزامنة مؤقتاً؛ يمكنك المتابعة من نقطة التوقف.";
          await safeAppendLogs(stateStore, pendingLogs);
          onPhaseChange?.("failed");
          return summary;
        }

        op.status = "in_progress";
        await stateStore.saveJournal(existingJournal);
        onProgress?.(i + 1, existingJournal.operations.length, op);

        try {
          const result = await executeSingleOperation(
            op,
            adapter,
            appBridge,
            manifest,
            tombstones,
          );
          tombstones = result.tombstones;
          op.status = "completed";
          summary.operations.push(result.reportItem);
          const logEntry = reportItemToLogEntry(result.reportItem, {
            docId: result.resolvedDocId || op.docId,
            caseId: op.caseId,
            clientId: op.clientId,
            sha256: result.resolvedHash || op.expectedHash,
            deletedBy: result.deletedBy,
          });
          if (logEntry) pendingLogs.push(logEntry);

          if (result.reportItem.statusLabel === "إضافة") summary.newCount++;
          else if (result.reportItem.statusLabel === "تعديل")
            summary.modifiedCount++;
          else if (result.reportItem.statusLabel === "نقل") summary.movedCount++;
          else if (result.reportItem.statusLabel === "حذف")
            summary.deletedCount++;
          else if (result.reportItem.statusLabel === "متزامن")
            summary.identicalCount++;
        } catch (err: any) {
          op.status = "failed";
          op.error = err?.message || String(err);
          summary.failedCount++;
          const failReport: ArchiveOperationReportItem = {
            id: op.opId,
            statusLabel: "فشل",
            direction: op.direction,
            fileName: op.fileName,
            clientName: op.clientName,
            caseSubject: op.caseSubject,
            relativePath: op.relativePath,
            message: op.error || "فشل أثناء استئناف العملية.",
          };
          summary.operations.push(failReport);
          const failLog = reportItemToLogEntry(failReport, {
            docId: op.docId,
            caseId: op.caseId,
            clientId: op.clientId,
          });
          if (failLog) pendingLogs.push(failLog);
        }

        await stateStore.saveManifest(manifest);
        await stateStore.saveTombstones(tombstones);
        await stateStore.saveJournal(existingJournal);
      }

      await stateStore.saveJournal(null);
    } else {
      await stateStore.saveJournal(null);
    }
  }

  // Phase 1: Scan disk archive using incremental indexing when unchanged
  onPhaseChange?.("scanning");
  onStatusMessage?.("يجري فحص ملفات مجلد الأرشيف المحلي...");
  const diskScan: ArchiveDiskScanResult = await adapter.scanArchive(manifest, {
    forceFullVerify,
  });
  if (!diskScan.permissionValid || !diskScan.scanComplete) {
    summary.abortedReason =
      diskScan.scanErrors[0] ||
      "تعذر إكمال فحص مجلد الأرشيف بالكامل؛ لم يتم تنفيذ أي حذف حفاظاً على الملفات.";
    await safeAppendLogs(stateStore, pendingLogs);
    onPhaseChange?.("failed");
    return summary;
  }

  // Phase 2: Index App state & compute/reuse SHA-256 for app files
  const clients = appBridge.getClients();
  const appDocs = appBridge.getDocuments();
  const deletedDocIdsSet = new Set(appBridge.getDeletedDocIds());
  const { byCaseId, byFolderPair } = buildCaseLookups(clients);

  interface AppDocAnalyzed {
    doc: CaseDocument;
    caseInfo: CaseTargetInfo;
    relativePath: string;
    hash: string | null;
    size: number;
    blob: File | Blob | null;
  }

  const appById = new Map<string, AppDocAnalyzed>();
  const appByRelativePath = new Map<string, AppDocAnalyzed>();
  const appHashesByCase = new Map<string, AppDocAnalyzed[]>();

  for (let idx = 0; idx < appDocs.length; idx++) {
    const doc = appDocs[idx];
    if (
      onStatusMessage &&
      (idx === 0 || (idx + 1) % 5 === 0 || idx === appDocs.length - 1)
    ) {
      onStatusMessage(
        `يجري فحص وتجهيز وثائق التطبيق (${idx + 1}/${appDocs.length})...`,
      );
    }
    const caseInfo = byCaseId.get(doc.case_id);
    if (!caseInfo) {
      summary.failedCount++;
      const orphanReport: ArchiveOperationReportItem = {
        id: createOpId("orphan-doc"),
        statusLabel: "فشل",
        direction: "none",
        fileName: doc.name,
        clientName: "غير معروف",
        caseSubject: doc.case_id,
        relativePath: doc.name,
        message: "الوثيقة غير مرتبطة بقضية موجودة في قائمة الموكلين.",
      };
      summary.operations.push(orphanReport);
      const l = reportItemToLogEntry(orphanReport, { docId: doc.id });
      if (l) pendingLogs.push(l);
      continue;
    }

    const relativePath = buildArchiveRelativePath(
      caseInfo.client.name,
      caseInfo.caseFolder,
      doc.name,
    );

    const blob = (await appBridge.getDocumentFile(doc.id)) || null;
    let hash: string | null = null;
    const blobSize = blob ? blob.size : doc.size || 0;
    if (blob) {
      const prior = manifest[doc.id];
      const appStamp = doc.updated_at || doc.added_at || "";
      const lastSyncedMs = prior?.lastSyncedAt
        ? new Date(prior.lastSyncedAt).getTime()
        : 0;
      const canReuseAppHash =
        !forceFullVerify &&
        Boolean(prior?.sha256) &&
        prior.size === blob.size &&
        prior.appUpdatedAt === appStamp &&
        lastSyncedMs > 0 &&
        Date.now() - lastSyncedMs > 2500;

      hash = canReuseAppHash ? prior.sha256 : await computeSha256(blob);
    }

    const analyzed: AppDocAnalyzed = {
      doc,
      caseInfo,
      relativePath,
      hash,
      size: blobSize,
      blob,
    };
    appById.set(doc.id, analyzed);
    if (!appByRelativePath.has(relativePath)) {
      appByRelativePath.set(relativePath, analyzed);
    }
    const list = appHashesByCase.get(doc.case_id) || [];
    list.push(analyzed);
    appHashesByCase.set(doc.case_id, list);
  }

  // Phase 3: Index Disk files
  const diskByRelativePath = new Map<string, ArchiveScannedDiskFile>();
  const diskByCaseId = new Map<
    string,
    Array<{ diskFile: ArchiveScannedDiskFile; caseInfo: CaseTargetInfo }>
  >();

  for (const diskFile of diskScan.files) {
    diskByRelativePath.set(diskFile.relativePath, diskFile);
    const pairKey = `${normalizeArchiveMatchKey(diskFile.clientFolder)}::${normalizeArchiveMatchKey(diskFile.caseFolder)}`;
    const caseInfo = byFolderPair.get(pairKey);
    if (!caseInfo) {
      summary.unmatchedDiskFiles.push(diskFile.relativePath);
      continue;
    }
    const list = diskByCaseId.get(caseInfo.caseItem.id) || [];
    list.push({ diskFile, caseInfo });
    diskByCaseId.set(caseInfo.caseItem.id, list);
  }

  // Detect duplicate content inside the same case
  const duplicateSeen = new Set<string>();
  for (const [caseId, items] of appHashesByCase.entries()) {
    const byHash = new Map<string, AppDocAnalyzed[]>();
    for (const item of items) {
      if (!item.hash) continue;
      const arr = byHash.get(item.hash) || [];
      arr.push(item);
      byHash.set(item.hash, arr);
    }
    for (const [hash, group] of byHash.entries()) {
      const diskMatches = (diskByCaseId.get(caseId) || []).filter(
        (d) => d.diskFile.sha256 === hash,
      );
      if (group.length > 1 || (group.length >= 1 && diskMatches.length > 1)) {
        const dupKey = `${caseId}::${hash}`;
        if (!duplicateSeen.has(dupKey)) {
          duplicateSeen.add(dupKey);
          const caseInfo = group[0].caseInfo;
          summary.duplicates.push({
            id: createOpId("dup"),
            clientId: caseInfo.client.id,
            clientName: caseInfo.client.name,
            caseId,
            caseSubject: caseInfo.caseItem.subject,
            sha256: hash,
            items: [
              ...group.map((g) => ({
                source: "app" as const,
                docId: g.doc.id,
                fileName: g.doc.name,
                relativePath: g.relativePath,
                size: g.doc.size,
              })),
              ...diskMatches
                .filter(
                  (d) =>
                    !group.some(
                      (g) => g.relativePath === d.diskFile.relativePath,
                    ),
                )
                .map((d) => ({
                  source: "disk" as const,
                  fileName: d.diskFile.fileName,
                  relativePath: d.diskFile.relativePath,
                  size: d.diskFile.size,
                })),
            ],
          });
        }
      }
    }
  }

  // Phase 4: 3-Way Comparison -> Plan Operations, Moves & Conflicts
  const plannedOps: ArchivePlannedOperation[] = [];
  const handledDocIds = new Set<string>();
  const handledDiskPaths = new Set<string>();
  const claimedDiskPaths = new Map<string, AppDocAnalyzed>();
  const disappearedFromDiskQueue: Array<{
    entry: ArchiveManifestEntry;
    appItem: AppDocAnalyzed;
  }> = [];

  // 4A. Evaluate existing Manifest entries first (using immutable docId!)
  for (const entry of Object.values(manifest)) {
    const appItem = appById.get(entry.docId);
    let diskItem = diskByRelativePath.get(entry.relativePath);
    let activeDiskPath = entry.relativePath;

    if (appItem && appItem.relativePath !== entry.relativePath && !diskItem) {
      const diskAtNew = diskByRelativePath.get(appItem.relativePath);
      if (diskAtNew) {
        diskItem = diskAtNew;
        activeDiskPath = appItem.relativePath;
      }
    }

    if (appItem) handledDocIds.add(appItem.doc.id);
    if (diskItem) handledDiskPaths.add(diskItem.relativePath);

    // Case 1: Both App & Disk exist
    if (appItem && diskItem) {
      claimedDiskPaths.set(activeDiskPath, appItem);
      const pathChangedInApp = appItem.relativePath !== activeDiskPath;

      if (!appItem.hash) {
        plannedOps.push({
          opId: createOpId("op"),
          kind: "update_app",
          direction: "disk_to_app",
          docId: appItem.doc.id,
          clientId: appItem.caseInfo.client.id,
          clientName: appItem.caseInfo.client.name,
          caseId: appItem.caseInfo.caseItem.id,
          caseSubject: appItem.caseInfo.caseItem.subject,
          fileName: diskItem.fileName,
          relativePath: activeDiskPath,
          expectedHash: diskItem.sha256,
          status: "pending",
        });
        continue;
      }

      const appChanged = appItem.hash !== entry.sha256;
      const diskChanged = diskItem.sha256 !== entry.sha256;

      if (
        pathChangedInApp &&
        !diskChanged &&
        !adapter.isReadOnly &&
        !diskByRelativePath.has(appItem.relativePath) &&
        !claimedDiskPaths.has(appItem.relativePath)
      ) {
        claimedDiskPaths.set(appItem.relativePath, appItem);
        plannedOps.push({
          opId: createOpId("op"),
          kind: "update_disk",
          direction: "app_to_disk",
          docId: appItem.doc.id,
          clientId: appItem.caseInfo.client.id,
          clientName: appItem.caseInfo.client.name,
          caseId: appItem.caseInfo.caseItem.id,
          caseSubject: appItem.caseInfo.caseItem.subject,
          fileName: appItem.doc.name,
          relativePath: appItem.relativePath,
          previousRelativePath: activeDiskPath,
          expectedHash: appItem.hash,
          status: "pending",
        });
        continue;
      }

      if (!appChanged && !diskChanged) {
        manifest[entry.docId] = {
          ...entry,
          clientId: appItem.caseInfo.client.id,
          clientName: appItem.caseInfo.client.name,
          caseId: appItem.caseInfo.caseItem.id,
          caseSubject: appItem.caseInfo.caseItem.subject,
          fileName: appItem.doc.name,
          relativePath: activeDiskPath,
          lastModified: diskItem.lastModified,
          appUpdatedAt:
            appItem.doc.updated_at || appItem.doc.added_at || entry.appUpdatedAt,
          syncState: "synced",
        };
        summary.identicalCount++;
        summary.operations.push({
          id: createOpId("sync-ok"),
          statusLabel: "متزامن",
          direction: "none",
          fileName: appItem.doc.name,
          clientName: appItem.caseInfo.client.name,
          caseSubject: appItem.caseInfo.caseItem.subject,
          relativePath: activeDiskPath,
          message: "متطابق (SHA-256) دون الحاجة لإعادة الكتابة.",
        });
      } else if (appChanged && !diskChanged) {
        if (adapter.isReadOnly) {
          summary.readOnlyExportCandidates?.push({
            docId: appItem.doc.id,
            fileName: appItem.doc.name,
            clientName: appItem.caseInfo.client.name,
            caseSubject: appItem.caseInfo.caseItem.subject,
            relativePath: activeDiskPath,
          });
          summary.failedCount++;
          const failReport: ArchiveOperationReportItem = {
            id: createOpId("ro-fail"),
            statusLabel: "فشل",
            direction: "app_to_disk",
            fileName: appItem.doc.name,
            clientName: entry.clientName,
            caseSubject: entry.caseSubject,
            relativePath: activeDiskPath,
            message:
              "تم تعديل الوثيقة في التطبيق لكن المتصفح يعمل بوضع القراءة فقط (يمكنك حفظها يدوياً للجوال أدناه).",
          };
          summary.operations.push(failReport);
          const l = reportItemToLogEntry(failReport, {
            docId: appItem.doc.id,
            caseId: entry.caseId,
            clientId: entry.clientId,
          });
          if (l) pendingLogs.push(l);
        } else {
          plannedOps.push({
            opId: createOpId("op"),
            kind: "update_disk",
            direction: "app_to_disk",
            docId: appItem.doc.id,
            clientId: appItem.caseInfo.client.id,
            clientName: appItem.caseInfo.client.name,
            caseId: appItem.caseInfo.caseItem.id,
            caseSubject: appItem.caseInfo.caseItem.subject,
            fileName: appItem.doc.name,
            relativePath: activeDiskPath,
            expectedHash: appItem.hash,
            status: "pending",
          });
        }
      } else if (!appChanged && diskChanged) {
        plannedOps.push({
          opId: createOpId("op"),
          kind: "update_app",
          direction: "disk_to_app",
          docId: appItem.doc.id,
          clientId: appItem.caseInfo.client.id,
          clientName: appItem.caseInfo.client.name,
          caseId: appItem.caseInfo.caseItem.id,
          caseSubject: appItem.caseInfo.caseItem.subject,
          fileName: diskItem.fileName,
          relativePath: activeDiskPath,
          expectedHash: diskItem.sha256,
          status: "pending",
        });
      } else {
        if (appItem.hash === diskItem.sha256) {
          manifest[entry.docId] = {
            ...entry,
            size: diskItem.size,
            sha256: diskItem.sha256,
            lastModified: diskItem.lastModified,
            appUpdatedAt:
              appItem.doc.updated_at ||
              appItem.doc.added_at ||
              new Date().toISOString(),
            syncState: "synced",
            lastSyncedAt: new Date().toISOString(),
          };
          summary.identicalCount++;
          summary.operations.push({
            id: createOpId("sync-converged"),
            statusLabel: "متزامن",
            direction: "none",
            fileName: entry.fileName,
            clientName: entry.clientName,
            caseSubject: entry.caseSubject,
            relativePath: entry.relativePath,
            message: "تم التعديل في الطرفين بمحتوى متطابق تماماً.",
          });
        } else {
          summary.conflictCount++;
          summary.conflicts.push({
            id: createOpId("conflict"),
            docId: appItem.doc.id,
            clientId: appItem.caseInfo.client.id,
            clientName: appItem.caseInfo.client.name,
            caseId: appItem.caseInfo.caseItem.id,
            caseSubject: appItem.caseInfo.caseItem.subject,
            fileName: entry.fileName,
            relativePath: activeDiskPath,
            conflictType: "both_modified",
            appVersion: {
              name: appItem.doc.name,
              type: appItem.doc.type,
              size: appItem.doc.size,
              sha256: appItem.hash,
              updatedAt: appItem.doc.updated_at || appItem.doc.added_at,
            },
            diskVersion: {
              name: diskItem.fileName,
              type: diskItem.type,
              size: diskItem.size,
              sha256: diskItem.sha256,
              lastModified: diskItem.lastModified,
            },
          });
          const confReport: ArchiveOperationReportItem = {
            id: createOpId("conflict-op"),
            statusLabel: "تعارض",
            direction: "conflict",
            fileName: entry.fileName,
            clientName: entry.clientName,
            caseSubject: entry.caseSubject,
            relativePath: activeDiskPath,
            message:
              "تم تعديل الملف في التطبيق وعلى الجهاز معاً؛ بانتظار اختيار المستخدم.",
          };
          summary.operations.push(confReport);
          const l = reportItemToLogEntry(confReport, {
            docId: appItem.doc.id,
            caseId: appItem.caseInfo.caseItem.id,
            clientId: appItem.caseInfo.client.id,
          });
          if (l) pendingLogs.push(l);
        }
      }
      continue;
    }

    // Case 2: Deleted from App, still on Disk
    if (!appItem && diskItem) {
      const diskChanged = diskItem.sha256 !== entry.sha256;
      if (diskChanged) {
        summary.conflictCount++;
        summary.conflicts.push({
          id: createOpId("conflict"),
          docId: entry.docId,
          clientId: entry.clientId,
          clientName: entry.clientName,
          caseId: entry.caseId,
          caseSubject: entry.caseSubject,
          fileName: entry.fileName,
          relativePath: entry.relativePath,
          conflictType: "disk_modified_app_deleted",
          diskVersion: {
            name: diskItem.fileName,
            type: diskItem.type,
            size: diskItem.size,
            sha256: diskItem.sha256,
            lastModified: diskItem.lastModified,
          },
        });
        const confReport: ArchiveOperationReportItem = {
          id: createOpId("conflict-op"),
          statusLabel: "تعارض",
          direction: "conflict",
          fileName: entry.fileName,
          clientName: entry.clientName,
          caseSubject: entry.caseSubject,
          relativePath: entry.relativePath,
          message:
            "حُذفت الوثيقة من التطبيق لكنها عُدّلت على الجهاز؛ بانتظار قرارك.",
        };
        summary.operations.push(confReport);
        const l = reportItemToLogEntry(confReport, {
          docId: entry.docId,
          caseId: entry.caseId,
          clientId: entry.clientId,
        });
        if (l) pendingLogs.push(l);
      } else if (adapter.isReadOnly) {
        summary.failedCount++;
        const failReport: ArchiveOperationReportItem = {
          id: createOpId("ro-del-fail"),
          statusLabel: "فشل",
          direction: "app_to_disk",
          fileName: entry.fileName,
          clientName: entry.clientName,
          caseSubject: entry.caseSubject,
          relativePath: entry.relativePath,
          message:
            "تم حذف الوثيقة من التطبيق لكن وضع القراءة فقط يمنع الحذف من الجهاز.",
        };
        summary.operations.push(failReport);
        const l = reportItemToLogEntry(failReport, {
          docId: entry.docId,
          caseId: entry.caseId,
          clientId: entry.clientId,
        });
        if (l) pendingLogs.push(l);
      } else {
        plannedOps.push({
          opId: createOpId("op"),
          kind: "delete_from_disk",
          direction: "app_to_disk",
          docId: entry.docId,
          clientId: entry.clientId,
          clientName: entry.clientName,
          caseId: entry.caseId,
          caseSubject: entry.caseSubject,
          fileName: entry.fileName,
          relativePath: entry.relativePath,
          expectedHash: entry.sha256,
          status: "pending",
        });
      }
      continue;
    }

    // Case 3: Missing from Disk at old path, still in App -> defer until after we check for disk move/rename!
    if (appItem && !diskItem) {
      disappearedFromDiskQueue.push({ entry, appItem });
      continue;
    }

    // Case 4: Deleted from BOTH App & Disk
    if (!appItem && !diskItem) {
      tombstones = upsertTombstone(tombstones, {
        docId: entry.docId,
        relativePath: entry.relativePath,
        clientId: entry.clientId,
        caseId: entry.caseId,
        fileName: entry.fileName,
        sha256: entry.sha256,
        deletedBy: "app",
        deletedAt: new Date().toISOString(),
      });
      delete manifest[entry.docId];
    }
  }

  // 4B. Evaluate New/Untracked App Documents (not yet in Manifest)
  for (const appItem of appById.values()) {
    if (handledDocIds.has(appItem.doc.id)) {
      continue;
    }

    const tombById = tombstones.find(
      (t) => t.docId === appItem.doc.id && t.deletedBy === "disk",
    );
    if (tombById) {
      plannedOps.push({
        opId: createOpId("op"),
        kind: "delete_from_app",
        direction: "disk_to_app",
        docId: appItem.doc.id,
        clientId: appItem.caseInfo.client.id,
        clientName: appItem.caseInfo.client.name,
        caseId: appItem.caseInfo.caseItem.id,
        caseSubject: appItem.caseInfo.caseItem.subject,
        fileName: appItem.doc.name,
        relativePath: appItem.relativePath,
        expectedHash: appItem.hash || tombById.sha256,
        status: "pending",
      });
      continue;
    }

    if (deletedDocIdsSet.has(appItem.doc.id)) {
      continue;
    }

    const diskAtTarget = diskByRelativePath.get(appItem.relativePath);
    if (!appItem.hash) {
      if (diskAtTarget) {
        handledDiskPaths.add(diskAtTarget.relativePath);
        plannedOps.push({
          opId: createOpId("op"),
          kind: "update_app",
          direction: "disk_to_app",
          docId: appItem.doc.id,
          clientId: appItem.caseInfo.client.id,
          clientName: appItem.caseInfo.client.name,
          caseId: appItem.caseInfo.caseItem.id,
          caseSubject: appItem.caseInfo.caseItem.subject,
          fileName: diskAtTarget.fileName,
          relativePath: appItem.relativePath,
          expectedHash: diskAtTarget.sha256,
          status: "pending",
        });
        continue;
      }

      // Document metadata exists (e.g. cloud record) without a local downloaded blob in IndexedDB.
      // Per user preference: NEVER re-download from cloud during local sync, and do NOT count as failure!
      summary.skippedNotLoadedCount++;
      continue;
    }

    if (claimedDiskPaths.has(appItem.relativePath)) {
      const firstClaimer = claimedDiskPaths.get(appItem.relativePath)!;
      if (
        firstClaimer.hash &&
        appItem.hash &&
        firstClaimer.hash === appItem.hash
      ) {
        summary.identicalCount++;
        summary.operations.push({
          id: createOpId("dup-path-same"),
          statusLabel: "متزامن",
          direction: "none",
          fileName: appItem.doc.name,
          clientName: appItem.caseInfo.client.name,
          caseSubject: appItem.caseInfo.caseItem.subject,
          relativePath: appItem.relativePath,
          message:
            "توجد نسخة مطابقة تماماً بالاسم والمحتوى داخل نفس القضية؛ لم يتم إنشاء نسخة مكررة.",
        });
      } else {
        summary.failedCount++;
        const failReport: ArchiveOperationReportItem = {
          id: createOpId("dup-path-diff"),
          statusLabel: "فشل",
          direction: "app_to_disk",
          fileName: appItem.doc.name,
          clientName: appItem.caseInfo.client.name,
          caseSubject: appItem.caseInfo.caseItem.subject,
          relativePath: appItem.relativePath,
          message:
            "توجد وثيقة أخرى في التطبيق بنفس الاسم ومحتوى مختلف داخل نفس القضية؛ يرجى إعادة تسمية إحدى الوثيقتين لتجنب الكتابة فوقها.",
        };
        summary.operations.push(failReport);
        const l = reportItemToLogEntry(failReport, {
          docId: appItem.doc.id,
          caseId: appItem.caseInfo.caseItem.id,
          clientId: appItem.caseInfo.client.id,
        });
        if (l) pendingLogs.push(l);
      }
      continue;
    }

    if (diskAtTarget) {
      handledDiskPaths.add(diskAtTarget.relativePath);
      claimedDiskPaths.set(appItem.relativePath, appItem);
      if (diskAtTarget.sha256 === appItem.hash) {
        plannedOps.push({
          opId: createOpId("op"),
          kind: "link_existing",
          direction: "none",
          docId: appItem.doc.id,
          clientId: appItem.caseInfo.client.id,
          clientName: appItem.caseInfo.client.name,
          caseId: appItem.caseInfo.caseItem.id,
          caseSubject: appItem.caseInfo.caseItem.subject,
          fileName: appItem.doc.name,
          relativePath: appItem.relativePath,
          expectedHash: appItem.hash,
          status: "pending",
        });
      } else {
        summary.conflictCount++;
        summary.conflicts.push({
          id: createOpId("conflict"),
          docId: appItem.doc.id,
          clientId: appItem.caseInfo.client.id,
          clientName: appItem.caseInfo.client.name,
          caseId: appItem.caseInfo.caseItem.id,
          caseSubject: appItem.caseInfo.caseItem.subject,
          fileName: appItem.doc.name,
          relativePath: appItem.relativePath,
          conflictType: "untracked_collision",
          appVersion: {
            name: appItem.doc.name,
            type: appItem.doc.type,
            size: appItem.doc.size,
            sha256: appItem.hash,
            updatedAt: appItem.doc.updated_at || appItem.doc.added_at,
          },
          diskVersion: {
            name: diskAtTarget.fileName,
            type: diskAtTarget.type,
            size: diskAtTarget.size,
            sha256: diskAtTarget.sha256,
            lastModified: diskAtTarget.lastModified,
          },
        });
        const confReport: ArchiveOperationReportItem = {
          id: createOpId("conflict-col"),
          statusLabel: "تعارض",
          direction: "conflict",
          fileName: appItem.doc.name,
          clientName: appItem.caseInfo.client.name,
          caseSubject: appItem.caseInfo.caseItem.subject,
          relativePath: appItem.relativePath,
          message:
            "يوجد ملف بنفس الاسم ومحتوى مختلف على الجهاز قبل أول مزامنة؛ يرجى اختيار النسخة المعتمدة.",
        };
        summary.operations.push(confReport);
        const l = reportItemToLogEntry(confReport, {
          docId: appItem.doc.id,
          caseId: appItem.caseInfo.caseItem.id,
          clientId: appItem.caseInfo.client.id,
        });
        if (l) pendingLogs.push(l);
      }
      continue;
    }

    if (adapter.isReadOnly) {
      summary.readOnlyExportCandidates?.push({
        docId: appItem.doc.id,
        fileName: appItem.doc.name,
        clientName: appItem.caseInfo.client.name,
        caseSubject: appItem.caseInfo.caseItem.subject,
        relativePath: appItem.relativePath,
      });
      summary.failedCount++;
      const failReport: ArchiveOperationReportItem = {
        id: createOpId("ro-add-fail"),
        statusLabel: "فشل",
        direction: "app_to_disk",
        fileName: appItem.doc.name,
        clientName: appItem.caseInfo.client.name,
        caseSubject: appItem.caseInfo.caseItem.subject,
        relativePath: appItem.relativePath,
        message:
          "المتصفح يعمل بوضع القراءة فقط ولا يدعم الكتابة المباشرة للمجلد (يمكنك حفظ الملف يدوياً للجوال أدناه).",
      };
      summary.operations.push(failReport);
      const l = reportItemToLogEntry(failReport, {
        docId: appItem.doc.id,
        caseId: appItem.caseInfo.caseItem.id,
        clientId: appItem.caseInfo.client.id,
      });
      if (l) pendingLogs.push(l);
      continue;
    }

    claimedDiskPaths.set(appItem.relativePath, appItem);
    plannedOps.push({
      opId: createOpId("op"),
      kind: "write_to_disk",
      direction: "app_to_disk",
      docId: appItem.doc.id,
      clientId: appItem.caseInfo.client.id,
      clientName: appItem.caseInfo.client.name,
      caseId: appItem.caseInfo.caseItem.id,
      caseSubject: appItem.caseInfo.caseItem.subject,
      fileName: appItem.doc.name,
      relativePath: appItem.relativePath,
      expectedHash: appItem.hash,
      status: "pending",
    });
  }

  // 4B-bis. Match unambiguous 1-to-1 Disk Moves / Renames against disappeared manifest entries
  if (disappearedFromDiskQueue.length > 0) {
    const untrackedValidDiskFiles: Array<{
      diskFile: ArchiveScannedDiskFile;
      caseInfo: CaseTargetInfo;
    }> = [];

    for (const items of diskByCaseId.values()) {
      for (const item of items) {
        if (handledDiskPaths.has(item.diskFile.relativePath)) continue;
        const tomb = findMatchingTombstone(tombstones, {
          relativePath: item.diskFile.relativePath,
          sha256: item.diskFile.sha256,
        });
        if (
          tomb &&
          tomb.deletedBy === "app" &&
          item.diskFile.lastModified <=
            new Date(tomb.deletedAt).getTime() + 1000
        ) {
          continue;
        }
        untrackedValidDiskFiles.push(item);
      }
    }

    const disappearedBySignature = new Map<
      string,
      Array<{ entry: ArchiveManifestEntry; appItem: AppDocAnalyzed }>
    >();
    for (const d of disappearedFromDiskQueue) {
      const effectiveHash = d.appItem.hash || d.entry.sha256;
      const effectiveSize = d.appItem.blob ? d.appItem.size : d.entry.size;
      const sig = `${effectiveHash}::${effectiveSize}`;
      const arr = disappearedBySignature.get(sig) || [];
      arr.push(d);
      disappearedBySignature.set(sig, arr);
    }

    const diskBySignature = new Map<
      string,
      Array<{ diskFile: ArchiveScannedDiskFile; caseInfo: CaseTargetInfo }>
    >();
    for (const u of untrackedValidDiskFiles) {
      const sig = `${u.diskFile.sha256}::${u.diskFile.size}`;
      const arr = diskBySignature.get(sig) || [];
      arr.push(u);
      diskBySignature.set(sig, arr);
    }

    for (const item of disappearedFromDiskQueue) {
      const { entry, appItem } = item;
      const effectiveHash = appItem.hash || entry.sha256;
      const effectiveSize = appItem.blob ? appItem.size : entry.size;
      const sig = `${effectiveHash}::${effectiveSize}`;

      const vanishedMatches = disappearedBySignature.get(sig) || [];
      const newDiskMatches = diskBySignature.get(sig) || [];
      const appModifiedContent =
        Boolean(appItem.hash) && appItem.hash !== entry.sha256;

      // Strictly 1-to-1 unambiguous match (same SHA-256 + size, app content didn't diverge)
      if (
        !appModifiedContent &&
        vanishedMatches.length === 1 &&
        newDiskMatches.length === 1 &&
        appBridge.moveOrRenameDocumentInApp
      ) {
        const target = newDiskMatches[0];
        handledDiskPaths.add(target.diskFile.relativePath);
        plannedOps.push({
          opId: createOpId("op"),
          kind: "move_in_app",
          direction: "disk_to_app",
          docId: appItem.doc.id,
          clientId: target.caseInfo.client.id,
          clientName: target.caseInfo.client.name,
          caseId: target.caseInfo.caseItem.id,
          caseSubject: target.caseInfo.caseItem.subject,
          fileName: target.diskFile.fileName,
          relativePath: target.diskFile.relativePath,
          previousRelativePath: entry.relativePath,
          expectedHash: target.diskFile.sha256,
          status: "pending",
        });
        continue;
      }

      // Not a move/rename -> handle as genuine deletion from disk (or conflict if modified in app)
      if (!appItem.hash) {
        plannedOps.push({
          opId: createOpId("op"),
          kind: "delete_from_app",
          direction: "disk_to_app",
          docId: appItem.doc.id,
          clientId: entry.clientId,
          clientName: entry.clientName,
          caseId: entry.caseId,
          caseSubject: entry.caseSubject,
          fileName: entry.fileName,
          relativePath: entry.relativePath,
          expectedHash: entry.sha256,
          status: "pending",
        });
      } else if (appModifiedContent) {
        summary.conflictCount++;
        summary.conflicts.push({
          id: createOpId("conflict"),
          docId: appItem.doc.id,
          clientId: entry.clientId,
          clientName: entry.clientName,
          caseId: entry.caseId,
          caseSubject: entry.caseSubject,
          fileName: entry.fileName,
          relativePath: entry.relativePath,
          conflictType: "app_modified_disk_deleted",
          appVersion: {
            name: appItem.doc.name,
            type: appItem.doc.type,
            size: appItem.doc.size,
            sha256: appItem.hash,
            updatedAt: appItem.doc.updated_at || appItem.doc.added_at,
          },
        });
        const confReport: ArchiveOperationReportItem = {
          id: createOpId("conflict-op"),
          statusLabel: "تعارض",
          direction: "conflict",
          fileName: entry.fileName,
          clientName: entry.clientName,
          caseSubject: entry.caseSubject,
          relativePath: entry.relativePath,
          message:
            "عُدّلت الوثيقة في التطبيق لكنها حُذفت من الجهاز؛ بانتظار قرارك.",
        };
        summary.operations.push(confReport);
        const l = reportItemToLogEntry(confReport, {
          docId: appItem.doc.id,
          caseId: entry.caseId,
          clientId: entry.clientId,
        });
        if (l) pendingLogs.push(l);
      } else {
        plannedOps.push({
          opId: createOpId("op"),
          kind: "delete_from_app",
          direction: "disk_to_app",
          docId: appItem.doc.id,
          clientId: entry.clientId,
          clientName: entry.clientName,
          caseId: entry.caseId,
          caseSubject: entry.caseSubject,
          fileName: entry.fileName,
          relativePath: entry.relativePath,
          expectedHash: entry.sha256,
          status: "pending",
        });
      }
    }
  }

  // 4C. Evaluate New/Untracked Disk Files
  for (const [caseId, diskItems] of diskByCaseId.entries()) {
    for (const { diskFile, caseInfo } of diskItems) {
      if (handledDiskPaths.has(diskFile.relativePath)) continue;

      const tomb = findMatchingTombstone(tombstones, {
        relativePath: diskFile.relativePath,
        sha256: diskFile.sha256,
      });
      if (
        tomb &&
        tomb.deletedBy === "app" &&
        diskFile.lastModified <= new Date(tomb.deletedAt).getTime() + 1000
      ) {
        if (!adapter.isReadOnly) {
          plannedOps.push({
            opId: createOpId("op"),
            kind: "delete_from_disk",
            direction: "app_to_disk",
            docId: tomb.docId,
            clientId: caseInfo.client.id,
            clientName: caseInfo.client.name,
            caseId,
            caseSubject: caseInfo.caseItem.subject,
            fileName: diskFile.fileName,
            relativePath: diskFile.relativePath,
            expectedHash: diskFile.sha256,
            status: "pending",
          });
        }
        continue;
      }

      const matchingAppDocs = (appHashesByCase.get(caseId) || []).filter(
        (a) => a.hash === diskFile.sha256,
      );
      if (matchingAppDocs.length > 0) {
        const dupKey = `${caseId}::${diskFile.sha256}`;
        if (!duplicateSeen.has(dupKey)) {
          duplicateSeen.add(dupKey);
          summary.duplicates.push({
            id: createOpId("dup"),
            clientId: caseInfo.client.id,
            clientName: caseInfo.client.name,
            caseId,
            caseSubject: caseInfo.caseItem.subject,
            sha256: diskFile.sha256,
            items: [
              ...matchingAppDocs.map((g) => ({
                source: "app" as const,
                docId: g.doc.id,
                fileName: g.doc.name,
                relativePath: g.relativePath,
                size: g.doc.size,
              })),
              {
                source: "disk" as const,
                fileName: diskFile.fileName,
                relativePath: diskFile.relativePath,
                size: diskFile.size,
              },
            ],
          });
        }
        continue;
      }

      plannedOps.push({
        opId: createOpId("op"),
        kind: "import_to_app",
        direction: "disk_to_app",
        clientId: caseInfo.client.id,
        clientName: caseInfo.client.name,
        caseId,
        caseSubject: caseInfo.caseItem.subject,
        fileName: diskFile.fileName,
        relativePath: diskFile.relativePath,
        expectedHash: diskFile.sha256,
        status: "pending",
      });
    }
  }

  // Separate deletions if confirmation is required before deleting from the other side
  const executionOps: ArchivePlannedOperation[] = [];
  for (const op of plannedOps) {
    if (
      confirmDeletions &&
      (op.kind === "delete_from_disk" || op.kind === "delete_from_app")
    ) {
      const pendingItem: ArchivePendingDeletion = {
        id: op.opId,
        kind: op.kind,
        direction: op.direction as "app_to_disk" | "disk_to_app",
        deletedSourceLabel:
          op.kind === "delete_from_disk"
            ? "حُذف من التطبيق"
            : "حُذف من الجهاز",
        targetDescription:
          op.kind === "delete_from_disk"
            ? "سيُحذف الملف من مجلد الجهاز"
            : "ستُحذف الوثيقة من التطبيق",
        docId: op.docId,
        clientId: op.clientId,
        clientName: op.clientName,
        caseId: op.caseId,
        caseSubject: op.caseSubject,
        fileName: op.fileName,
        relativePath: op.relativePath,
        expectedHash: op.expectedHash,
      };
      summary.pendingDeletions.push(pendingItem);
      summary.needsDeletionConfirmation = true;
      pendingLogs.push({
        id: createOpId("log"),
        timestamp: new Date().toISOString(),
        action: "حذف",
        fileName: op.fileName,
        clientName: op.clientName,
        caseSubject: op.caseSubject,
        relativePath: op.relativePath,
        source: op.kind === "delete_from_disk" ? "التطبيق" : "الكمبيوتر",
        result: "بانتظار_التأكيد",
        docId: op.docId,
        caseId: op.caseId,
        clientId: op.clientId,
        sha256: op.expectedHash,
        deletedBy: op.kind === "delete_from_disk" ? "app" : "disk",
      });
    } else {
      executionOps.push(op);
    }
  }

  // Phase 5: Persist Journal & Execute Non-Deferred Operations Step-by-Step
  if (executionOps.length > 0) {
    const hasUpdateOps = executionOps.some(
      (o) =>
        o.kind === "update_app" ||
        o.kind === "update_disk" ||
        o.kind === "move_in_app",
    );
    onPhaseChange?.(hasUpdateOps ? "updating" : "transferring");

    const journal: ArchiveSyncJournal = {
      journalId: createOpId("journal"),
      startedAt: new Date().toISOString(),
      status: "running",
      operations: executionOps,
    };
    await stateStore.saveJournal(journal);

    for (let i = 0; i < journal.operations.length; i++) {
      const op = journal.operations[i];

      if (shouldInterrupt?.()) {
        journal.status = "interrupted";
        await stateStore.saveJournal(journal);
        await stateStore.saveManifest(manifest);
        await stateStore.saveTombstones(tombstones);
        await safeAppendLogs(stateStore, pendingLogs);
        summary.interrupted = true;
        summary.hasPendingResume = true;
        summary.abortedReason =
          "انقطعت عملية المزامنة قبل اكتمالها؛ تم حفظ التقدم لاستئنافه لاحقاً دون تكرار.";
        onPhaseChange?.("failed");
        return summary;
      }

      if (op.kind === "update_app" || op.kind === "update_disk" || op.kind === "move_in_app") {
        onPhaseChange?.("updating");
      } else {
        onPhaseChange?.("transferring");
      }

      op.status = "in_progress";
      await stateStore.saveJournal(journal);
      onProgress?.(i + 1, journal.operations.length, op);

      try {
        const result = await executeSingleOperation(
          op,
          adapter,
          appBridge,
          manifest,
          tombstones,
        );
        tombstones = result.tombstones;
        op.status = "completed";
        summary.operations.push(result.reportItem);

        const logEntry = reportItemToLogEntry(result.reportItem, {
          docId: result.resolvedDocId || op.docId,
          caseId: op.caseId,
          clientId: op.clientId,
          sha256: result.resolvedHash || op.expectedHash,
          deletedBy: result.deletedBy,
        });
        if (logEntry) pendingLogs.push(logEntry);

        if (result.reportItem.statusLabel === "إضافة") summary.newCount++;
        else if (result.reportItem.statusLabel === "تعديل")
          summary.modifiedCount++;
        else if (result.reportItem.statusLabel === "نقل") summary.movedCount++;
        else if (result.reportItem.statusLabel === "حذف")
          summary.deletedCount++;
        else if (result.reportItem.statusLabel === "متزامن")
          summary.identicalCount++;
      } catch (err: any) {
        op.status = "failed";
        op.error = err?.message || String(err);
        summary.failedCount++;
        const failReport: ArchiveOperationReportItem = {
          id: op.opId,
          statusLabel: "فشل",
          direction: op.direction,
          fileName: op.fileName,
          clientName: op.clientName,
          caseSubject: op.caseSubject,
          relativePath: op.relativePath,
          message: op.error || "فشل تنفيذ العملية.",
        };
        summary.operations.push(failReport);
        const failLog = reportItemToLogEntry(failReport, {
          docId: op.docId,
          caseId: op.caseId,
          clientId: op.clientId,
        });
        if (failLog) pendingLogs.push(failLog);
      }

      await stateStore.saveManifest(manifest);
      await stateStore.saveTombstones(tombstones);
      await stateStore.saveJournal(journal);
    }

    await stateStore.saveJournal(null);
  } else {
    await stateStore.saveManifest(manifest);
    await stateStore.saveTombstones(tombstones);
  }

  await ensureClientAndCaseDirectories({
    clients,
    adapter,
    summary,
    onStatusMessage,
  });

  await safeAppendLogs(stateStore, pendingLogs);
  summary.completedAt = new Date().toISOString();

  if (summary.abortedReason || summary.failedCount > 0) {
    onPhaseChange?.("failed");
  } else if (summary.needsDeletionConfirmation) {
    onPhaseChange?.("needs_deletion_confirmation");
  } else if (summary.conflictCount > 0) {
    onPhaseChange?.("has_conflicts");
  } else {
    onPhaseChange?.("completed");
  }

  return summary;
}

export async function confirmPendingArchiveDeletions(params: {
  decisions: Array<{
    pending: ArchivePendingDeletion;
    decision: "confirm_delete" | "restore";
  }>;
  adapter: ArchiveFileSystemAdapter;
  appBridge: AppDocumentBridge;
  stateStore: ArchiveStateStore;
}): Promise<{
  deletedCount: number;
  restoredCount: number;
  failedCount: number;
  reports: ArchiveOperationReportItem[];
}> {
  const { decisions, adapter, appBridge, stateStore } = params;
  const manifest = { ...(await stateStore.getManifest()) };
  let tombstones = [...(await stateStore.getTombstones())];
  const reports: ArchiveOperationReportItem[] = [];
  const logs: ArchiveSyncLogEntry[] = [];
  let deletedCount = 0;
  let restoredCount = 0;
  let failedCount = 0;

  const perm = await adapter.checkPermission(
    adapter.isReadOnly ? "read" : "readwrite",
  );
  if (perm !== "granted") {
    throw new Error("فقد التطبيق صلاحية الوصول إلى مجلد الأرشيف.");
  }

  for (const { pending, decision } of decisions) {
    try {
      if (decision === "confirm_delete") {
        const plannedOp: ArchivePlannedOperation = {
          opId: pending.id,
          kind: pending.kind,
          direction: pending.direction,
          docId: pending.docId,
          clientId: pending.clientId,
          clientName: pending.clientName,
          caseId: pending.caseId,
          caseSubject: pending.caseSubject,
          fileName: pending.fileName,
          relativePath: pending.relativePath,
          expectedHash: pending.expectedHash,
          status: "in_progress",
        };
        const res = await executeSingleOperation(
          plannedOp,
          adapter,
          appBridge,
          manifest,
          tombstones,
        );
        tombstones = res.tombstones;
        deletedCount++;
        reports.push(res.reportItem);
        const l = reportItemToLogEntry(res.reportItem, {
          docId: pending.docId,
          caseId: pending.caseId,
          clientId: pending.clientId,
          sha256: pending.expectedHash,
          deletedBy: res.deletedBy,
        });
        if (l) logs.push(l);
      } else {
        // Restore deleted side from whichever side still has the bytes
        const restoreKind =
          pending.kind === "delete_from_disk" ? "import_to_app" : "write_to_disk";
        const restoreDir =
          restoreKind === "import_to_app" ? "disk_to_app" : "app_to_disk";
        const plannedRestore: ArchivePlannedOperation = {
          opId: createOpId("restore"),
          kind: restoreKind,
          direction: restoreDir,
          docId: pending.docId,
          clientId: pending.clientId,
          clientName: pending.clientName,
          caseId: pending.caseId,
          caseSubject: pending.caseSubject,
          fileName: pending.fileName,
          relativePath: pending.relativePath,
          expectedHash: pending.expectedHash,
          status: "in_progress",
        };
        tombstones = removeTombstoneFor(tombstones, {
          docId: pending.docId,
          relativePath: pending.relativePath,
        });
        const res = await executeSingleOperation(
          plannedRestore,
          adapter,
          appBridge,
          manifest,
          tombstones,
        );
        tombstones = res.tombstones;
        restoredCount++;
        const restoreReport: ArchiveOperationReportItem = {
          ...res.reportItem,
          statusLabel: "إضافة",
          message:
            restoreKind === "import_to_app"
              ? "تم إلغاء الحذف واستعادة الملف من الجهاز إلى التطبيق."
              : "تم إلغاء الحذف وإعادة كتابة الوثيقة إلى مجلد الجهاز.",
        };
        reports.push(restoreReport);
        logs.push({
          id: createOpId("log"),
          timestamp: new Date().toISOString(),
          action: "استعادة",
          fileName: pending.fileName,
          clientName: pending.clientName,
          caseSubject: pending.caseSubject,
          relativePath: pending.relativePath,
          source: "النظام",
          result: "تم_الحل",
          docId: res.resolvedDocId || pending.docId,
          caseId: pending.caseId,
          clientId: pending.clientId,
          sha256: res.resolvedHash || pending.expectedHash,
        });
      }
    } catch (err: any) {
      failedCount++;
      const msg = err?.message || String(err);
      reports.push({
        id: pending.id,
        statusLabel: "فشل",
        direction: pending.direction,
        fileName: pending.fileName,
        clientName: pending.clientName,
        caseSubject: pending.caseSubject,
        relativePath: pending.relativePath,
        message: msg,
      });
      logs.push({
        id: createOpId("log"),
        timestamp: new Date().toISOString(),
        action: "فشل",
        fileName: pending.fileName,
        clientName: pending.clientName,
        caseSubject: pending.caseSubject,
        relativePath: pending.relativePath,
        source: "النظام",
        result: "فشل",
        errorReason: msg,
        docId: pending.docId,
        caseId: pending.caseId,
        clientId: pending.clientId,
      });
    }

    await stateStore.saveManifest(manifest);
    await stateStore.saveTombstones(tombstones);
  }

  await safeAppendLogs(stateStore, logs);
  return { deletedCount, restoredCount, failedCount, reports };
}

export async function restoreArchiveLogEntry(params: {
  logEntry: ArchiveSyncLogEntry;
  adapter: ArchiveFileSystemAdapter;
  appBridge: AppDocumentBridge;
  stateStore: ArchiveStateStore;
}): Promise<{ restoredBytes: boolean; message: string; docId?: string }> {
  const { logEntry, adapter, appBridge, stateStore } = params;
  const manifest = { ...(await stateStore.getManifest()) };
  let tombstones = [...(await stateStore.getTombstones())];
  const nowIso = new Date().toISOString();

  const perm = await adapter.checkPermission(
    adapter.isReadOnly ? "read" : "readwrite",
  );
  if (perm !== "granted") {
    throw new Error("فقد التطبيق صلاحية الوصول إلى مجلد الأرشيف.");
  }

  // Always clear tombstone for this path/doc so it can live freely again
  tombstones = removeTombstoneFor(tombstones, {
    docId: logEntry.docId,
    relativePath: logEntry.relativePath,
  });

  const diskFile = await adapter.readFile(logEntry.relativePath);
  const appDoc = logEntry.docId
    ? appBridge.getDocuments().find((d) => d.id === logEntry.docId)
    : undefined;
  const appBlob = appDoc ? await appBridge.getDocumentFile(appDoc.id) : null;

  let message = "";
  let restoredBytes = false;
  let finalDocId = appDoc?.id;

  if (appDoc && appBlob && !diskFile) {
    if (adapter.isReadOnly) {
      throw new Error("وضع القراءة فقط لا يدعم كتابة الملف المستعاد إلى الجهاز.");
    }
    const writeRes = await adapter.writeFile(
      logEntry.relativePath,
      toFileObject(appBlob, appDoc.name, appDoc.type),
    );
    manifest[appDoc.id] = {
      docId: appDoc.id,
      clientId: logEntry.clientId || "",
      clientName: logEntry.clientName,
      caseId: appDoc.case_id,
      caseSubject: logEntry.caseSubject,
      fileName: appDoc.name,
      relativePath: logEntry.relativePath,
      size: writeRes.size,
      sha256: writeRes.sha256,
      lastModified: writeRes.lastModified,
      appUpdatedAt: appDoc.updated_at || appDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };
    restoredBytes = true;
    message = "تمت استعادة الملف إلى مجلد الأرشيف على الجهاز من نسخة التطبيق.";
  } else if (diskFile && (!appDoc || !appBlob)) {
    if (!logEntry.caseId) {
      throw new Error("معرف القضية غير مسجل لهذا العنصر لإضافته للتطبيق.");
    }
    const targetDoc = appDoc
      ? await appBridge.updateDocumentFromDisk(appDoc.id, diskFile)
      : await appBridge.addDocumentFromDisk(logEntry.caseId, diskFile);
    if (!targetDoc) {
      throw new Error("تعذر استعادة الوثيقة داخل التطبيق.");
    }
    finalDocId = targetDoc.id;
    const hash = await computeSha256(diskFile);
    manifest[targetDoc.id] = {
      docId: targetDoc.id,
      clientId: logEntry.clientId || "",
      clientName: logEntry.clientName,
      caseId: targetDoc.case_id,
      caseSubject: logEntry.caseSubject,
      fileName: diskFile.name,
      relativePath: logEntry.relativePath,
      size: diskFile.size,
      sha256: hash,
      lastModified: diskFile.lastModified,
      appUpdatedAt: targetDoc.updated_at || targetDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };
    restoredBytes = true;
    message = "تمت استعادة الوثيقة داخل التطبيق من الملف الموجود على الجهاز.";
  } else if (appDoc && appBlob && diskFile) {
    const hash = await computeSha256(diskFile);
    manifest[appDoc.id] = {
      docId: appDoc.id,
      clientId: logEntry.clientId || "",
      clientName: logEntry.clientName,
      caseId: appDoc.case_id,
      caseSubject: logEntry.caseSubject,
      fileName: appDoc.name,
      relativePath: logEntry.relativePath,
      size: diskFile.size,
      sha256: hash,
      lastModified: diskFile.lastModified,
      appUpdatedAt: appDoc.updated_at || appDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };
    restoredBytes = true;
    message = "الوثيقة موجودة في الطرفين؛ تمت إزالة سجل الحذف وإعادة ربطها.";
  } else {
    restoredBytes = false;
    message =
      "تمت إزالة قيد الحذف (Tombstone)، ولكن الملف محذوف بالفعل من التطبيق والجهاز ولا توجد نسخ احتياطية مخفية لاسترجاع محتواه.";
  }

  await stateStore.saveManifest(manifest);
  await stateStore.saveTombstones(tombstones);
  if (stateStore.markLogRestored) {
    await stateStore.markLogRestored(logEntry.id, nowIso);
  }
  await safeAppendLogs(stateStore, [
    {
      id: createOpId("log"),
      timestamp: nowIso,
      action: "استعادة",
      fileName: logEntry.fileName,
      clientName: logEntry.clientName,
      caseSubject: logEntry.caseSubject,
      relativePath: logEntry.relativePath,
      source: "النظام",
      result: "تم_الحل",
      docId: finalDocId || logEntry.docId,
      caseId: logEntry.caseId,
      clientId: logEntry.clientId,
    },
  ]);

  return { restoredBytes, message, docId: finalDocId };
}

export async function resolveArchiveConflict(params: {
  conflict: ArchiveConflictItem;
  choice: ArchiveConflictChoice;
  adapter: ArchiveFileSystemAdapter;
  appBridge: AppDocumentBridge;
  stateStore: ArchiveStateStore;
}): Promise<ArchiveOperationReportItem> {
  const { conflict, choice, adapter, appBridge, stateStore } = params;
  const manifest = { ...(await stateStore.getManifest()) };
  let tombstones = [...(await stateStore.getTombstones())];
  const nowIso = new Date().toISOString();

  const perm = await adapter.checkPermission(
    adapter.isReadOnly ? "read" : "readwrite",
  );
  if (perm !== "granted") {
    throw new Error("لا يمكن حل التعارض دون صلاحية الوصول إلى مجلد الأرشيف.");
  }

  if (choice === "keep_both") {
    if (adapter.isReadOnly) {
      throw new Error(
        "وضع القراءة فقط لا يدعم كتابة النسختين معاً إلى مجلد الجهاز.",
      );
    }

    if (conflict.conflictType === "disk_modified_app_deleted") {
      // App copy was deleted while disk was modified -> keep disk file cleanly in app as restored
      const diskFile = await adapter.readFile(conflict.relativePath);
      if (!diskFile) {
        throw new Error("نسخة الجهاز غير متوفرة حالياً.");
      }
      const diskHash = await computeSha256(diskFile);
      const created = await appBridge.addDocumentFromDisk(
        conflict.caseId,
        diskFile,
      );
      manifest[created.id] = {
        docId: created.id,
        clientId: conflict.clientId,
        clientName: conflict.clientName,
        caseId: conflict.caseId,
        caseSubject: conflict.caseSubject,
        fileName: diskFile.name,
        relativePath: conflict.relativePath,
        size: diskFile.size,
        sha256: diskHash,
        lastModified: diskFile.lastModified,
        appUpdatedAt: created.updated_at || created.added_at || nowIso,
        syncState: "synced",
        lastSyncedAt: nowIso,
      };
      tombstones = removeTombstoneFor(tombstones, {
        docId: conflict.docId,
        relativePath: conflict.relativePath,
      });
      await stateStore.saveManifest(manifest);
      await stateStore.saveTombstones(tombstones);
      const rep: ArchiveOperationReportItem = {
        id: createOpId("resolved"),
        statusLabel: "إضافة",
        direction: "disk_to_app",
        fileName: diskFile.name,
        clientName: conflict.clientName,
        caseSubject: conflict.caseSubject,
        relativePath: conflict.relativePath,
        message: "تم الاحتفاظ بنسخة الجهاز المعدّلة واستعادتها داخل التطبيق.",
      };
      await safeAppendLogs(stateStore, [
        {
          id: createOpId("log"),
          timestamp: nowIso,
          action: "استعادة",
          fileName: diskFile.name,
          clientName: conflict.clientName,
          caseSubject: conflict.caseSubject,
          relativePath: conflict.relativePath,
          source: "النظام",
          result: "تم_الحل",
          docId: created.id,
          caseId: conflict.caseId,
          clientId: conflict.clientId,
          sha256: diskHash,
        },
      ]);
      return rep;
    }

    if (conflict.conflictType === "app_modified_disk_deleted") {
      // Disk was deleted while app was modified -> keep app version by writing it back to disk
      if (!conflict.docId) {
        throw new Error("معرف الوثيقة مفقود للاحتفاظ بنسخة التطبيق.");
      }
      const appDoc = appBridge
        .getDocuments()
        .find((d) => d.id === conflict.docId);
      const appBlob = await appBridge.getDocumentFile(conflict.docId);
      if (!appDoc || !appBlob) {
        throw new Error("نسخة التطبيق غير متوفرة حالياً.");
      }
      const writeRes = await adapter.writeFile(
        conflict.relativePath,
        toFileObject(appBlob, conflict.fileName, appDoc.type),
      );
      manifest[appDoc.id] = {
        docId: appDoc.id,
        clientId: conflict.clientId,
        clientName: conflict.clientName,
        caseId: conflict.caseId,
        caseSubject: conflict.caseSubject,
        fileName: conflict.fileName,
        relativePath: conflict.relativePath,
        size: writeRes.size,
        sha256: writeRes.sha256,
        lastModified: writeRes.lastModified,
        appUpdatedAt: appDoc.updated_at || appDoc.added_at || nowIso,
        syncState: "synced",
        lastSyncedAt: nowIso,
      };
      tombstones = removeTombstoneFor(tombstones, {
        docId: appDoc.id,
        relativePath: conflict.relativePath,
      });
      await stateStore.saveManifest(manifest);
      await stateStore.saveTombstones(tombstones);
      const rep: ArchiveOperationReportItem = {
        id: createOpId("resolved"),
        statusLabel: "إضافة",
        direction: "app_to_disk",
        fileName: conflict.fileName,
        clientName: conflict.clientName,
        caseSubject: conflict.caseSubject,
        relativePath: conflict.relativePath,
        message: "تم الاحتفاظ بنسخة التطبيق المعدّلة وإعادتها إلى الجهاز.",
      };
      await safeAppendLogs(stateStore, [
        {
          id: createOpId("log"),
          timestamp: nowIso,
          action: "استعادة",
          fileName: conflict.fileName,
          clientName: conflict.clientName,
          caseSubject: conflict.caseSubject,
          relativePath: conflict.relativePath,
          source: "النظام",
          result: "تم_الحل",
          docId: appDoc.id,
          caseId: conflict.caseId,
          clientId: conflict.clientId,
          sha256: writeRes.sha256,
        },
      ]);
      return rep;
    }

    // both_modified or untracked_collision: preserve BOTH!
    const diskFile = await adapter.readFile(conflict.relativePath);
    if (!diskFile) {
      throw new Error("نسخة الجهاز غير متوفرة حالياً.");
    }
    if (!conflict.docId) {
      throw new Error("معرف الوثيقة مفقود لحل التعارض بالاحتفاظ بالنسختين.");
    }
    const appDoc = appBridge
      .getDocuments()
      .find((d) => d.id === conflict.docId);
    const appBlob = await appBridge.getDocumentFile(conflict.docId);
    if (!appDoc || !appBlob) {
      throw new Error("نسخة التطبيق غير متوفرة حالياً.");
    }

    // 1. Write renamed copy of Disk version cleanly in same case folder + import into App
    const existingNames = new Set(
      appBridge
        .getDocuments()
        .filter((d) => d.case_id === conflict.caseId)
        .map((d) => normalizeArchiveMatchKey(d.name)),
    );
    const pathParts = conflict.relativePath.split("/").filter(Boolean);
    const targetClientFolder = pathParts[0] || conflict.clientName;
    const targetCaseFolder = pathParts[1] || conflict.caseSubject;
    const { fileName: copyFileName, relativePath: copyPath } =
      await buildUniqueCopyNameOnDisk(
        adapter,
        targetClientFolder,
        targetCaseFolder,
        conflict.fileName,
        existingNames,
      );
    const renamedDiskFile = new File([diskFile], copyFileName, {
      type: diskFile.type || inferMimeTypeFromName(copyFileName),
      lastModified: diskFile.lastModified,
    });
    const writeCopyRes = await adapter.writeFile(copyPath, renamedDiskFile);
    const importedCopyDoc = await appBridge.addDocumentFromDisk(
      conflict.caseId,
      renamedDiskFile,
    );
    manifest[importedCopyDoc.id] = {
      docId: importedCopyDoc.id,
      clientId: conflict.clientId,
      clientName: conflict.clientName,
      caseId: conflict.caseId,
      caseSubject: conflict.caseSubject,
      fileName: copyFileName,
      relativePath: copyPath,
      size: writeCopyRes.size,
      sha256: writeCopyRes.sha256,
      lastModified: writeCopyRes.lastModified,
      appUpdatedAt: importedCopyDoc.updated_at || importedCopyDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };

    // 2. Write App version onto the original path on Disk
    const writeAppRes = await adapter.writeFile(
      conflict.relativePath,
      toFileObject(appBlob, conflict.fileName, appDoc.type),
    );
    manifest[appDoc.id] = {
      docId: appDoc.id,
      clientId: conflict.clientId,
      clientName: conflict.clientName,
      caseId: conflict.caseId,
      caseSubject: conflict.caseSubject,
      fileName: conflict.fileName,
      relativePath: conflict.relativePath,
      size: writeAppRes.size,
      sha256: writeAppRes.sha256,
      lastModified: writeAppRes.lastModified,
      appUpdatedAt: appDoc.updated_at || appDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };

    tombstones = removeTombstoneFor(tombstones, {
      docId: appDoc.id,
      relativePath: conflict.relativePath,
    });
    await stateStore.saveManifest(manifest);
    await stateStore.saveTombstones(tombstones);

    await safeAppendLogs(stateStore, [
      {
        id: createOpId("log"),
        timestamp: nowIso,
        action: "تعارض",
        fileName: `${conflict.fileName} + ${copyFileName}`,
        clientName: conflict.clientName,
        caseSubject: conflict.caseSubject,
        relativePath: copyPath,
        source: "النظام",
        result: "تم_الحل",
        docId: importedCopyDoc.id,
        caseId: conflict.caseId,
        clientId: conflict.clientId,
        sha256: writeCopyRes.sha256,
      },
    ]);

    return {
      id: createOpId("resolved"),
      statusLabel: "إضافة",
      direction: "none",
      fileName: copyFileName,
      clientName: conflict.clientName,
      caseSubject: conflict.caseSubject,
      relativePath: copyPath,
      message: `تم الاحتفاظ بالنسختين: نسخة التطبيق باسم «${conflict.fileName}» ونسخة الجهاز باسم «${copyFileName}».`,
    };
  }

  if (choice === "keep_app") {
    if (conflict.conflictType === "disk_modified_app_deleted") {
      if (adapter.isReadOnly) {
        throw new Error("وضع القراءة فقط لا يدعم حذف الملف من الجهاز.");
      }
      const deleted = await adapter.deleteFile(conflict.relativePath);
      if (!deleted) {
        throw new Error("تعذر حذف الملف من الجهاز.");
      }
      if (conflict.docId) delete manifest[conflict.docId];
      tombstones = upsertTombstone(tombstones, {
        docId: conflict.docId,
        relativePath: conflict.relativePath,
        clientId: conflict.clientId,
        caseId: conflict.caseId,
        fileName: conflict.fileName,
        sha256: conflict.diskVersion?.sha256 || "",
        deletedBy: "app",
        deletedAt: nowIso,
      });
      await stateStore.saveManifest(manifest);
      await stateStore.saveTombstones(tombstones);
      await safeAppendLogs(stateStore, [
        {
          id: createOpId("log"),
          timestamp: nowIso,
          action: "حذف",
          fileName: conflict.fileName,
          clientName: conflict.clientName,
          caseSubject: conflict.caseSubject,
          relativePath: conflict.relativePath,
          source: "التطبيق",
          result: "تم_الحل",
          docId: conflict.docId,
          caseId: conflict.caseId,
          clientId: conflict.clientId,
          deletedBy: "app",
        },
      ]);
      return {
        id: createOpId("resolved"),
        statusLabel: "حذف",
        direction: "app_to_disk",
        fileName: conflict.fileName,
        clientName: conflict.clientName,
        caseSubject: conflict.caseSubject,
        relativePath: conflict.relativePath,
        message: "تم اعتماد قرار التطبيق وحذف الملف من الجهاز.",
      };
    }

    if (adapter.isReadOnly) {
      throw new Error("وضع القراءة فقط لا يدعم كتابة نسخة التطبيق إلى الجهاز.");
    }
    if (!conflict.docId) {
      throw new Error("معرف الوثيقة مفقود لحل التعارض بنسخة التطبيق.");
    }
    const appDoc = appBridge.getDocuments().find((d) => d.id === conflict.docId);
    const appBlob = await appBridge.getDocumentFile(conflict.docId);
    if (!appDoc || !appBlob) {
      throw new Error("نسخة التطبيق غير متوفرة حالياً.");
    }
    const writeRes = await adapter.writeFile(
      conflict.relativePath,
      toFileObject(appBlob, conflict.fileName, appDoc.type),
    );
    manifest[appDoc.id] = {
      docId: appDoc.id,
      clientId: conflict.clientId,
      clientName: conflict.clientName,
      caseId: conflict.caseId,
      caseSubject: conflict.caseSubject,
      fileName: conflict.fileName,
      relativePath: conflict.relativePath,
      size: writeRes.size,
      sha256: writeRes.sha256,
      lastModified: writeRes.lastModified,
      appUpdatedAt: appDoc.updated_at || appDoc.added_at || nowIso,
      syncState: "synced",
      lastSyncedAt: nowIso,
    };
    await stateStore.saveManifest(manifest);
    await stateStore.saveTombstones(tombstones);
    await safeAppendLogs(stateStore, [
      {
        id: createOpId("log"),
        timestamp: nowIso,
        action: "تعديل",
        fileName: conflict.fileName,
        clientName: conflict.clientName,
        caseSubject: conflict.caseSubject,
        relativePath: conflict.relativePath,
        source: "التطبيق",
        result: "تم_الحل",
        docId: appDoc.id,
        caseId: conflict.caseId,
        clientId: conflict.clientId,
        sha256: writeRes.sha256,
      },
    ]);
    return {
      id: createOpId("resolved"),
      statusLabel: "تعديل",
      direction: "app_to_disk",
      fileName: conflict.fileName,
      clientName: conflict.clientName,
      caseSubject: conflict.caseSubject,
      relativePath: conflict.relativePath,
      message: "تم اعتماد نسخة التطبيق وتحديث الملف على الجهاز.",
    };
  }

  // choice === "keep_disk"
  if (conflict.conflictType === "app_modified_disk_deleted") {
    if (conflict.docId) {
      const appDoc = appBridge
        .getDocuments()
        .find((d) => d.id === conflict.docId);
      if (appDoc) {
        await appBridge.deleteDocumentFromApp(appDoc);
      }
      delete manifest[conflict.docId];
    }
    tombstones = upsertTombstone(tombstones, {
      docId: conflict.docId,
      relativePath: conflict.relativePath,
      clientId: conflict.clientId,
      caseId: conflict.caseId,
      fileName: conflict.fileName,
      sha256: conflict.appVersion?.sha256 || "",
      deletedBy: "disk",
      deletedAt: nowIso,
    });
    await stateStore.saveManifest(manifest);
    await stateStore.saveTombstones(tombstones);
    await safeAppendLogs(stateStore, [
      {
        id: createOpId("log"),
        timestamp: nowIso,
        action: "حذف",
        fileName: conflict.fileName,
        clientName: conflict.clientName,
        caseSubject: conflict.caseSubject,
        relativePath: conflict.relativePath,
        source: "الكمبيوتر",
        result: "تم_الحل",
        docId: conflict.docId,
        caseId: conflict.caseId,
        clientId: conflict.clientId,
        deletedBy: "disk",
      },
    ]);
    return {
      id: createOpId("resolved"),
      statusLabel: "حذف",
      direction: "disk_to_app",
      fileName: conflict.fileName,
      clientName: conflict.clientName,
      caseSubject: conflict.caseSubject,
      relativePath: conflict.relativePath,
      message: "تم اعتماد حالة الجهاز وإزالة الوثيقة من التطبيق.",
    };
  }

  const diskFile = await adapter.readFile(conflict.relativePath);
  if (!diskFile) {
    throw new Error("نسخة الجهاز غير متوفرة حالياً.");
  }
  const diskHash = await computeSha256(diskFile);

  let finalDoc: CaseDocument | null = null;
  if (
    conflict.docId &&
    appBridge.getDocuments().some((d) => d.id === conflict.docId)
  ) {
    finalDoc = await appBridge.updateDocumentFromDisk(conflict.docId, diskFile);
  } else {
    finalDoc = await appBridge.addDocumentFromDisk(conflict.caseId, diskFile);
  }

  if (!finalDoc) {
    throw new Error("تعذر تحديث الوثيقة في التطبيق بنسخة الجهاز.");
  }

  manifest[finalDoc.id] = {
    docId: finalDoc.id,
    clientId: conflict.clientId,
    clientName: conflict.clientName,
    caseId: conflict.caseId,
    caseSubject: conflict.caseSubject,
    fileName: diskFile.name,
    relativePath: conflict.relativePath,
    size: diskFile.size,
    sha256: diskHash,
    lastModified: diskFile.lastModified,
    appUpdatedAt: finalDoc.updated_at || finalDoc.added_at || nowIso,
    syncState: "synced",
    lastSyncedAt: nowIso,
  };
  tombstones = removeTombstoneFor(tombstones, {
    docId: finalDoc.id,
    relativePath: conflict.relativePath,
  });
  await stateStore.saveManifest(manifest);
  await stateStore.saveTombstones(tombstones);
  await safeAppendLogs(stateStore, [
    {
      id: createOpId("log"),
      timestamp: nowIso,
      action: "تعديل",
      fileName: diskFile.name,
      clientName: conflict.clientName,
      caseSubject: conflict.caseSubject,
      relativePath: conflict.relativePath,
      source: "الكمبيوتر",
      result: "تم_الحل",
      docId: finalDoc.id,
      caseId: conflict.caseId,
      clientId: conflict.clientId,
      sha256: diskHash,
    },
  ]);

  return {
    id: createOpId("resolved"),
    statusLabel: "تعديل",
    direction: "disk_to_app",
    fileName: diskFile.name,
    clientName: conflict.clientName,
    caseSubject: conflict.caseSubject,
    relativePath: conflict.relativePath,
    message: "تم اعتماد نسخة الجهاز وتحديث الوثيقة داخل التطبيق.",
  };
}
