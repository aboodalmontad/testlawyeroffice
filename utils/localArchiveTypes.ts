import type { CaseDocument, Client } from "../types";

export type ArchiveSyncStatusLabel =
  | "إضافة"
  | "تعديل"
  | "نقل"
  | "حذف"
  | "متزامن"
  | "تعارض"
  | "فشل";

export type ArchiveDirection =
  | "app_to_disk"
  | "disk_to_app"
  | "none"
  | "conflict";

export type ArchiveSyncPhase =
  | "disconnected"
  | "connected"
  | "scanning"
  | "transferring"
  | "updating"
  | "needs_deletion_confirmation"
  | "has_conflicts"
  | "completed"
  | "failed";

export interface ArchiveManifestEntry {
  docId: string;
  clientId: string;
  clientName: string;
  caseId: string;
  caseSubject: string;
  fileName: string;
  relativePath: string;
  size: number;
  sha256: string;
  lastModified: number;
  appUpdatedAt: string;
  syncState: "synced" | "conflict" | "pending" | "error";
  lastSyncedAt: string;
}

export interface ArchiveTombstoneEntry {
  docId?: string;
  relativePath: string;
  clientId: string;
  caseId: string;
  fileName: string;
  sha256: string;
  deletedBy: "app" | "disk";
  deletedAt: string;
}

export interface ArchiveScannedDiskFile {
  clientFolder: string;
  caseFolder: string;
  fileName: string;
  relativePath: string;
  size: number;
  lastModified: number;
  type: string;
  sha256: string;
  reusedIndexedHash?: boolean;
}

export interface ArchiveDiskScanResult {
  scanComplete: boolean;
  permissionValid: boolean;
  isReadOnly: boolean;
  rootName: string;
  files: ArchiveScannedDiskFile[];
  scanErrors: string[];
}

export interface ArchiveWriteResult {
  size: number;
  lastModified: number;
  sha256: string;
}

export interface ArchiveFileSystemAdapter {
  readonly isReadOnly: boolean;
  readonly rootName: string;
  checkPermission(
    mode: "read" | "readwrite",
  ): Promise<"granted" | "prompt" | "denied" | "unsupported">;
  requestPermission(
    mode: "read" | "readwrite",
  ): Promise<"granted" | "denied" | "unsupported">;
  scanArchive(
    knownEntries?: Record<string, ArchiveManifestEntry>,
    options?: { forceFullVerify?: boolean },
  ): Promise<ArchiveDiskScanResult>;
  readFile(relativePath: string): Promise<File | null>;
  writeFile(
    relativePath: string,
    file: File | Blob,
  ): Promise<ArchiveWriteResult>;
  deleteFile(relativePath: string): Promise<boolean>;
  fileExists(relativePath: string): Promise<boolean>;
  ensureDirectory?(clientFolder: string, caseFolder?: string): Promise<void>;
}

export interface AppDocumentBridge {
  getClients(): Client[];
  getDocuments(): CaseDocument[];
  getDeletedDocIds(): string[];
  getDocumentFile(docId: string): Promise<File | Blob | undefined | null>;
  addDocumentFromDisk(caseId: string, file: File): Promise<CaseDocument>;
  updateDocumentFromDisk(
    docId: string,
    file: File,
  ): Promise<CaseDocument | null>;
  moveOrRenameDocumentInApp?(
    docId: string,
    targetCaseId: string,
    file?: File,
  ): Promise<CaseDocument | null>;
  deleteDocumentFromApp(doc: CaseDocument): Promise<void>;
}

export type ArchiveConflictType =
  | "both_modified"
  | "app_modified_disk_deleted"
  | "disk_modified_app_deleted"
  | "untracked_collision";

export type ArchiveConflictChoice = "keep_app" | "keep_disk" | "keep_both";

export interface ArchiveConflictItem {
  id: string;
  docId?: string;
  clientId: string;
  clientName: string;
  caseId: string;
  caseSubject: string;
  fileName: string;
  relativePath: string;
  conflictType: ArchiveConflictType;
  appVersion?: {
    name: string;
    type: string;
    size: number;
    sha256: string;
    updatedAt: string;
  };
  diskVersion?: {
    name: string;
    type: string;
    size: number;
    sha256: string;
    lastModified: number;
  };
  resolvedWith?: ArchiveConflictChoice;
}

export interface ArchiveDuplicateWarning {
  id: string;
  clientId: string;
  clientName: string;
  caseId: string;
  caseSubject: string;
  sha256: string;
  items: Array<{
    source: "app" | "disk";
    docId?: string;
    fileName: string;
    relativePath: string;
    size: number;
  }>;
}

export type ArchiveOperationKind =
  | "write_to_disk"
  | "import_to_app"
  | "update_disk"
  | "update_app"
  | "move_in_app"
  | "delete_from_disk"
  | "delete_from_app"
  | "link_existing";

export interface ArchivePlannedOperation {
  opId: string;
  kind: ArchiveOperationKind;
  direction: "app_to_disk" | "disk_to_app" | "none";
  docId?: string;
  clientId: string;
  clientName: string;
  caseId: string;
  caseSubject: string;
  fileName: string;
  relativePath: string;
  previousRelativePath?: string;
  expectedHash?: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  error?: string;
}

export interface ArchivePendingDeletion {
  id: string;
  kind: "delete_from_disk" | "delete_from_app";
  direction: "app_to_disk" | "disk_to_app";
  deletedSourceLabel: string;
  targetDescription: string;
  docId?: string;
  clientId: string;
  clientName: string;
  caseId: string;
  caseSubject: string;
  fileName: string;
  relativePath: string;
  expectedHash?: string;
}

export interface ArchiveSyncJournal {
  journalId: string;
  startedAt: string;
  status: "running" | "interrupted" | "completed";
  operations: ArchivePlannedOperation[];
}

export interface ArchiveOperationReportItem {
  id: string;
  statusLabel: ArchiveSyncStatusLabel;
  direction: ArchiveDirection;
  fileName: string;
  clientName: string;
  caseSubject: string;
  relativePath: string;
  message: string;
}

export interface ArchiveSyncLogEntry {
  id: string;
  timestamp: string;
  action:
    | "إضافة"
    | "تعديل"
    | "نقل"
    | "حذف"
    | "تعارض"
    | "استعادة"
    | "فشل";
  fileName: string;
  clientName: string;
  caseSubject: string;
  relativePath: string;
  source: "التطبيق" | "الكمبيوتر" | "النظام";
  result: "نجاح" | "بانتظار_التأكيد" | "تم_الحل" | "فشل";
  errorReason?: string;
  docId?: string;
  caseId?: string;
  clientId?: string;
  sha256?: string;
  deletedBy?: "app" | "disk";
  restoredAt?: string;
}

export interface ArchiveSyncSummary {
  newCount: number;
  modifiedCount: number;
  movedCount: number;
  deletedCount: number;
  identicalCount: number;
  conflictCount: number;
  failedCount: number;
  skippedNotLoadedCount: number;
  readOnlyExportCandidates?: Array<{
    docId: string;
    fileName: string;
    clientName: string;
    caseSubject: string;
    relativePath: string;
  }>;
  operations: ArchiveOperationReportItem[];
  conflicts: ArchiveConflictItem[];
  pendingDeletions: ArchivePendingDeletion[];
  needsDeletionConfirmation: boolean;
  duplicates: ArchiveDuplicateWarning[];
  unmatchedDiskFiles: string[];
  abortedReason?: string;
  interrupted?: boolean;
  hasPendingResume?: boolean;
  completedAt?: string;
}

export interface ArchiveStateStore {
  getManifest(): Promise<Record<string, ArchiveManifestEntry>>;
  saveManifest(manifest: Record<string, ArchiveManifestEntry>): Promise<void>;
  getTombstones(): Promise<ArchiveTombstoneEntry[]>;
  saveTombstones(tombstones: ArchiveTombstoneEntry[]): Promise<void>;
  getJournal(): Promise<ArchiveSyncJournal | null>;
  saveJournal(journal: ArchiveSyncJournal | null): Promise<void>;
  getLogs?(): Promise<ArchiveSyncLogEntry[]>;
  appendLogs?(entries: ArchiveSyncLogEntry[]): Promise<void>;
  markLogRestored?(logId: string, restoredAt: string): Promise<void>;
  clearLogs?(): Promise<void>;
}
