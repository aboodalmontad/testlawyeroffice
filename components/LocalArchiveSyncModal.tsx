import * as React from "react";
import { useData } from "../context/DataContext";
import { useFeedback } from "../context/FeedbackContext";
import { CaseDocument } from "../types";
import {
  BrowserFsaArchiveAdapter,
  IndexedDbArchiveStateStore,
  ReadOnlyFileListArchiveAdapter,
  clearArchiveDirectoryHandle,
  isCrossOriginPickerError,
  isEmbeddedIframe,
  isFileSystemAccessSupported,
  loadArchiveDirectoryHandle,
  pickArchiveDirectoryHandle,
  runWithArchiveSyncLock,
  saveArchiveDirectoryHandle,
} from "../utils/localArchiveAdapter";
import {
  confirmPendingArchiveDeletions,
  resolveArchiveConflict,
  restoreArchiveLogEntry,
  runLocalArchiveSync,
} from "../utils/localArchiveSyncEngine";
import type {
  AppDocumentBridge,
  ArchiveConflictChoice,
  ArchiveConflictItem,
  ArchiveFileSystemAdapter,
  ArchivePendingDeletion,
  ArchiveSyncLogEntry,
  ArchiveSyncPhase,
  ArchiveSyncSummary,
} from "../utils/localArchiveTypes";
import {
  ArrowPathIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  FolderOpenIcon,
  XMarkIcon,
} from "./icons";

interface LocalArchiveSyncModalProps {
  onClose: () => void;
}

const STATUS_BADGE_CLASSES: Record<string, string> = {
  إضافة: "bg-emerald-100 text-emerald-800 border-emerald-200",
  تعديل: "bg-blue-100 text-blue-800 border-blue-200",
  نقل: "bg-indigo-100 text-indigo-800 border-indigo-200",
  حذف: "bg-rose-100 text-rose-800 border-rose-200",
  متزامن: "bg-gray-100 text-gray-700 border-gray-200",
  تعارض: "bg-amber-100 text-amber-800 border-amber-200",
  استعادة: "bg-teal-100 text-teal-800 border-teal-200",
  فشل: "bg-red-100 text-red-800 border-red-200",
};

const PHASE_LABELS: Record<
  ArchiveSyncPhase,
  { text: string; badgeClass: string }
> = {
  disconnected: {
    text: "غير متصل بالمجلد",
    badgeClass: "bg-gray-100 text-gray-700 border-gray-200",
  },
  connected: {
    text: "المجلد متصل",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  scanning: {
    text: "يجري فحص الملفات",
    badgeClass: "bg-blue-100 text-blue-800 border-blue-200",
  },
  transferring: {
    text: "يجري رفع الملفات إلى التطبيق المحلي أو نسخها إلى الكمبيوتر",
    badgeClass: "bg-blue-100 text-blue-800 border-blue-200",
  },
  updating: {
    text: "يجري تحديث الملفات",
    badgeClass: "bg-indigo-100 text-indigo-800 border-indigo-200",
  },
  needs_deletion_confirmation: {
    text: "توجد ملفات محذوفة تحتاج إلى تأكيد",
    badgeClass: "bg-rose-100 text-rose-800 border-rose-200",
  },
  has_conflicts: {
    text: "توجد تعارضات",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-200",
  },
  completed: {
    text: "اكتملت المزامنة",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  failed: {
    text: "فشلت المزامنة مع بيان السبب",
    badgeClass: "bg-red-100 text-red-800 border-red-200",
  },
};

const CONFLICT_TYPE_LABELS: Record<ArchiveConflictItem["conflictType"], string> =
  {
    both_modified: "تم تعديل الملف داخل التطبيق وعلى الجهاز بشكل مستقل",
    app_modified_disk_deleted:
      "عُدّلت الوثيقة في التطبيق بينما حُذف الملف من الجهاز",
    disk_modified_app_deleted:
      "حُذفت الوثيقة في التطبيق بينما عُدّل الملف على الجهاز",
    untracked_collision: "ملف بنفس الاسم ومحتوى مختلف موجود مسبقاً على الجهاز",
  };

const LocalArchiveSyncModal: React.FC<LocalArchiveSyncModalProps> = ({
  onClose,
}) => {
  const {
    clients,
    documents,
    deleted_ids,
    effective_user_id,
    is_data_loading,
    get_document_file,
    add_documents,
    update_document_file,
    move_document,
    delete_document,
    permissions,
    is_auto_archive_sync_enabled,
    set_auto_archive_sync_enabled,
    last_auto_archive_sync_summary,
    notify_archive_sync_completed,
  } = useData();
  const { showFeedback } = useFeedback();

  const officeKey = effective_user_id || "local";
  const fsaSupported = React.useMemo(() => isFileSystemAccessSupported(), []);
  const embeddedFrame = React.useMemo(() => isEmbeddedIframe(), []);

  const [dirHandle, setDirHandle] =
    React.useState<FileSystemDirectoryHandle | null>(null);
  const [permissionState, setPermissionState] = React.useState<
    "granted" | "prompt" | "denied" | "unsupported" | "none"
  >("none");
  const [iframePickerBlocked, setIframePickerBlocked] =
    React.useState(embeddedFrame);
  const [readOnlyFiles, setReadOnlyFiles] = React.useState<FileList | null>(
    null,
  );
  const [hasPendingResume, setHasPendingResume] = React.useState(false);
  const [isSyncing, setIsSyncing] = React.useState(false);
  const [syncPhase, setSyncPhase] =
    React.useState<ArchiveSyncPhase>("disconnected");
  const [progressText, setProgressText] = React.useState<string | null>(null);
  const [summary, setSummary] = React.useState<ArchiveSyncSummary | null>(() =>
    last_auto_archive_sync_summary &&
    (last_auto_archive_sync_summary.conflictCount > 0 ||
      (last_auto_archive_sync_summary.pendingDeletions?.length || 0) > 0)
      ? last_auto_archive_sync_summary
      : null,
  );
  const [opFilter, setOpFilter] = React.useState<
    "الكل" | "فشل" | "تعارض" | "إضافة" | "تعديل" | "نقل" | "حذف" | "متزامن"
  >("الكل");
  const [activeTab, setActiveTab] = React.useState<"sync" | "logs">("sync");
  const [persistentLogs, setPersistentLogs] = React.useState<
    ArchiveSyncLogEntry[]
  >([]);
  const [resolvingId, setResolvingId] = React.useState<string | null>(null);
  const [processingDeletionId, setProcessingDeletionId] = React.useState<
    string | null
  >(null);
  const [restoringLogId, setRestoringLogId] = React.useState<string | null>(
    null,
  );

  const interruptRef = React.useRef(false);
  const fallbackInputRef = React.useRef<HTMLInputElement>(null);

  const stateStore = React.useMemo(
    () => new IndexedDbArchiveStateStore(officeKey),
    [officeKey],
  );

  const refreshPersistentLogs = React.useCallback(async () => {
    const logs = await stateStore.getLogs();
    setPersistentLogs(logs);
  }, [stateStore]);

  const groupedFailureReasons = React.useMemo(() => {
    if (!summary || summary.failedCount === 0) return [];
    const counts = new Map<string, number>();
    for (const op of summary.operations) {
      if (op.statusLabel === "فشل") {
        const key = op.message || "سبب غير معروف";
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [summary]);

  const filteredOperations = React.useMemo(() => {
    if (!summary) return [];
    if (opFilter === "الكل") return summary.operations;
    return summary.operations.filter((op) => op.statusLabel === opFilter);
  }, [summary, opFilter]);

  // Load saved directory handle, pending journal status & persistent logs on open
  React.useEffect(() => {
    let mounted = true;
    const init = async () => {
      const [journal, logs] = await Promise.all([
        stateStore.getJournal(),
        stateStore.getLogs(),
      ]);
      if (mounted) {
        setPersistentLogs(logs);
      }
      if (mounted && journal && journal.status !== "completed") {
        const hasPending = journal.operations.some(
          (o) => o.status === "pending" || o.status === "in_progress",
        );
        setHasPendingResume(hasPending);
      }

      if (!fsaSupported) {
        if (mounted) {
          setPermissionState("unsupported");
          setSyncPhase("disconnected");
        }
        return;
      }

      const savedHandle = await loadArchiveDirectoryHandle(officeKey);
      if (savedHandle && mounted) {
        setDirHandle(savedHandle);
        const adapter = new BrowserFsaArchiveAdapter(savedHandle);
        const perm = await adapter.checkPermission("readwrite");
        if (mounted) {
          setPermissionState(perm);
          if (perm === "granted") {
            setSyncPhase((prev) =>
              prev === "disconnected" ? "connected" : prev,
            );
          } else {
            setSyncPhase("disconnected");
          }
        }
      } else if (mounted) {
        setSyncPhase("disconnected");
      }
    };
    init();
    return () => {
      mounted = false;
    };
  }, [officeKey, fsaSupported, stateStore]);

  // Reflect pending confirmations or conflicts if summary came from background auto sync
  React.useEffect(() => {
    if (!summary) return;
    if (summary.abortedReason || summary.failedCount > 0) {
      setSyncPhase("failed");
    } else if ((summary.pendingDeletions?.length || 0) > 0) {
      setSyncPhase("needs_deletion_confirmation");
    } else if (summary.conflictCount > 0) {
      setSyncPhase("has_conflicts");
    }
  }, [summary]);

  const buildAppBridge = React.useCallback((): AppDocumentBridge => {
    let docsShadow: CaseDocument[] = [...documents];
    const deletedShadow = [...(deleted_ids?.documents || [])];

    return {
      getClients: () => clients,
      getDocuments: () => docsShadow,
      getDeletedDocIds: () => deletedShadow,
      getDocumentFile: async (docId: string) => {
        // Local-only: sync ONLY files already downloaded/stored inside the app (never re-fetch from cloud)
        return await get_document_file(docId);
      },
      addDocumentFromDisk: async (caseId: string, file: File) => {
        const created = await add_documents(caseId, [file], {
          localOnly: true,
        });
        const first = created[0];
        if (!first) {
          throw new Error("فشل إنشاء سجل الوثيقة داخل التطبيق.");
        }
        docsShadow = [...docsShadow, first];
        return first;
      },
      updateDocumentFromDisk: async (docId: string, file: File) => {
        const updated = await update_document_file(docId, file, {
          localOnly: true,
        });
        if (updated) {
          docsShadow = docsShadow.map((d) => (d.id === docId ? updated : d));
        }
        return updated;
      },
      moveOrRenameDocumentInApp: async (
        docId: string,
        targetCaseId: string,
        file?: File,
      ) => {
        const moved = await move_document(docId, targetCaseId, file, {
          localOnly: true,
        });
        if (moved) {
          docsShadow = docsShadow.map((d) => (d.id === docId ? moved : d));
        }
        return moved;
      },
      deleteDocumentFromApp: async (doc: CaseDocument) => {
        await delete_document(doc, { localOnly: true });
        docsShadow = docsShadow.filter((d) => d.id !== doc.id);
        if (!deletedShadow.includes(doc.id)) {
          deletedShadow.push(doc.id);
        }
      },
    };
  }, [
    clients,
    documents,
    deleted_ids,
    get_document_file,
    add_documents,
    update_document_file,
    move_document,
    delete_document,
  ]);

  const getActiveAdapter =
    React.useCallback(async (): Promise<ArchiveFileSystemAdapter | null> => {
      if (fsaSupported && dirHandle) {
        const adapter = new BrowserFsaArchiveAdapter(dirHandle);
        let perm = await adapter.checkPermission("readwrite");
        if (perm !== "granted") {
          const req = await adapter.requestPermission("readwrite");
          perm = req;
          setPermissionState(req);
        } else {
          setPermissionState("granted");
        }
        if (perm !== "granted") {
          setSyncPhase("disconnected");
          return null;
        }
        return adapter;
      }

      if (!fsaSupported && readOnlyFiles && readOnlyFiles.length > 0) {
        return new ReadOnlyFileListArchiveAdapter(readOnlyFiles);
      }

      return null;
    }, [fsaSupported, dirHandle, readOnlyFiles]);

  const handleSelectFolder = async () => {
    if (!fsaSupported) {
      fallbackInputRef.current?.click();
      return;
    }

    try {
      const handle = await pickArchiveDirectoryHandle();
      await saveArchiveDirectoryHandle(officeKey, handle);
      setDirHandle(handle);
      setIframePickerBlocked(false);
      const adapter = new BrowserFsaArchiveAdapter(handle);
      const perm = await adapter.checkPermission("readwrite");
      setPermissionState(perm);
      setSyncPhase(perm === "granted" ? "connected" : "disconnected");
      notify_archive_sync_completed(null, handle.name);
      showFeedback(`تم ربط مجلد الأرشيف: ${handle.name}`, "success");
    } catch (err: any) {
      if (isCrossOriginPickerError(err)) {
        setIframePickerBlocked(true);
        showFeedback(
          "المتصفح يمنع الوصول المباشر للمجلدات داخل نافذة المعاينة. افتح التطبيق في تبويب مستقل لتفعيل المزامنة الثنائية الكاملة.",
          "warning",
        );
        return;
      }
      if (err?.name !== "AbortError") {
        showFeedback(
          `تعذر تحديد مجلد الأرشيف: ${err?.message || err}`,
          "error",
        );
      }
    }
  };

  const handleRequestPermission = async () => {
    if (!dirHandle) {
      await handleSelectFolder();
      return;
    }
    const adapter = new BrowserFsaArchiveAdapter(dirHandle);
    const req = await adapter.requestPermission("readwrite");
    setPermissionState(req);
    if (req === "granted") {
      setSyncPhase("connected");
      showFeedback("تم منح صلاحية الوصول إلى مجلد الأرشيف.", "success");
    } else {
      setSyncPhase("disconnected");
      showFeedback(
        "لم يتم منح الإذن. يرجى السماح بالوصول أو إعادة تحديد المجلد.",
        "error",
      );
    }
  };

  const handleResetFolder = async () => {
    await clearArchiveDirectoryHandle(officeKey);
    setDirHandle(null);
    setReadOnlyFiles(null);
    setPermissionState(fsaSupported ? "none" : "unsupported");
    setSyncPhase("disconnected");
    setSummary(null);
    notify_archive_sync_completed(null, null);
  };

  const handleRunSync = async (
    resumeOnly = true,
    forceFullVerify = false,
  ) => {
    const adapter = await getActiveAdapter();
    if (!adapter) {
      setSyncPhase("disconnected");
      showFeedback(
        fsaSupported
          ? "يرجى تحديد مجلد الأرشيف ومنح صلاحية القراءة والكتابة أولاً."
          : "يرجى اختيار مجلد الأرشيف أولاً.",
        "error",
      );
      return;
    }

    interruptRef.current = false;
    setIsSyncing(true);
    setActiveTab("sync");
    setOpFilter("الكل");
    setSyncPhase("scanning");
    setProgressText("يجري فحص الملفات ومقارنة الوثائق...");

    try {
      const appBridge = buildAppBridge();
      const lockOutcome = await runWithArchiveSyncLock(officeKey, async () =>
        runLocalArchiveSync({
          adapter,
          appBridge,
          stateStore,
          isAppDataLoading: is_data_loading,
          resumeIfPending: resumeOnly,
          confirmDeletions: true,
          forceFullVerify,
          shouldInterrupt: () => interruptRef.current,
          onPhaseChange: (phase) => setSyncPhase(phase),
          onStatusMessage: (msg) => setProgressText(msg),
          onProgress: (completed, total, op) => {
            setProgressText(
              `جاري التنفيذ (${completed}/${total}): ${op.fileName}`,
            );
          },
        }),
      );

      if (lockOutcome.skipped) {
        showFeedback(
          "المزامنة التلقائية قيد التنفيذ حالياً، يرجى الانتظار لحظة.",
          "warning",
        );
        return;
      }

      const result = lockOutcome.result;
      setSummary(result);
      setHasPendingResume(Boolean(result.hasPendingResume));
      notify_archive_sync_completed(result, adapter.rootName);
      await refreshPersistentLogs();

      if (result.abortedReason) {
        setSyncPhase("failed");
        showFeedback(result.abortedReason, "error");
      } else if (result.failedCount > 0) {
        setSyncPhase("failed");
        showFeedback(
          `اكتملت المزامنة مع ${result.failedCount} عمليات فاشلة.`,
          "warning",
        );
      } else if (result.needsDeletionConfirmation) {
        setSyncPhase("needs_deletion_confirmation");
        showFeedback(
          `توجد ${result.pendingDeletions.length} ملفات محذوفة تحتاج إلى تأكيدك قبل تنفيذ الحذف.`,
          "warning",
        );
      } else if (result.conflictCount > 0) {
        setSyncPhase("has_conflicts");
        showFeedback(
          `انتهى الفحص مع وجود ${result.conflictCount} تعارض يتطلب اختيارك.`,
          "warning",
        );
      } else {
        setSyncPhase("completed");
        showFeedback("اكتملت مزامنة الأرشيف المحلي بنجاح.", "success");
      }
    } catch (err: any) {
      setSyncPhase("failed");
      showFeedback(
        `فشلت المزامنة: ${err?.message || err}`,
        "error",
      );
    } finally {
      setIsSyncing(false);
      setProgressText(null);
    }
  };

  const handleResolveConflict = async (
    conflict: ArchiveConflictItem,
    choice: ArchiveConflictChoice,
  ) => {
    const adapter = await getActiveAdapter();
    if (!adapter) {
      showFeedback("فقد التطبيق صلاحية الوصول إلى مجلد الأرشيف.", "error");
      return;
    }

    setResolvingId(conflict.id);
    try {
      const appBridge = buildAppBridge();
      const lockOutcome = await runWithArchiveSyncLock(officeKey, async () =>
        resolveArchiveConflict({
          conflict,
          choice,
          adapter,
          appBridge,
          stateStore,
        }),
      );

      if (lockOutcome.skipped) {
        showFeedback(
          "المزامنة التلقائية قيد التنفيذ حالياً، حاول مرة أخرى بعد لحظة.",
          "warning",
        );
        return;
      }

      const report = lockOutcome.result;
      await refreshPersistentLogs();

      setSummary((prev) => {
        if (!prev) return prev;
        const remainingConflicts = prev.conflicts.filter(
          (c) => c.id !== conflict.id,
        );
        const updatedSummary: ArchiveSyncSummary = {
          ...prev,
          conflictCount: remainingConflicts.length,
          newCount:
            report.statusLabel === "إضافة" ? prev.newCount + 1 : prev.newCount,
          modifiedCount:
            report.statusLabel === "تعديل"
              ? prev.modifiedCount + 1
              : prev.modifiedCount,
          deletedCount:
            report.statusLabel === "حذف"
              ? prev.deletedCount + 1
              : prev.deletedCount,
          conflicts: remainingConflicts,
          operations: [report, ...prev.operations],
        };
        notify_archive_sync_completed(updatedSummary, adapter.rootName);
        if (updatedSummary.needsDeletionConfirmation) {
          setSyncPhase("needs_deletion_confirmation");
        } else if (remainingConflicts.length > 0) {
          setSyncPhase("has_conflicts");
        } else {
          setSyncPhase("completed");
        }
        return updatedSummary;
      });

      showFeedback(report.message, "success");
    } catch (err: any) {
      showFeedback(`تعذر حل التعارض: ${err?.message || err}`, "error");
    } finally {
      setResolvingId(null);
    }
  };

  const handleConfirmPendingDeletions = async (
    items: ArchivePendingDeletion[],
    decision: "confirm_delete" | "restore",
  ) => {
    if (items.length === 0) return;
    if (decision === "confirm_delete" && !permissions.can_delete_document) {
      showFeedback("ليس لديك صلاحية حذف الوثائق.", "warning");
      return;
    }
    const adapter = await getActiveAdapter();
    if (!adapter) {
      showFeedback("فقد التطبيق صلاحية الوصول إلى مجلد الأرشيف.", "error");
      return;
    }

    setProcessingDeletionId(items.length === 1 ? items[0].id : "__ALL__");
    try {
      const appBridge = buildAppBridge();
      const lockOutcome = await runWithArchiveSyncLock(officeKey, async () =>
        confirmPendingArchiveDeletions({
          decisions: items.map((pending) => ({ pending, decision })),
          adapter,
          appBridge,
          stateStore,
        }),
      );

      if (lockOutcome.skipped) {
        showFeedback(
          "المزامنة التلقائية قيد التنفيذ حالياً، حاول مرة أخرى بعد لحظة.",
          "warning",
        );
        return;
      }

      const outcome = lockOutcome.result;
      await refreshPersistentLogs();
      const handledIds = new Set(items.map((i) => i.id));

      setSummary((prev) => {
        if (!prev) return prev;
        const remainingPending = prev.pendingDeletions.filter(
          (p) => !handledIds.has(p.id),
        );
        const updatedSummary: ArchiveSyncSummary = {
          ...prev,
          deletedCount: prev.deletedCount + outcome.deletedCount,
          newCount: prev.newCount + outcome.restoredCount,
          failedCount: prev.failedCount + outcome.failedCount,
          pendingDeletions: remainingPending,
          needsDeletionConfirmation: remainingPending.length > 0,
          operations: [...outcome.reports, ...prev.operations],
        };
        notify_archive_sync_completed(updatedSummary, adapter.rootName);
        if (updatedSummary.failedCount > 0) {
          setSyncPhase("failed");
        } else if (remainingPending.length > 0) {
          setSyncPhase("needs_deletion_confirmation");
        } else if (updatedSummary.conflictCount > 0) {
          setSyncPhase("has_conflicts");
        } else {
          setSyncPhase("completed");
        }
        return updatedSummary;
      });

      if (outcome.failedCount > 0) {
        showFeedback(
          `فشلت ${outcome.failedCount} عمليات أثناء معالجة الحذف.`,
          "warning",
        );
      } else if (decision === "confirm_delete") {
        showFeedback("تم تأكيد الحذف وتنفيذه في الطرف المقابل.", "success");
      } else {
        showFeedback("تم إلغاء الحذف واستعادة الملف بنجاح.", "success");
      }
    } catch (err: any) {
      showFeedback(`تعذر تنفيذ القرار: ${err?.message || err}`, "error");
    } finally {
      setProcessingDeletionId(null);
    }
  };

  const handleRestoreFromLog = async (logEntry: ArchiveSyncLogEntry) => {
    const adapter = await getActiveAdapter();
    if (!adapter) {
      showFeedback(
        "يرجى توصيل مجلد الأرشيف أولاً للتمكن من الاستعادة.",
        "error",
      );
      return;
    }
    setRestoringLogId(logEntry.id);
    try {
      const appBridge = buildAppBridge();
      const res = await restoreArchiveLogEntry({
        logEntry,
        adapter,
        appBridge,
        stateStore,
      });
      await refreshPersistentLogs();
      showFeedback(res.message, res.restoredBytes ? "success" : "warning");
    } catch (err: any) {
      showFeedback(`تعذر الاستعادة من السجل: ${err?.message || err}`, "error");
    } finally {
      setRestoringLogId(null);
    }
  };

  const handleClearLogs = async () => {
    await stateStore.clearLogs();
    setPersistentLogs([]);
    showFeedback("تم مسح سجل عمليات الأرشيف المحلي.", "success");
  };

  const phaseMeta = PHASE_LABELS[syncPhase];

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-3 sm:p-4"
      onClick={onClose}
      dir="rtl"
    >
      <div
        className="bg-white rounded-xl shadow-2xl border border-gray-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 bg-gray-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderOpenIcon className="w-6 h-6 text-blue-600 shrink-0" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-bold text-gray-800">
                  مزامنة الأرشيف المحلي
                </h3>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${phaseMeta.badgeClass}`}
                >
                  {phaseMeta.text}
                </span>
              </div>
              <p className="text-xs text-gray-500 truncate">
                مزامنة ثنائية مباشرة بين وثائق التطبيق ومجلد الأرشيف (الموكل / القضية / الوثائق)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-200 rounded-lg transition-colors"
            aria-label="إغلاق"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs: Sync View vs Saved Persistent Log */}
        <div className="flex items-center justify-between px-5 pt-2.5 border-b border-gray-200 bg-white">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("sync")}
              className={`px-3.5 py-2 text-xs sm:text-sm font-bold border-b-2 transition-colors ${
                activeTab === "sync"
                  ? "border-blue-600 text-blue-700"
                  : "border-transparent text-gray-500 hover:text-gray-800"
              }`}
            >
              المزامنة والحالة
              {(summary?.pendingDeletions?.length || 0) +
                (summary?.conflictCount || 0) >
                0 && (
                <span className="mr-1.5 px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800">
                  {(summary?.pendingDeletions?.length || 0) +
                    (summary?.conflictCount || 0)}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab("logs");
                refreshPersistentLogs();
              }}
              className={`px-3.5 py-2 text-xs sm:text-sm font-bold border-b-2 transition-colors ${
                activeTab === "logs"
                  ? "border-blue-600 text-blue-700"
                  : "border-transparent text-gray-500 hover:text-gray-800"
              }`}
            >
              سجل العمليات المحفوظ ({persistentLogs.length})
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Hidden fallback directory input for browsers without showDirectoryPicker */}
          <input
            ref={fallbackInputRef}
            type="file"
            className="hidden"
            multiple
            {...({ webkitdirectory: "", directory: "" } as any)}
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                setReadOnlyFiles(e.target.files);
                setSyncPhase("connected");
                showFeedback(
                  `تم تحديد مجلد للقراءة (${e.target.files.length} عنصر).`,
                  "success",
                );
              }
            }}
          />

          {activeTab === "logs" ? (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-gray-800">
                    سجل عمليات مزامنة الأرشيف المحلي
                  </h4>
                  <p className="text-[11px] text-gray-500">
                    سجل محلي محفوظ على الجهاز فقط ولا يتضمن أي محتوى ملفات أو بيانات قضايا حساسة. يمكنك من هنا إزالة قيود الحذف أو استعادة الملفات المتوفرة.
                  </p>
                </div>
                {persistentLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearLogs}
                    className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors self-start sm:self-auto"
                  >
                    مسح السجل
                  </button>
                )}
              </div>

              {persistentLogs.length === 0 ? (
                <div className="text-center py-8 text-xs text-gray-500 border border-dashed border-gray-200 rounded-lg">
                  لا توجد عمليات مسجلة في السجل المحلي بعد.
                </div>
              ) : (
                <div className="border border-gray-200 rounded-lg overflow-hidden divide-y divide-gray-100 max-h-[55vh] overflow-y-auto">
                  {persistentLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-white hover:bg-gray-50"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold ${
                              STATUS_BADGE_CLASSES[log.action] ||
                              "bg-gray-100 text-gray-700"
                            }`}
                          >
                            {log.action}
                          </span>
                          <span className="font-bold text-gray-800 truncate">
                            {log.fileName}
                          </span>
                          <span className="text-[11px] text-gray-500">
                            المصدر: {log.source}
                          </span>
                          {log.restoredAt && (
                            <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold">
                              تمت الاستعادة
                            </span>
                          )}
                        </div>
                        <div className="text-gray-500 truncate">
                          {log.clientName} · {log.caseSubject}
                        </div>
                        <div className="text-[11px] text-gray-400">
                          {new Date(log.timestamp).toLocaleString("ar-SY")} · النتيجة: {log.result}
                          {log.errorReason ? ` — السبب: ${log.errorReason}` : ""}
                        </div>
                      </div>

                      {log.action === "حذف" && !log.restoredAt && (
                        <button
                          type="button"
                          disabled={restoringLogId === log.id || isSyncing}
                          onClick={() => handleRestoreFromLog(log)}
                          className="px-3 py-1.5 text-[11px] font-bold bg-teal-600 text-white rounded-lg hover:bg-teal-700 transition-colors shrink-0 disabled:opacity-50"
                        >
                          {restoringLogId === log.id
                            ? "جاري الاستعادة..."
                            : "استعادة / إلغاء قيد الحذف"}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Folder Connection & Permissions Box */}
              <div className="border border-gray-200 rounded-lg p-4 bg-gray-50/70 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-sm font-bold text-gray-800 flex items-center gap-2">
                      <span>المجلد المحدد:</span>
                      <span className="text-blue-700">
                        {dirHandle?.name ||
                          (readOnlyFiles && readOnlyFiles.length > 0
                            ? "مجلد محلي (وضع القراءة فقط)"
                            : "لم يتم تحديد مجلد بعد")}
                      </span>
                    </div>
                    <div className="text-xs text-gray-600">
                      حالة الصلاحية:{" "}
                      {permissionState === "granted" && (
                        <span className="text-emerald-700 font-semibold">
                          ممنوحة (قراءة وكتابة)
                        </span>
                      )}
                      {permissionState === "prompt" && (
                        <span className="text-amber-700 font-semibold">
                          يتطلب إعادة تأكيد الإذن
                        </span>
                      )}
                      {permissionState === "denied" && (
                        <span className="text-red-700 font-semibold">
                          مرفوضة أو مفقودة (لن يتم تنفيذ أي حذف)
                        </span>
                      )}
                      {permissionState === "unsupported" && (
                        <span className="text-amber-700 font-semibold">
                          المتصفح لا يدعم الكتابة المباشرة (فحص واستيراد فقط عبر اختيار المجلد)
                        </span>
                      )}
                      {permissionState === "none" && (
                        <span className="text-gray-500">
                          بانتظار تحديد المجلد
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSelectFolder}
                      disabled={isSyncing}
                      className="px-3.5 py-2 text-xs sm:text-sm font-semibold bg-white border border-gray-300 text-gray-800 rounded-lg hover:bg-gray-100 transition-colors disabled:opacity-50"
                    >
                      {dirHandle ? "تغيير المجلد" : "تحديد مجلد الأرشيف"}
                    </button>

                    {iframePickerBlocked && (
                      <button
                        type="button"
                        onClick={() => fallbackInputRef.current?.click()}
                        disabled={isSyncing}
                        className="px-3.5 py-2 text-xs sm:text-sm font-semibold bg-white border border-amber-300 text-amber-800 rounded-lg hover:bg-amber-50 transition-colors disabled:opacity-50"
                      >
                        استيراد من مجلد (قراءة فقط)
                      </button>
                    )}

                    {fsaSupported &&
                      dirHandle &&
                      permissionState !== "granted" && (
                        <button
                          type="button"
                          onClick={handleRequestPermission}
                          disabled={isSyncing}
                          className="px-3.5 py-2 text-xs sm:text-sm font-semibold bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors disabled:opacity-50"
                        >
                          منح الإذن
                        </button>
                      )}

                    {dirHandle && (
                      <button
                        type="button"
                        onClick={handleResetFolder}
                        disabled={isSyncing}
                        className="px-3 py-2 text-xs font-medium text-gray-500 hover:text-red-600 transition-colors"
                      >
                        إلغاء الربط
                      </button>
                    )}

                    {isSyncing ? (
                      <button
                        type="button"
                        onClick={() => {
                          interruptRef.current = true;
                        }}
                        className="px-4 py-2 text-xs sm:text-sm font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors"
                      >
                        إيقاف مؤقت
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleRunSync(true, false)}
                          disabled={
                            (!dirHandle &&
                              (!readOnlyFiles || readOnlyFiles.length === 0)) ||
                            is_data_loading
                          }
                          className="flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-bold bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                        >
                          <ArrowPathIcon className="w-4 h-4" />
                          <span>
                            {hasPendingResume
                              ? "استئناف المزامنة"
                              : "بدء مزامنة الأرشيف"}
                          </span>
                        </button>
                        {(dirHandle ||
                          (readOnlyFiles && readOnlyFiles.length > 0)) && (
                          <button
                            type="button"
                            onClick={() => handleRunSync(true, true)}
                            disabled={is_data_loading}
                            title="إعادة حساب بصمة SHA-256 لجميع الملفات للتحقق العميق"
                            className="px-3 py-2 text-xs font-semibold bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-100 transition-colors disabled:opacity-50"
                          >
                            تحقق كامل
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {iframePickerBlocked && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
                    <div className="space-y-1">
                      <p className="font-bold">
                        التطبيق يعمل الآن داخل نافذة المعاينة المدمجة
                      </p>
                      <p className="text-amber-800 leading-relaxed">
                        تمنع المتصفحات منح صلاحية القراءة والكتابة المباشرة لمجلدات الجهاز داخل إطار المعاينة (وقد تظهر نافذة المتصفح باسم موقع المعاينة). لعمل المزامنة الثنائية الكاملة، افتح التطبيق في تبويب متصفح مستقل.
                      </p>
                    </div>
                    <a
                      href={
                        typeof window !== "undefined"
                          ? window.location.href
                          : "#"
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 bg-amber-600 text-white font-bold rounded-lg hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0 text-center"
                    >
                      فتح في تبويب مستقل
                    </a>
                  </div>
                )}

                <div className="pt-2 border-t border-gray-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={is_auto_archive_sync_enabled}
                      onClick={async () => {
                        const next = !is_auto_archive_sync_enabled;
                        set_auto_archive_sync_enabled(next);
                        if (next) {
                          if (
                            !dirHandle &&
                            fsaSupported &&
                            !iframePickerBlocked
                          ) {
                            await handleSelectFolder();
                          } else if (
                            dirHandle &&
                            permissionState !== "granted"
                          ) {
                            await handleRequestPermission();
                          }
                          showFeedback(
                            "تم تفعيل مزامنة الأرشيف التلقائية.",
                            "success",
                          );
                        } else {
                          showFeedback(
                            "تم إيقاف مزامنة الأرشيف التلقائية.",
                            "success",
                          );
                        }
                      }}
                      className={`${is_auto_archive_sync_enabled ? "bg-blue-600" : "bg-gray-300"} relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none`}
                    >
                      <span
                        aria-hidden="true"
                        className={`${is_auto_archive_sync_enabled ? "translate-x-5" : "translate-x-0"} pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ease-in-out`}
                      />
                    </button>
                    <span className="text-xs sm:text-sm font-semibold text-gray-800">
                      مزامنة الأرشيف التلقائية
                    </span>
                  </div>
                  <span className="text-[11px] text-gray-500">
                    {is_auto_archive_sync_enabled
                      ? "تعمل تلقائياً أثناء فتح التطبيق أو التعديل فيه فقط (تتوقف عند إغلاق المتصفح)."
                      : "المزامنة تتم يدوياً فقط عند الضغط على «بدء مزامنة الأرشيف»."}
                  </span>
                </div>

                <p className="text-[11px] text-gray-500 leading-relaxed">
                  تتم المزامنة محلياً على جهاز الكمبيوتر أو الجوال حصراً بين الملفات المحمّلة والموجودة داخل التطبيق ومجلد الجهاز، دون إعادة تحميل أي وثائق من السحابة ودون إنشاء مجلدات نسخ احتياطي. الهيكل المعتمد: مجلد الأرشيف ← الموكل ← القضية ← الوثائق.
                </p>

                {progressText && (
                  <div className="flex items-center gap-2 text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded-md px-3 py-2">
                    <ArrowPathIcon className="w-4 h-4 animate-spin shrink-0" />
                    <span>{progressText}</span>
                  </div>
                )}

                {hasPendingResume && !isSyncing && (
                  <div className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    <ExclamationTriangleIcon className="w-4 h-4 shrink-0" />
                    <span>
                      توجد عمليات غير مكتملة من مزامنة سابقة؛ اضغط «استئناف المزامنة» لإكمالها دون تكرار.
                    </span>
                  </div>
                )}
              </div>

              {summary?.abortedReason && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm">
                  <ExclamationCircleIcon className="w-5 h-5 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">فشلت المزامنة</p>
                    <p className="text-xs mt-0.5">{summary.abortedReason}</p>
                  </div>
                </div>
              )}

              {/* 7 Summary Counters */}
              {summary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
                  <div className="border border-emerald-200 bg-emerald-50/70 rounded-lg p-3 text-center">
                    <div className="text-xl font-bold text-emerald-700 tabular-nums">
                      {summary.newCount}
                    </div>
                    <div className="text-xs text-emerald-800 font-medium">
                      جديدة
                    </div>
                  </div>
                  <div className="border border-blue-200 bg-blue-50/70 rounded-lg p-3 text-center">
                    <div className="text-xl font-bold text-blue-700 tabular-nums">
                      {summary.modifiedCount}
                    </div>
                    <div className="text-xs text-blue-800 font-medium">
                      معدلة
                    </div>
                  </div>
                  <div className="border border-indigo-200 bg-indigo-50/70 rounded-lg p-3 text-center">
                    <div className="text-xl font-bold text-indigo-700 tabular-nums">
                      {summary.movedCount}
                    </div>
                    <div className="text-xs text-indigo-800 font-medium">
                      منقولة
                    </div>
                  </div>
                  <div className="border border-rose-200 bg-rose-50/70 rounded-lg p-3 text-center">
                    <div className="text-xl font-bold text-rose-700 tabular-nums">
                      {summary.deletedCount}
                    </div>
                    <div className="text-xs text-rose-800 font-medium">
                      محذوفة
                    </div>
                  </div>
                  <div className="border border-gray-200 bg-gray-50 rounded-lg p-3 text-center">
                    <div className="text-xl font-bold text-gray-800 tabular-nums">
                      {summary.identicalCount}
                    </div>
                    <div className="text-xs text-gray-600 font-medium">
                      لم تتغير
                    </div>
                  </div>
                  <div className="border border-amber-200 bg-amber-50/70 rounded-lg p-3 text-center">
                    <div className="text-xl font-bold text-amber-700 tabular-nums">
                      {summary.conflictCount}
                    </div>
                    <div className="text-xs text-amber-800 font-medium">
                      متعارضة
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpFilter("فشل")}
                    className="border border-red-200 bg-red-50/70 hover:bg-red-100/70 transition-colors rounded-lg p-3 text-center cursor-pointer"
                  >
                    <div className="text-xl font-bold text-red-700 tabular-nums">
                      {summary.failedCount}
                    </div>
                    <div className="text-xs text-red-800 font-medium">
                      فاشلة
                    </div>
                  </button>
                </div>
              )}

              {/* Pending Deletions Confirmation Section */}
              {summary && summary.pendingDeletions.length > 0 && (
                <div className="space-y-3 border border-rose-200 bg-rose-50/60 rounded-lg p-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-rose-900 flex items-center gap-2">
                        <ExclamationTriangleIcon className="w-5 h-5 text-rose-600" />
                        <span>
                          توجد ملفات محذوفة تحتاج إلى تأكيد ({summary.pendingDeletions.length})
                        </span>
                      </h4>
                      <p className="text-xs text-rose-800 mt-0.5">
                        لن يتم حذف أي ملف من الطرف الآخر تلقائياً قبل موافقتك. يمكنك تأكيد الحذف أو استعادة الملف.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {permissions.can_delete_document && (
                        <button
                          type="button"
                          disabled={processingDeletionId !== null}
                          onClick={() =>
                            handleConfirmPendingDeletions(
                              summary.pendingDeletions,
                              "confirm_delete",
                            )
                          }
                          className="px-3 py-1.5 text-xs font-bold bg-rose-600 text-white rounded-lg hover:bg-rose-700 transition-colors disabled:opacity-50"
                        >
                          تأكيد حذف الكل
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={processingDeletionId !== null}
                        onClick={() =>
                          handleConfirmPendingDeletions(
                            summary.pendingDeletions,
                            "restore",
                          )
                        }
                        className="px-3 py-1.5 text-xs font-bold bg-white border border-rose-300 text-rose-800 rounded-lg hover:bg-rose-100 transition-colors disabled:opacity-50"
                      >
                        استعادة الكل
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {summary.pendingDeletions.map((pending) => (
                      <div
                        key={pending.id}
                        className="bg-white border border-rose-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-bold text-gray-900 truncate">
                            {pending.fileName}
                          </div>
                          <div className="text-gray-600 truncate">
                            {pending.clientName} · {pending.caseSubject}
                          </div>
                          <div className="text-rose-700 font-medium">
                            {pending.deletedSourceLabel} —{" "}
                            {pending.targetDescription}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {permissions.can_delete_document && (
                            <button
                              type="button"
                              disabled={processingDeletionId !== null}
                              onClick={() =>
                                handleConfirmPendingDeletions(
                                  [pending],
                                  "confirm_delete",
                                )
                              }
                              className="px-3 py-1.5 text-xs font-bold bg-rose-600 text-white rounded-lg hover:bg-rose-700 transition-colors disabled:opacity-50"
                            >
                              تأكيد الحذف
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={processingDeletionId !== null}
                            onClick={() =>
                              handleConfirmPendingDeletions([pending], "restore")
                            }
                            className="px-3 py-1.5 text-xs font-bold bg-teal-600 text-white rounded-lg hover:bg-teal-700 transition-colors disabled:opacity-50"
                          >
                            استعادة الملف
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Grouped Failure Summary */}
              {summary && groupedFailureReasons.length > 0 && (
                <div className="border border-red-200 bg-red-50/80 rounded-lg p-3.5 space-y-2 text-xs text-red-900">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-red-800">
                      <ExclamationCircleIcon className="w-4 h-4 shrink-0" />
                      <span>
                        ملخص أسباب العمليات الفاشلة ({summary.failedCount})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpFilter("فشل")}
                      className="px-2.5 py-1 bg-white border border-red-300 text-red-800 font-bold rounded-md hover:bg-red-100 transition-colors self-start sm:self-auto"
                    >
                      عرض العمليات الفاشلة فقط
                    </button>
                  </div>
                  <ul className="space-y-1 text-red-800">
                    {groupedFailureReasons.map(([reason, count]) => (
                      <li
                        key={reason}
                        className="flex items-center justify-between gap-2 bg-white/70 px-2.5 py-1.5 rounded border border-red-100"
                      >
                        <span>{reason}</span>
                        <span className="font-bold tabular-nums shrink-0">
                          {count} عملية
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Conflicts Section */}
              {summary && summary.conflicts.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-sm font-bold text-amber-900 flex items-center gap-2">
                    <ExclamationTriangleIcon className="w-5 h-5 text-amber-600" />
                    <span>تعارضات تتطلب قرارك ({summary.conflicts.length})</span>
                  </h4>
                  <div className="space-y-2.5">
                    {summary.conflicts.map((conflict) => (
                      <div
                        key={conflict.id}
                        className="border border-amber-200 bg-amber-50/50 rounded-lg p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-sm text-gray-900">
                              {conflict.fileName}
                            </div>
                            <div className="text-xs text-gray-600">
                              {conflict.clientName} · {conflict.caseSubject}
                            </div>
                            <div className="text-xs text-amber-800 mt-1">
                              {CONFLICT_TYPE_LABELS[conflict.conflictType]}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={resolvingId === conflict.id}
                              onClick={() =>
                                handleResolveConflict(conflict, "keep_app")
                              }
                              className="px-3 py-1.5 text-xs font-bold bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                            >
                              اعتماد نسخة التطبيق
                            </button>
                            <button
                              type="button"
                              disabled={resolvingId === conflict.id}
                              onClick={() =>
                                handleResolveConflict(conflict, "keep_disk")
                              }
                              className="px-3 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-colors disabled:opacity-50"
                            >
                              اعتماد نسخة الجهاز
                            </button>
                            <button
                              type="button"
                              disabled={resolvingId === conflict.id}
                              onClick={() =>
                                handleResolveConflict(conflict, "keep_both")
                              }
                              className="px-3 py-1.5 text-xs font-bold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors disabled:opacity-50"
                            >
                              الاحتفاظ بالنسختين
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-gray-600 bg-white/80 p-2 rounded border border-amber-100">
                          <div>
                            <span className="font-semibold text-gray-800">
                              نسخة التطبيق:
                            </span>{" "}
                            {conflict.appVersion
                              ? `${(conflict.appVersion.size / 1024).toFixed(1)} KB · ${new Date(conflict.appVersion.updatedAt).toLocaleString("ar-SY")}`
                              : "محذوفة في التطبيق"}
                          </div>
                          <div>
                            <span className="font-semibold text-gray-800">
                              نسخة الجهاز:
                            </span>{" "}
                            {conflict.diskVersion
                              ? `${(conflict.diskVersion.size / 1024).toFixed(1)} KB · ${new Date(conflict.diskVersion.lastModified).toLocaleString("ar-SY")}`
                              : "محذوفة من الجهاز"}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Potential Duplicates Section */}
              {summary && summary.duplicates.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-sm font-bold text-gray-800">
                    تكرارات محتملة متطابقة المحتوى (لم يتم حذف أي ملف تلقائياً)
                  </h4>
                  <div className="space-y-2">
                    {summary.duplicates.map((dup) => (
                      <div
                        key={dup.id}
                        className="border border-gray-200 bg-gray-50 rounded-lg p-3 text-xs space-y-1"
                      >
                        <div className="font-semibold text-gray-800">
                          {dup.clientName} · {dup.caseSubject}
                        </div>
                        <ul className="list-disc list-inside text-gray-600 space-y-0.5">
                          {dup.items.map((item, idx) => (
                            <li key={idx}>
                              {item.fileName} (
                              {item.source === "app"
                                ? "داخل التطبيق"
                                : "على الجهاز"}{" "}
                              · {(item.size / 1024).toFixed(1)} KB)
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Skipped non-loaded cloud documents notice */}
              {summary && summary.skippedNotLoadedCount > 0 && (
                <div className="border border-blue-200 bg-blue-50/70 rounded-lg p-3 text-xs text-blue-900">
                  تم الاكتفاء بالمزامنة للملفات الموجودة والمحمّلة داخل التطبيق فقط، وتخطي{" "}
                  <strong>{summary.skippedNotLoadedCount}</strong> وثيقة غير محمّلة محلياً دون إعادة تحميلها من السحابة.
                </div>
              )}

              {/* Read-only (Mobile / Fallback Browser) Manual Save Candidates */}
              {summary &&
                summary.readOnlyExportCandidates &&
                summary.readOnlyExportCandidates.length > 0 && (
                  <div className="border border-amber-200 bg-amber-50/70 rounded-lg p-3.5 text-xs space-y-2">
                    <div className="font-bold text-amber-900">
                      ملفات محمّلة في التطبيق جاهزة للحفظ على الجوال ({summary.readOnlyExportCandidates.length})
                    </div>
                    <p className="text-amber-800">
                      متصفحك يعمل بوضع القراءة فقط ولا يسمح بالكتابة المباشرة داخل مجلدات الجوال. يمكنك حفظ هذه الملفات من نسخة التطبيق المحلية مباشرة إلى جهازك:
                    </p>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {summary.readOnlyExportCandidates.map((item) => (
                        <div
                          key={item.docId}
                          className="flex items-center justify-between gap-2 bg-white px-2.5 py-2 rounded border border-amber-100"
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-bold text-gray-800">
                              {item.fileName}
                            </span>{" "}
                            <span className="text-gray-500">
                              ({item.clientName} · {item.caseSubject})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              const blob = await get_document_file(item.docId);
                              if (!blob) {
                                showFeedback(
                                  "لم يتم العثور على الملف محلياً في التطبيق.",
                                  "error",
                                );
                                return;
                              }
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement("a");
                              a.href = url;
                              a.download = item.fileName;
                              document.body.appendChild(a);
                              a.click();
                              document.body.removeChild(a);
                              URL.revokeObjectURL(url);
                              showFeedback(
                                `تم حفظ «${item.fileName}» إلى جهازك.`,
                                "success",
                              );
                            }}
                            className="px-2.5 py-1 bg-amber-600 text-white font-bold rounded hover:bg-amber-700 transition-colors shrink-0"
                          >
                            حفظ للجهاز
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Unmatched Disk Files Notice */}
              {summary && summary.unmatchedDiskFiles.length > 0 && (
                <div className="border border-gray-200 bg-gray-50 rounded-lg p-3 text-xs text-gray-700 space-y-1">
                  <p className="font-bold">
                    ملفات على الجهاز لم تطابق موكلاً أو قضية مسجلة (بقيت دون تعديل أو حذف):
                  </p>
                  <ul className="list-disc list-inside text-gray-600 max-h-24 overflow-y-auto">
                    {summary.unmatchedDiskFiles.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Operations Report */}
              {summary && (
                <div className="space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-gray-800">
                      تفاصيل العمليات ({filteredOperations.length}
                      {opFilter !== "الكل"
                        ? ` من أصل ${summary.operations.length}`
                        : ""}
                      )
                    </h4>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { key: "الكل", count: summary.operations.length },
                          { key: "فشل", count: summary.failedCount },
                          { key: "تعارض", count: summary.conflictCount },
                          { key: "إضافة", count: summary.newCount },
                          { key: "تعديل", count: summary.modifiedCount },
                          { key: "نقل", count: summary.movedCount },
                          { key: "حذف", count: summary.deletedCount },
                          { key: "متزامن", count: summary.identicalCount },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setOpFilter(tab.key)}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-md border transition-colors ${
                            opFilter === tab.key
                              ? "bg-gray-800 text-white border-gray-800"
                              : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                          }`}
                        >
                          {tab.key} ({tab.count})
                        </button>
                      ))}
                    </div>
                  </div>
                  {filteredOperations.length === 0 ? (
                    <div className="text-center py-6 text-xs text-gray-500 border border-dashed border-gray-200 rounded-lg">
                      {summary.operations.length === 0
                        ? "لا توجد عمليات منفذة في هذه الجلسة."
                        : `لا توجد عمليات ضمن تصنيف «${opFilter}».`}
                    </div>
                  ) : (
                    <div className="border border-gray-200 rounded-lg overflow-hidden">
                      <div className="max-h-64 overflow-y-auto divide-y divide-gray-100">
                        {filteredOperations.map((op) => (
                          <div
                            key={op.id}
                            className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-white hover:bg-gray-50"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="font-bold text-gray-800 truncate">
                                {op.fileName}
                              </div>
                              <div className="text-gray-500 truncate">
                                {op.clientName} · {op.caseSubject}
                              </div>
                              <div className="text-gray-600">{op.message}</div>
                            </div>
                            <span
                              className={`inline-flex items-center justify-center px-2.5 py-1 rounded-md border text-[11px] font-bold whitespace-nowrap shrink-0 ${
                                STATUS_BADGE_CLASSES[op.statusLabel] ||
                                "bg-gray-100 text-gray-700"
                              }`}
                            >
                              {op.statusLabel}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!summary && (
                <div className="text-center py-8 text-sm text-gray-500 border border-dashed border-gray-200 rounded-lg">
                  <CheckCircleIcon className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                  <p>
                    حدد مجلد الأرشيف المحلي ثم اضغط «بدء مزامنة الأرشيف» لمقارنة الوثائق والملفات في الاتجاهين.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default LocalArchiveSyncModal;
