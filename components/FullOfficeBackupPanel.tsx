import * as React from "react";
import {
  ArrowPathIcon,
  ArrowUpTrayIcon,
  BuildingLibraryIcon,
  CheckCircleIcon,
  ClockIcon,
  CloudArrowDownIcon,
  DatabaseIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  ListBulletIcon,
  ServerIcon,
  ShieldCheckIcon,
  XCircleIcon,
  XMarkIcon,
} from "./icons";
import AdminOnlyBackupTab from "./AdminOnlyBackupTab";
import {
  BackupHistoryEntry,
  createFullOfficesBackup,
  fetchBackupAndRestoreHistory,
  FullBackupExecutionResult,
  FullBackupProgress,
  formatBytes,
  OFFICES_BACKUP_FOLDER,
  triggerBackupDownload,
} from "../utils/fullOfficeBackup";
import {
  executeFullOfficesRestore,
  FullRestoreReport,
  InspectedBackupArchive,
  inspectBackupZipFile,
  InspectProgress,
  RestoreMode,
  RestoreProgress,
} from "../utils/fullOfficeRestore";
import { useFeedback } from "../context/FeedbackContext";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import { useData } from "../context/DataContext";

function formatArabicDateTime(iso: string | null): string {
  if (!iso) return "لا توجد عمليات مسجلة بعد";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("ar-SY", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

const FullOfficeBackupPanel: React.FC = () => {
  const { showFeedback } = useFeedback();
  const isOnline = useOnlineStatus();
  const { current_user_profile, user } = useData();

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = React.useState<
    "backup" | "restore" | "admin_backup"
  >("backup");
  const [isAdminTabBusy, setIsAdminTabBusy] = React.useState(false);

  // Backup state
  const [isBackupRunning, setIsBackupRunning] = React.useState(false);
  const [backupProgress, setBackupProgress] =
    React.useState<FullBackupProgress | null>(null);
  const [backupError, setBackupError] = React.useState<string | null>(null);
  const [lastResult, setLastResult] =
    React.useState<FullBackupExecutionResult | null>(null);
  const [showTableDetails, setShowTableDetails] = React.useState(true);
  const [showOfficeDetails, setShowOfficeDetails] = React.useState(true);

  // History state (live from Supabase audit_logs)
  const [historyLoading, setHistoryLoading] = React.useState(false);
  const [historyEntries, setHistoryEntries] = React.useState<
    BackupHistoryEntry[]
  >([]);
  const [lastBackupAt, setLastBackupAt] = React.useState<string | null>(null);
  const [historyError, setHistoryError] = React.useState<string | null>(null);

  // Restore state
  const [isInspecting, setIsInspecting] = React.useState(false);
  const [inspectProgress, setInspectProgress] =
    React.useState<InspectProgress | null>(null);
  const inspectAbortRef = React.useRef<AbortController | null>(null);
  const [inspectError, setInspectError] = React.useState<string | null>(null);
  const [inspectedArchive, setInspectedArchive] =
    React.useState<InspectedBackupArchive | null>(null);
  const [selectedOfficeIds, setSelectedOfficeIds] = React.useState<Set<string>>(
    new Set(),
  );
  const [restoreMode, setRestoreMode] =
    React.useState<RestoreMode>("skip_existing");
  const [confirmRiskAccepted, setConfirmRiskAccepted] = React.useState(false);
  const [isRestoreRunning, setIsRestoreRunning] = React.useState(false);
  const [restoreProgress, setRestoreProgress] =
    React.useState<RestoreProgress | null>(null);
  const [restoreError, setRestoreError] = React.useState<string | null>(null);
  const [restoreReport, setRestoreReport] =
    React.useState<FullRestoreReport | null>(null);

  // Mandatory 3-step stern warning modal state before ANY restore runs
  const FINAL_RESTORE_CONFIRM_PHRASE =
    "أتحمل كامل المسؤولية وأوافق على الاستعادة";
  const [restoreWarningStep, setRestoreWarningStep] = React.useState<
    0 | 1 | 2 | 3
  >(0);
  const [warningStep1Ack, setWarningStep1Ack] = React.useState(false);
  const [warningStep2Ack, setWarningStep2Ack] = React.useState(false);
  const [warningStep2Countdown, setWarningStep2Countdown] = React.useState(5);
  const [warningStep3Phrase, setWarningStep3Phrase] = React.useState("");

  const normalizedEmail = String(user?.email || "").trim().toLowerCase();
  const isEmailSuperAdmin =
    normalizedEmail === "nahwiabdo@gmail.com" ||
    normalizedEmail === "avocat.nahwi@gmail.com" ||
    normalizedEmail === "sy963958932922@email.com";
  const isAdmin = Boolean(
    user?.id &&
      (current_user_profile ? current_user_profile.is_active !== false : true) &&
      (String(current_user_profile?.role || "").trim().toLowerCase() === "admin" ||
        isEmailSuperAdmin),
  );

  const isMountedRef = React.useRef(true);
  const historyReqIdRef = React.useRef(0);

  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadHistory = React.useCallback(async () => {
    if (!isAdmin) return;
    const reqId = ++historyReqIdRef.current;
    setHistoryLoading(true);
    setHistoryError(null);
    let uiTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const summary = await Promise.race([
        fetchBackupAndRestoreHistory(),
        new Promise<never>((_, reject) => {
          uiTimer = setTimeout(() => {
            reject(new Error("استغرق تحديث سجل العمليات وقتاً أطول من المعتاد."));
          }, 12000);
        }),
      ]);
      if (!isMountedRef.current || reqId !== historyReqIdRef.current) return;
      setHistoryEntries(summary.entries);
      setLastBackupAt(summary.lastBackupAt);
      setHistoryError(summary.error);
    } catch (err: any) {
      if (!isMountedRef.current || reqId !== historyReqIdRef.current) return;
      setHistoryError(
        String(err?.message || "تعذر تحديث سجل عمليات النسخ الاحتياطي حالياً."),
      );
    } finally {
      if (uiTimer) {
        clearTimeout(uiTimer);
        uiTimer = null;
      }
      if (isMountedRef.current && reqId === historyReqIdRef.current) {
        setHistoryLoading(false);
      }
    }
  }, [isAdmin]);

  React.useEffect(() => {
    if (isAdmin) {
      void loadHistory();
    }
  }, [isAdmin, isOnline, loadHistory]);

  React.useEffect(() => {
    if (!isAdmin || typeof window === "undefined") return;
    const handleHistoryRefreshEvent = () => {
      void loadHistory();
    };
    window.addEventListener(
      "app:backup_history_updated",
      handleHistoryRefreshEvent,
    );
    window.addEventListener(
      "app:office_backup_restored",
      handleHistoryRefreshEvent,
    );
    return () => {
      window.removeEventListener(
        "app:backup_history_updated",
        handleHistoryRefreshEvent,
      );
      window.removeEventListener(
        "app:office_backup_restored",
        handleHistoryRefreshEvent,
      );
    };
  }, [isAdmin, loadHistory]);

  React.useEffect(() => {
    if (restoreWarningStep !== 2 || warningStep2Countdown <= 0) return;
    const timer = window.setTimeout(() => {
      setWarningStep2Countdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [restoreWarningStep, warningStep2Countdown]);

  const closeRestoreWarningFlow = () => {
    setRestoreWarningStep(0);
    setWarningStep1Ack(false);
    setWarningStep2Ack(false);
    setWarningStep2Countdown(5);
    setWarningStep3Phrase("");
  };

  const openRestoreWarningFlow = () => {
    if (!canExecuteRestore) return;
    setWarningStep1Ack(false);
    setWarningStep2Ack(false);
    setWarningStep2Countdown(5);
    setWarningStep3Phrase("");
    setRestoreWarningStep(1);
  };

  const isBusy =
    isBackupRunning || isInspecting || isRestoreRunning || isAdminTabBusy;

  const clearLoadedArchive = () => {
    closeRestoreWarningFlow();
    setInspectedArchive(null);
    setSelectedOfficeIds(new Set());
    setConfirmRiskAccepted(false);
    setInspectError(null);
    setRestoreError(null);
    setRestoreProgress(null);
    setRestoreMode("skip_existing");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleStartBackup = async () => {
    if (isBusy) return;

    if (!isOnline) {
      const msg =
        "لا يوجد اتصال بالإنترنت. النسخة الاحتياطية الشاملة تُجلب مباشرة من قاعدة بيانات Supabase السحابية ولا تعتمد على البيانات المحلية.";
      setBackupError(msg);
      showFeedback(msg, "warning");
      return;
    }

    setIsBackupRunning(true);
    setBackupError(null);
    setLastResult(null);
    setBackupProgress({
      phase: "authorizing",
      phaseLabel: "بدء تجهيز النسخة الاحتياطية الشاملة...",
      percent: 2,
      tablesCompleted: 0,
      tablesTotal: 0,
      failedTablesCount: 0,
      officesProcessed: 0,
      officesTotal: 0,
      recordsProcessed: 0,
    });

    try {
      const result = await createFullOfficesBackup((nextProgress) => {
        setBackupProgress(nextProgress);
      });

      setLastResult(result);

      if (result.manifest.is_complete) {
        triggerBackupDownload(result);
        showFeedback(
          `تم إنشاء النسخة الاحتياطية الشاملة والتحقق منها وتنزيلها (${result.fileName}).`,
          "success",
        );
      } else {
        const failedNames = result.manifest.failed_tables
          .map((f) => f.table)
          .join("، ");
        showFeedback(
          failedNames
            ? `لم تكتمل النسخة الاحتياطية بالكامل. الجداول المتعثرة: ${failedNames}`
            : "لم تكتمل بعض فحوصات التحقق من النسخة الاحتياطية. راجع التفاصيل أدناه.",
          "error",
        );
      }
      await loadHistory();
    } catch (err: any) {
      const msg = String(
        err?.message || "تعذر إنشاء النسخة الاحتياطية الشاملة.",
      );
      setBackupError(msg);
      showFeedback(`فشل النسخ الاحتياطي الشامل: ${msg}`, "error");
    } finally {
      setIsBackupRunning(false);
    }
  };

  const handleOpenRestorePicker = () => {
    if (isBusy) return;
    if (!isOnline) {
      showFeedback(
        "لا يوجد اتصال بالإنترنت. استعادة البيانات تتطلب اتصالاً مباشراً بقاعدة بيانات Supabase.",
        "warning",
      );
      return;
    }
    fileInputRef.current?.click();
  };

  const handleCancelInspect = () => {
    if (inspectAbortRef.current) {
      inspectAbortRef.current.abort();
      inspectAbortRef.current = null;
    }
    setIsInspecting(false);
    setInspectProgress(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    showFeedback("تم إلغاء فحص ملف النسخة الاحتياطية.", "info");
  };

  const handleRestoreFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (inspectAbortRef.current) {
      inspectAbortRef.current.abort();
    }
    const controller = new AbortController();
    inspectAbortRef.current = controller;

    setActiveTab("restore");
    closeRestoreWarningFlow();
    setIsInspecting(true);
    setInspectProgress({
      phase: "authorizing",
      phaseLabel: "فحص وتجهيز أرشيف النسخة الاحتياطية...",
      percent: 5,
      officesProcessed: 0,
      officesTotal: 0,
      detail: file.name,
    });
    setInspectError(null);
    setRestoreError(null);
    setRestoreReport(null);
    setInspectedArchive(null);
    setSelectedOfficeIds(new Set());
    setConfirmRiskAccepted(false);
    setRestoreMode("skip_existing");

    try {
      const inspected = await inspectBackupZipFile(file, {
        signal: controller.signal,
        onProgress: (progress) => setInspectProgress(progress),
      });
      if (controller.signal.aborted) return;

      setInspectedArchive(inspected);
      const validIds = inspected.offices
        .filter((o) => o.isValidForRestore)
        .map((o) => o.officeId);
      setSelectedOfficeIds(new Set(validIds));

      if (inspected.archiveErrors.length > 0) {
        showFeedback(
          "تم فحص الملف ولكن توجد أخطاء تمنع الاستعادة. راجع التفاصيل أدناه.",
          "error",
        );
      } else {
        showFeedback(
          `تم فحص الأرشيف بنجاح (${inspected.offices.length} مكتب). اختر المكاتب ووضع الاستعادة للمتابعة.`,
          "info",
        );
      }
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === "AbortError") {
        return;
      }
      const msg = String(err?.message || "تعذر فحص ملف النسخة الاحتياطية.");
      setInspectError(msg);
      showFeedback(msg, "error");
    } finally {
      if (inspectAbortRef.current === controller) {
        inspectAbortRef.current = null;
        setIsInspecting(false);
        setInspectProgress(null);
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const toggleOfficeSelection = (officeId: string) => {
    setConfirmRiskAccepted(false);
    setSelectedOfficeIds((prev) => {
      const next = new Set(prev);
      if (next.has(officeId)) {
        next.delete(officeId);
      } else {
        next.add(officeId);
      }
      return next;
    });
  };

  const selectAllValidOffices = () => {
    if (!inspectedArchive) return;
    setConfirmRiskAccepted(false);
    const validIds = inspectedArchive.offices
      .filter((o) => o.isValidForRestore)
      .map((o) => o.officeId);
    setSelectedOfficeIds(new Set(validIds));
  };

  const clearOfficeSelection = () => {
    setConfirmRiskAccepted(false);
    setSelectedOfficeIds(new Set());
  };

  const selectedOfficesList = React.useMemo(() => {
    if (!inspectedArchive) return [];
    return inspectedArchive.offices.filter((o) =>
      selectedOfficeIds.has(o.officeId),
    );
  }, [inspectedArchive, selectedOfficeIds]);

  const selectedExistingCount = React.useMemo(
    () => selectedOfficesList.filter((o) => o.existsInDb).length,
    [selectedOfficesList],
  );

  const needsExplicitConfirmation =
    restoreMode === "overwrite_upsert" ||
    selectedExistingCount > 0 ||
    (inspectedArchive !== null &&
      selectedOfficesList.length === inspectedArchive.offices.length &&
      selectedOfficesList.length > 0);

  const canExecuteRestore = Boolean(
    inspectedArchive &&
      inspectedArchive.compatibility.status !== "incompatible" &&
      inspectedArchive.archiveErrors.length === 0 &&
      selectedOfficesList.length > 0 &&
      selectedOfficesList.every((o) => o.isValidForRestore) &&
      (!needsExplicitConfirmation || confirmRiskAccepted) &&
      !isBusy &&
      isOnline,
  );

  const selectedTotalRecordsInFile = React.useMemo(
    () =>
      selectedOfficesList.reduce(
        (sum, office) => sum + office.totalRecordsInFile,
        0,
      ),
    [selectedOfficesList],
  );

  const handleExecuteRestore = async () => {
    if (!inspectedArchive || !canExecuteRestore) return;
    if (
      restoreWarningStep !== 3 ||
      !warningStep1Ack ||
      !warningStep2Ack ||
      warningStep3Phrase.trim() !== FINAL_RESTORE_CONFIRM_PHRASE
    ) {
      showFeedback(
        "لا يمكن بدء الاستعادة قبل إتمام جميع رسائل التحذير وكتابة عبارة التأكيد النهائية.",
        "error",
      );
      return;
    }

    const targetOfficeName =
      selectedOfficesList[0]?.ownerName ||
      selectedOfficesList[0]?.officeName ||
      "المكتب المحدد";

    closeRestoreWarningFlow();
    setIsRestoreRunning(true);
    setRestoreError(null);
    setRestoreReport(null);
    setRestoreProgress({
      phase: "restoring",
      phaseLabel: `بدء استعادة مكتب: "${targetOfficeName}"...`,
      percent: 3,
      currentOfficeName: targetOfficeName,
      officesProcessed: 0,
      officesTotal: selectedOfficesList.length,
      recordsProcessed: 0,
      errorsCount: 0,
    });

    try {
      const report = await executeFullOfficesRestore({
        inspected: inspectedArchive,
        selectedOfficeIds: Array.from(selectedOfficeIds),
        mode: restoreMode,
        adminOverride: {
          adminId: user?.id || "admin",
          adminName:
            current_user_profile?.full_name || user?.email || "مدير المنصة",
          adminEmail: user?.email || "",
        },
        onProgress: (p) => setRestoreProgress(p),
      });

      setRestoreReport(report);

      // Clear parsed ZIP payload from memory immediately after restore completes
      clearLoadedArchive();

      if (report.finalStatus === "success") {
        showFeedback(
          `اكتملت الاستعادة بنجاح كامل (${report.totalRestoredRecords} سجل).`,
          "success",
        );
      } else if (report.finalStatus === "partial") {
        showFeedback(
          "اكتملت الاستعادة بشكل جزئي. يرجى مراجعة التقرير التفصيلي.",
          "warning",
        );
      } else {
        showFeedback("فشلت عملية الاستعادة. يرجى مراجعة التقرير.", "error");
      }

      await loadHistory();
    } catch (err: any) {
      const msg = String(err?.message || "حدث خطأ غير متوقع أثناء الاستعادة.");
      setRestoreError(msg);
      showFeedback(`فشل الاستعادة: ${msg}`, "error");
      await loadHistory();
    } finally {
      setIsRestoreRunning(false);
    }
  };

  if (!isAdmin) {
    return (
      <div
        className="bg-white rounded-2xl border border-red-200 p-8 text-center shadow-sm"
        dir="rtl"
      >
        <ExclamationCircleIcon className="w-12 h-12 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-slate-800 mb-2">
          غير مصرح بالوصول
        </h2>
        <p className="text-sm text-slate-600">
          النسخ الاحتياطي والاستعادة متاحان حصراً لمدير المنصة ذي الصلاحية
          العليا.
        </p>
      </div>
    );
  }

  const manifest = lastResult?.manifest || null;
  const unassignedEntries = manifest
    ? Object.entries(manifest.unassigned_records_summary || {}).filter(
        ([, count]) => count > 0,
      )
    : [];

  return (
    <div className="space-y-6" dir="rtl">
      {/* Hidden local ZIP file picker (processed strictly in memory, never uploaded publicly) */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={handleRestoreFileChange}
      />

      {/* Three-Tab Navigation: Full Offices Backup / Full Offices Restore / Admin-Only Backup */}
      <div className="bg-white rounded-2xl border border-slate-200 p-1.5 shadow-sm grid grid-cols-1 md:grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => setActiveTab("backup")}
          disabled={isBusy && activeTab !== "backup"}
          className={`flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-xl font-bold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
            activeTab === "backup"
              ? "bg-blue-600 text-white shadow-sm"
              : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          <CloudArrowDownIcon className="w-5 h-5 shrink-0" />
          <span>إنشاء نسخة احتياطية شاملة</span>
          {isBackupRunning && (
            <ArrowPathIcon className="w-4 h-4 animate-spin shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("restore")}
          disabled={isBusy && activeTab !== "restore"}
          className={`flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-xl font-bold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
            activeTab === "restore"
              ? "bg-blue-600 text-white shadow-sm"
              : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          <ArrowUpTrayIcon className="w-5 h-5 shrink-0" />
          <span>استعادة نسخة احتياطية شاملة</span>
          {(isInspecting || isRestoreRunning) && (
            <ArrowPathIcon className="w-4 h-4 animate-spin shrink-0" />
          )}
          {!isInspecting && !isRestoreRunning && inspectedArchive && (
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                activeTab === "restore"
                  ? "bg-white/20 text-white"
                  : "bg-blue-100 text-blue-700"
              }`}
            >
              ملف جاهز
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("admin_backup")}
          disabled={isBusy && activeTab !== "admin_backup"}
          className={`flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-xl font-bold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
            activeTab === "admin_backup"
              ? "bg-indigo-600 text-white shadow-sm"
              : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          <ServerIcon className="w-5 h-5 shrink-0" />
          <span>نسخ واستعادة بيانات الإدارة فقط</span>
          {isAdminTabBusy && (
            <ArrowPathIcon className="w-4 h-4 animate-spin shrink-0" />
          )}
        </button>
      </div>

      {/* Tab 3: Admin-Only Control Panel Backup & Restore */}
      {activeTab === "admin_backup" && (
        <AdminOnlyBackupTab
          isOnline={isOnline}
          isParentBusy={isBackupRunning || isInspecting || isRestoreRunning}
          onBusyChange={setIsAdminTabBusy}
          onHistoryRefresh={loadHistory}
        />
      )}

      {/* Tab 1: Create Full Backup */}
      {activeTab === "backup" && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="flex items-start gap-3">
              <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
                <DatabaseIcon className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-slate-800">
                  إنشاء نسخة احتياطية شاملة
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  تصدير شامل لجميع بيانات المكاتب والجداول من قاعدة بيانات
                  Supabase السحابية والتحقق من تطابق السجلات وتنزيلها في ملف ZIP
                  واحد موثق.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 font-semibold">
                    <ClockIcon className="w-3.5 h-3.5 text-slate-500" />
                    <span>آخر نسخة احتياطية مكتملة:</span>
                    <span className="text-slate-900 font-bold">
                      {formatArabicDateTime(lastBackupAt)}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleStartBackup}
                disabled={isBusy || !isOnline}
                className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-sm transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isBackupRunning ? (
                  <ArrowPathIcon className="w-5 h-5 animate-spin" />
                ) : (
                  <CloudArrowDownIcon className="w-5 h-5" />
                )}
                <span>
                  {isBackupRunning
                    ? "جاري إنشاء النسخة..."
                    : "إنشاء نسخة احتياطية شاملة"}
                </span>
              </button>
            </div>
          </div>

          {/* Backup Specification Notes */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5 text-xs text-slate-700 leading-relaxed">
              <div className="flex items-center gap-2 font-bold text-slate-800 text-sm mb-1">
                <ShieldCheckIcon className="w-4 h-4 text-blue-600" />
                <span>ضمان الاكتمال والأمان</span>
              </div>
              <p>• جلب مباشر من قاعدة بيانات Supabase دون الاعتماد على التخزين المحلي.</p>
              <p>• معالجة تلقائية لجميع الصفحات مع التحقق من عدد السجلات والعلاقات.</p>
              <p>• عزل كامل لبيانات كل مكتب محاماة لمنع أي تداخل بين المكاتب.</p>
              <p>• لا يُعلن اكتمال النسخة إلا بعد فحص أرشيف ZIP والتأكد من سلامة ملفاته.</p>
            </div>

            <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-4 space-y-1.5 text-xs text-blue-900 leading-relaxed">
              <div className="flex items-center gap-2 font-bold text-blue-950 text-sm mb-1">
                <InformationCircleIcon className="w-4 h-4 text-blue-600" />
                <span>هيكل الأرشيف واستبعاد المرفقات</span>
              </div>
              <p>• لا يتم تنزيل ملفات PDF أو الصور أو Word أو محتويات Supabase Storage.</p>
              <p>• تُحفظ جميع سجلات الوثائق وبياناتها الوصفية وروابطها كما هي داخل كل مكتب.</p>
              <p>
                • ملف الفهرس في جذر ZIP:{" "}
                <span className="font-mono font-bold" dir="ltr">
                  manifest.json
                </span>
              </p>
              <p>
                • مجلد واحد فقط لجميع ملفات المكاتب:{" "}
                <span className="font-mono font-bold" dir="ltr">
                  {OFFICES_BACKUP_FOLDER}/اسم_المحامي_معرف.json
                </span>
              </p>
            </div>
          </div>

          {/* Live Backup Progress */}
          {isBackupRunning && backupProgress && (
            <div className="bg-blue-50/50 border border-blue-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-blue-900">
                  <ArrowPathIcon className="w-4 h-4 animate-spin text-blue-600" />
                  <span>{backupProgress.phaseLabel}</span>
                  {backupProgress.detail && (
                    <span className="text-xs font-medium text-blue-700">
                      ({backupProgress.detail})
                    </span>
                  )}
                </div>
                <span className="text-sm font-black text-blue-700">
                  {backupProgress.percent}%
                </span>
              </div>

              <div className="w-full bg-blue-100 rounded-full h-2.5 overflow-hidden">
                <div
                  className="bg-blue-600 h-2.5 rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.max(2, backupProgress.percent))}%`,
                  }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-white rounded-lg border border-blue-100 px-3 py-2">
                  <div className="text-slate-500">الجداول</div>
                  <div className="font-bold text-slate-800">
                    {backupProgress.tablesCompleted} /{" "}
                    {backupProgress.tablesTotal || "..."}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-blue-100 px-3 py-2">
                  <div className="text-slate-500">المكاتب المعالجة</div>
                  <div className="font-bold text-slate-800">
                    {backupProgress.officesProcessed} /{" "}
                    {backupProgress.officesTotal || "..."}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-blue-100 px-3 py-2">
                  <div className="text-slate-500">السجلات</div>
                  <div className="font-bold text-slate-800">
                    {backupProgress.recordsProcessed.toLocaleString("en-US")}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-blue-100 px-3 py-2">
                  <div className="text-slate-500">جداول متعثرة</div>
                  <div
                    className={`font-bold ${
                      backupProgress.failedTablesCount > 0
                        ? "text-red-600"
                        : "text-emerald-700"
                    }`}
                  >
                    {backupProgress.failedTablesCount}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Backup Error */}
          {backupError && !isBackupRunning && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
              <ExclamationCircleIcon className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
              <div className="text-sm text-red-800 space-y-1">
                <div className="font-bold">فشل إنشاء النسخة الاحتياطية</div>
                <p>{backupError}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Restore Full Backup */}
      {activeTab === "restore" && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="flex items-start gap-3">
              <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
                <ArrowUpTrayIcon className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-slate-800">
                  استعادة نسخة احتياطية شاملة
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  استعادة بيانات مكتب محدد أو عدة مكاتب أو جميع المكاتب من ملف
                  نسخة احتياطية (ZIP) مع فحص التوافق وسلامة العلاقات قبل التنفيذ.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 font-semibold">
                    <ClockIcon className="w-3.5 h-3.5 text-slate-500" />
                    <span>آخر نسخة احتياطية مكتملة:</span>
                    <span className="text-slate-900 font-bold">
                      {formatArabicDateTime(lastBackupAt)}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleOpenRestorePicker}
                disabled={isBusy || !isOnline}
                className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-sm transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isInspecting ? (
                  <ArrowPathIcon className="w-5 h-5 animate-spin" />
                ) : (
                  <ArrowUpTrayIcon className="w-5 h-5" />
                )}
                <span>
                  {isInspecting
                    ? "جاري فحص الملف..."
                    : inspectedArchive
                      ? "اختيار ملف نسخة احتياطية آخر"
                      : "اختيار ملف النسخة الاحتياطية (ZIP)"}
                </span>
              </button>
            </div>
          </div>

          {/* Restore Specification Notes */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5 text-xs text-slate-700 leading-relaxed">
              <div className="flex items-center gap-2 font-bold text-slate-800 text-sm mb-1">
                <ShieldCheckIcon className="w-4 h-4 text-blue-600" />
                <span>ضمان الأمان أثناء الاستعادة</span>
              </div>
              <p>• عند الاستعادة بنمط الاستبدال، يتم إنشاء نسخة أمان تلقائية للمكاتب الموجودة قبل أي تعديل.</p>
              <p>• لا يتم حذف أي بيانات حالية للمكاتب تلقائياً ولا تُخلط بيانات مكتب بآخر.</p>
              <p>• إزالة قيود الحذف عن السجلات المحذوفة محلياً عند استعادتها من النسخة الاحتياطية.</p>
            </div>

            <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-4 space-y-1.5 text-xs text-blue-900 leading-relaxed">
              <div className="flex items-center gap-2 font-bold text-blue-950 text-sm mb-1">
                <InformationCircleIcon className="w-4 h-4 text-blue-600" />
                <span>آلية الفحص والاستعادة</span>
              </div>
              <p>• يُفحص الأرشيف محلياً في الذاكرة أولاً لعرض المكاتب المتاحة ومقارنة التوافق.</p>
              <p>• يمكنك تحديد مكتب واحد أو عدة مكاتب أو كل المكاتب واختيار وضع الاستعادة المناسب.</p>
              <p>• لا تبدأ عملية الكتابة في قاعدة البيانات إلا بعد اجتياز التحذيرات الثلاثة الإلزامية.</p>
            </div>
          </div>

          {/* Live Inspection Progress */}
          {isInspecting && inspectProgress && (
            <div className="bg-blue-50/50 border border-blue-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-blue-900">
                  <ArrowPathIcon className="w-4 h-4 animate-spin text-blue-600" />
                  <span>{inspectProgress.phaseLabel}</span>
                  {inspectProgress.detail && (
                    <span className="text-xs font-medium text-blue-700" dir="ltr">
                      ({inspectProgress.detail})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-black text-blue-700">
                    {inspectProgress.percent}%
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelInspect}
                    className="px-3 py-1 rounded-lg border border-red-200 bg-white text-xs font-bold text-red-600 hover:bg-red-50 transition-colors"
                  >
                    إلغاء الفحص
                  </button>
                </div>
              </div>
              <div className="w-full h-2.5 bg-blue-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-600 rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.max(4, inspectProgress.percent))}%`,
                  }}
                />
              </div>
              {inspectProgress.officesTotal > 0 && (
                <p className="text-xs text-blue-700 font-semibold">
                  المكاتب التي تم فحصها: {inspectProgress.officesProcessed} /{" "}
                  {inspectProgress.officesTotal}
                </p>
              )}
            </div>
          )}

          {/* Live Restore Progress */}
          {isRestoreRunning && restoreProgress && (
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                  <ArrowPathIcon className="w-4 h-4 animate-spin text-emerald-600" />
                  <span>{restoreProgress.phaseLabel}</span>
                </div>
                <span className="text-sm font-black text-emerald-700">
                  {restoreProgress.percent}%
                </span>
              </div>

              <div className="w-full bg-emerald-100 rounded-full h-2.5 overflow-hidden">
                <div
                  className="bg-emerald-600 h-2.5 rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.max(2, restoreProgress.percent))}%`,
                  }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-white rounded-lg border border-emerald-100 px-3 py-2">
                  <div className="text-slate-500">المكتب الحالي</div>
                  <div className="font-bold text-slate-800 truncate">
                    {restoreProgress.currentOfficeName || "—"}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-emerald-100 px-3 py-2">
                  <div className="text-slate-500">المكاتب المعالجة</div>
                  <div className="font-bold text-slate-800">
                    {restoreProgress.officesProcessed} /{" "}
                    {restoreProgress.officesTotal}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-emerald-100 px-3 py-2">
                  <div className="text-slate-500">السجلات المستعادة</div>
                  <div className="font-bold text-slate-800">
                    {restoreProgress.recordsProcessed.toLocaleString("en-US")}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-emerald-100 px-3 py-2">
                  <div className="text-slate-500">الأخطاء</div>
                  <div
                    className={`font-bold ${
                      restoreProgress.errorsCount > 0
                        ? "text-red-600"
                        : "text-emerald-700"
                    }`}
                  >
                    {restoreProgress.errorsCount}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Restore / Inspect Errors */}
          {inspectError && !isInspecting && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
              <ExclamationCircleIcon className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
              <div className="text-sm text-red-800 space-y-1">
                <div className="font-bold">تعذر قراءة ملف النسخة الاحتياطية</div>
                <p>{inspectError}</p>
              </div>
            </div>
          )}

          {restoreError && !isRestoreRunning && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
              <ExclamationCircleIcon className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
              <div className="text-sm text-red-800 space-y-1">
                <div className="font-bold">فشل تنفيذ الاستعادة</div>
                <p>{restoreError}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Restore Preview & Selection Card */}
      {activeTab === "restore" && inspectedArchive && !isRestoreRunning && (
        <div className="bg-white rounded-2xl border border-blue-200 shadow-sm p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-bold text-slate-800">
                  معاينة واستعادة النسخة الاحتياطية
                </h3>
                {inspectedArchive.compatibility.status === "exact" && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                    متوافق تماماً
                  </span>
                )}
                {inspectedArchive.compatibility.status ===
                  "compatible_convertible" && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                    متوافق وقابل للتكييف
                  </span>
                )}
                {inspectedArchive.compatibility.status === "incompatible" && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-800">
                    غير متوافق
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600">
                الملف:{" "}
                <span className="font-mono font-bold" dir="ltr">
                  {inspectedArchive.fileName}
                </span>{" "}
                · الحجم: <b>{formatBytes(inspectedArchive.fileSizeBytes)}</b> ·
                إصدار المخطط:{" "}
                <span className="font-mono font-bold" dir="ltr">
                  {inspectedArchive.compatibility.backupVersion}
                </span>{" "}
                (الحالي:{" "}
                <span className="font-mono" dir="ltr">
                  {inspectedArchive.compatibility.currentVersion}
                </span>
                ) · عدد المكاتب: <b>{inspectedArchive.offices.length}</b>
              </p>
              <p className="text-xs text-slate-500">
                {inspectedArchive.compatibility.reason}
              </p>
            </div>

            <button
              type="button"
              onClick={clearLoadedArchive}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors shrink-0"
            >
              <XMarkIcon className="w-4 h-4" />
              <span>إلغاء وإزالة الملف من الذاكرة</span>
            </button>
          </div>

          {/* Stern High-Severity Danger Warning Banner */}
          <div className="bg-red-50 border-2 border-red-400 rounded-xl p-4 flex items-start gap-3">
            <ExclamationTriangleIcon className="w-7 h-7 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1.5 text-xs text-red-950 leading-relaxed">
              <div className="text-sm font-black text-red-800">
                تحذير شديد الخطورة: استعادة البيانات عملية حساسة قد تهدد سلامة
                بيانات المكاتب الحية!
              </div>
              <p>
                تنفيذ الاستعادة بشكل خاطئ أو من ملف قديم/غير مطابق قد يتسبب في
                تعديل أو استبدال بيانات موكلين وقضايا وجلسات وحسابات مالية فعلية
                لا يمكن التراجع عنها تلقائياً. لا تستعد أي بيانات إلا بعد أخذ
                نسخة احتياطية كاملة حديثة، ومراجعة جميع المكاتب المحددة بدقة،
                والمرور بجميع رسائل التنبيه الثلاث الإلزامية.
              </p>
            </div>
          </div>

          {/* Archive Errors / Warnings */}
          {inspectedArchive.archiveErrors.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-1.5 text-xs text-red-800">
              <div className="font-bold text-sm flex items-center gap-2">
                <XCircleIcon className="w-5 h-5" />
                <span>أخطاء تمنع الاستعادة من هذا الأرشيف</span>
              </div>
              {inspectedArchive.archiveErrors.map((e, i) => (
                <p key={i}>• {e}</p>
              ))}
            </div>
          )}

          {inspectedArchive.archiveWarnings.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-1.5 text-xs text-amber-900">
              <div className="font-bold text-sm flex items-center gap-2">
                <ExclamationTriangleIcon className="w-5 h-5" />
                <span>تنبيهات الأرشيف</span>
              </div>
              {inspectedArchive.archiveWarnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}

          {/* Restore Mode Selector */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label
              className={`cursor-pointer rounded-xl border p-4 transition-all ${
                restoreMode === "skip_existing"
                  ? "border-blue-500 bg-blue-50/50"
                  : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="restore_mode"
                  checked={restoreMode === "skip_existing"}
                  onChange={() => {
                    setRestoreMode("skip_existing");
                    setConfirmRiskAccepted(false);
                  }}
                  className="mt-1"
                />
                <div className="space-y-1">
                  <div className="text-sm font-bold text-slate-800">
                    الوضع الآمن: إدراج السجلات الناقصة فقط (موصى به)
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    يتخطى السجلات الموجودة مسبقاً ويضيف السجلات المفقودة فقط دون
                    استبدال أو تعديل أو حذف أي بيانات حالية في قاعدة البيانات.
                  </p>
                </div>
              </div>
            </label>

            <label
              className={`cursor-pointer rounded-xl border p-4 transition-all ${
                restoreMode === "overwrite_upsert"
                  ? "border-amber-500 bg-amber-50/60"
                  : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="restore_mode"
                  checked={restoreMode === "overwrite_upsert"}
                  onChange={() => {
                    setRestoreMode("overwrite_upsert");
                    setConfirmRiskAccepted(false);
                  }}
                  className="mt-1"
                />
                <div className="space-y-1">
                  <div className="text-sm font-bold text-slate-800">
                    تحديث واستبدال السجلات المطابقة
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    يحدّث السجلات المطابقة بمعرفاتها الأصلية ويدرج السجلات
                    الناقصة. يتم إنشاء نسخة أمان احتياطية تلقائياً للمكاتب
                    الموجودة قبل البدء، ولا يتم حذف أي سجل إضافي.
                  </p>
                </div>
              </div>
            </label>
          </div>

          {/* Office Selection Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-800">
                اختر المكاتب المطلوب استعادتها ({selectedOfficeIds.size} /{" "}
                {inspectedArchive.offices.length})
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={selectAllValidOffices}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100"
                >
                  تحديد الكل الصالح
                </button>
                <button
                  type="button"
                  onClick={clearOfficeSelection}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100"
                >
                  إلغاء التحديد
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5 text-center w-10">تحديد</th>
                    <th className="px-3 py-2.5">اسم المحامي / المكتب</th>
                    <th className="px-3 py-2.5">اسم ملف JSON</th>
                    <th className="px-3 py-2.5 text-center">سجلات الملف</th>
                    <th className="px-3 py-2.5 text-center">حالته في قاعدة البيانات</th>
                    <th className="px-3 py-2.5">التحقق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspectedArchive.offices.map((office) => {
                    const isChecked = selectedOfficeIds.has(office.officeId);
                    return (
                      <tr
                        key={office.filePath}
                        className={
                          !office.isValidForRestore
                            ? "bg-red-50/40"
                            : isChecked
                              ? "bg-blue-50/30"
                              : "hover:bg-slate-50"
                        }
                      >
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            disabled={!office.isValidForRestore}
                            checked={isChecked}
                            onChange={() =>
                              toggleOfficeSelection(office.officeId)
                            }
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-slate-800">
                            {office.ownerName}
                          </div>
                          {office.officeName !== office.ownerName && (
                            <div className="text-[11px] text-slate-500">
                              {office.officeName}
                            </div>
                          )}
                          <div
                            className="text-[11px] font-mono text-slate-400"
                            dir="ltr"
                          >
                            {office.officeId || "معرف غير صالح"}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs text-slate-600">
                          {office.fileName}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono">
                          <div className="font-bold text-blue-700">
                            {office.totalRecordsInFile}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            وثائق وصفية: {office.documentMetadataCount}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          {office.existingCheckError ? (
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                              تعذر التحقق
                            </span>
                          ) : office.existsInDb ? (
                            <div>
                              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                                موجود مسبقاً
                              </span>
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                حالياً: {office.existingRecordsInDb ?? "—"} سجل
                              </div>
                            </div>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                              مكتب جديد
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          {office.validationErrors.length > 0 ? (
                            <div className="text-red-700 space-y-0.5">
                              {office.validationErrors.map((err, i) => (
                                <div key={i}>• {err}</div>
                              ))}
                            </div>
                          ) : office.validationWarnings.length > 0 ? (
                            <div className="text-amber-700 space-y-0.5">
                              {office.validationWarnings.map((w, i) => (
                                <div key={i}>• {w}</div>
                              ))}
                            </div>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                              صالح للاستعادة
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Explicit Safety Confirmation */}
          {needsExplicitConfirmation && selectedOfficesList.length > 0 && (
            <label className="flex items-start gap-3 bg-amber-50 border border-amber-300 rounded-xl p-4 cursor-pointer text-xs text-amber-950">
              <input
                type="checkbox"
                checked={confirmRiskAccepted}
                onChange={(e) => setConfirmRiskAccepted(e.target.checked)}
                className="mt-0.5"
              />
              <span className="leading-relaxed">
                <b>تأكيد المدير قبل التنفيذ:</b>{" "}
                {restoreMode === "overwrite_upsert"
                  ? `أُقرّ باستعادة (${selectedOfficesList.length}) مكتب بنمط تحديث واستبدال السجلات المطابقة، وأفهم أنه سيتم أولاً أخذ نسخة أمان احتياطية للمكاتب الموجودة (${selectedExistingCount}).`
                  : `أُقرّ باستعادة (${selectedOfficesList.length}) مكتب بنمط إدراج السجلات الناقصة فقط، علماً أن (${selectedExistingCount}) منها موجود مسبقاً في قاعدة البيانات.`}
              </span>
            </label>
          )}

          {/* Execute Button (opens mandatory 3-step warning sequence) */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <p className="text-xs font-bold text-red-700">
              تنبيه: الضغط على الزر لن يبدأ الاستعادة فوراً، بل سيفتح 3 رسائل
              تحذير متتالية إلزامية.
            </p>
            <button
              type="button"
              onClick={openRestoreWarningFlow}
              disabled={!canExecuteRestore}
              className={`flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-white font-bold text-sm shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                restoreMode === "overwrite_upsert"
                  ? "bg-red-700 hover:bg-red-800"
                  : "bg-red-600 hover:bg-red-700"
              }`}
            >
              <ExclamationTriangleIcon className="w-5 h-5" />
              <span>
                {restoreMode === "overwrite_upsert"
                  ? `متابعة لتحذيرات التحديث والاستبدال (${selectedOfficeIds.size})`
                  : `متابعة لتحذيرات الاستعادة (${selectedOfficeIds.size})`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Post-Restore Report */}
      {activeTab === "restore" && restoreReport && !isRestoreRunning && (
        <div className="space-y-4">
          <div
            className={`rounded-2xl border p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
              restoreReport.finalStatus === "success"
                ? "bg-emerald-50 border-emerald-200"
                : restoreReport.finalStatus === "partial"
                  ? "bg-amber-50 border-amber-200"
                  : "bg-red-50 border-red-200"
            }`}
          >
            <div className="flex items-start gap-3">
              {restoreReport.finalStatus === "success" ? (
                <CheckCircleIcon className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <ExclamationTriangleIcon
                  className={`w-7 h-7 shrink-0 mt-0.5 ${
                    restoreReport.finalStatus === "partial"
                      ? "text-amber-600"
                      : "text-red-600"
                  }`}
                />
              )}
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-slate-900">
                  تقرير ما بعد الاستعادة —{" "}
                  {restoreReport.finalStatus === "success"
                    ? "نجاح كامل"
                    : restoreReport.finalStatus === "partial"
                      ? "نجاح جزئي"
                      : "فشل"}
                </h3>
                <p className="text-xs text-slate-700">
                  الملف:{" "}
                  <span className="font-mono font-bold" dir="ltr">
                    {restoreReport.backupFileName}
                  </span>{" "}
                  · المدير: <b>{restoreReport.adminName}</b> · الوضع:{" "}
                  <b>
                    {restoreReport.mode === "skip_existing"
                      ? "إدراج الناقص فقط"
                      : "تحديث واستبدال السجلات"}
                  </b>{" "}
                  · الوقت: {formatArabicDateTime(restoreReport.completedAt)}
                </p>
              </div>
            </div>

            {restoreReport.safetyBackup && (
              <button
                type="button"
                onClick={() => triggerBackupDownload(restoreReport.safetyBackup!)}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm shrink-0"
              >
                <CloudArrowDownIcon className="w-4 h-4" />
                <span>تنزيل نسخة الأمان قبل الاستبدال</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">المكاتب المعالجة</div>
              <div className="text-2xl font-black text-slate-800 mt-1">
                {restoreReport.officesSelected}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">السجلات المستعادة</div>
              <div className="text-2xl font-black text-emerald-700 mt-1">
                {restoreReport.totalRestoredRecords.toLocaleString("en-US")}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">السجلات المتخطاة</div>
              <div className="text-2xl font-black text-slate-700 mt-1">
                {restoreReport.totalSkippedRecords.toLocaleString("en-US")}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">السجلات الفاشلة</div>
              <div
                className={`text-2xl font-black mt-1 ${
                  restoreReport.totalFailedRecords > 0
                    ? "text-red-600"
                    : "text-emerald-700"
                }`}
              >
                {restoreReport.totalFailedRecords.toLocaleString("en-US")}
              </div>
            </div>
          </div>

          {restoreReport.schemaAdaptations.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-xs text-blue-900 space-y-1">
              <div className="font-bold">تكييف تلقائي مع مخطط قاعدة البيانات الحالي:</div>
              {restoreReport.schemaAdaptations.map((note, idx) => (
                <p key={idx}>• {note}</p>
              ))}
            </div>
          )}

          {restoreReport.failedTablesSummary.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-800 space-y-1.5">
              <div className="font-bold text-sm">الجداول التي واجهت أخطاء وأسبابها:</div>
              {restoreReport.failedTablesSummary.map((item, idx) => (
                <div
                  key={idx}
                  className="bg-white border border-red-100 rounded-lg px-3 py-2"
                >
                  <b>{item.officeName}</b> —{" "}
                  <span className="font-mono font-bold" dir="ltr">
                    {item.table}
                  </span>
                  : {item.reason}
                </div>
              ))}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 text-sm font-bold text-slate-800">
              نتائج الاستعادة لكل مكتب
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5">المحامي / المكتب</th>
                    <th className="px-4 py-2.5 text-center">المستعادة</th>
                    <th className="px-4 py-2.5 text-center">المتخطاة (موجودة)</th>
                    <th className="px-4 py-2.5 text-center">الفاشلة</th>
                    <th className="px-4 py-2.5 text-center">سلامة العلاقات</th>
                    <th className="px-4 py-2.5 text-center">النتيجة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {restoreReport.officeReports.map((off) => (
                    <tr key={off.officeId} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <div className="font-bold text-slate-800">
                          {off.ownerName}
                        </div>
                        <div
                          className="text-[11px] font-mono text-slate-400"
                          dir="ltr"
                        >
                          {off.officeId}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-center font-mono font-bold text-emerald-700">
                        {off.restoredCount}
                      </td>
                      <td className="px-4 py-2.5 text-center font-mono text-slate-600">
                        {off.skippedExistingCount}
                      </td>
                      <td className="px-4 py-2.5 text-center font-mono text-red-600 font-bold">
                        {off.failedCount}
                      </td>
                      <td className="px-4 py-2.5 text-center text-xs">
                        {!off.fkVerification.checked ? (
                          <span className="text-slate-500">غير متاح</span>
                        ) : off.fkVerification.valid ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                            سليمة
                          </span>
                        ) : (
                          <span
                            className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold"
                            title={off.fkVerification.issues.join(" | ")}
                          >
                            ملاحظات ({off.fkVerification.issues.length})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-center whitespace-nowrap">
                        {off.finalStatus === "success" && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                            نجاح كامل
                          </span>
                        )}
                        {off.finalStatus === "partial" && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                            نجاح جزئي
                          </span>
                        )}
                        {off.finalStatus === "failed" && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-800">
                            فشل
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Backup Result & Verification Report */}
      {activeTab === "backup" && manifest && lastResult && !isBackupRunning && (
        <div className="space-y-4">
          <div
            className={`rounded-2xl border p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
              manifest.is_complete
                ? "bg-emerald-50 border-emerald-200"
                : "bg-red-50 border-red-200"
            }`}
          >
            <div className="flex items-start gap-3">
              {manifest.is_complete ? (
                <CheckCircleIcon className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <ExclamationTriangleIcon className="w-7 h-7 text-red-600 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <h3
                  className={`text-lg font-bold ${
                    manifest.is_complete ? "text-emerald-900" : "text-red-900"
                  }`}
                >
                  {manifest.is_complete
                    ? "تم إنشاء النسخة الاحتياطية الشاملة والتحقق من سلامتها بالكامل"
                    : "النسخة الاحتياطية غير مكتملة — لم يتم إعلان نجاحها الكامل"}
                </h3>
                <p
                  className={`text-xs font-medium ${
                    manifest.is_complete ? "text-emerald-800" : "text-red-800"
                  }`}
                >
                  اسم الملف:{" "}
                  <span className="font-mono font-bold" dir="ltr">
                    {lastResult.fileName}
                  </span>{" "}
                  · الحجم: <b>{lastResult.archiveSizeFormatted}</b> · التاريخ:{" "}
                  {manifest.created_at_local} · المدير:{" "}
                  <b>{manifest.created_by.admin_name}</b>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => triggerBackupDownload(lastResult)}
              className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold text-white shadow-sm transition-all shrink-0 ${
                manifest.is_complete
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : "bg-red-600 hover:bg-red-700"
              }`}
            >
              <CloudArrowDownIcon className="w-4 h-4" />
              <span>
                {manifest.is_complete
                  ? "إعادة تنزيل ملف ZIP"
                  : "تنزيل النسخة الجزئية للفحص"}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">عدد المكاتب</div>
              <div className="text-2xl font-black text-slate-800 mt-1">
                {manifest.offices_count}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">السجلات المُصدَّرة</div>
              <div className="text-2xl font-black text-blue-700 mt-1">
                {manifest.total_exported_records.toLocaleString("en-US")}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">حجم الأرشيف</div>
              <div className="text-2xl font-black text-slate-800 mt-1" dir="ltr">
                {lastResult.archiveSizeFormatted}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5" dir="ltr">
                JSON: {formatBytes(manifest.backup_size_uncompressed_bytes)}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">التحقق من الأرشيف</div>
              <div
                className={`text-lg font-black mt-1 ${
                  manifest.zip_verification.verified
                    ? "text-emerald-700"
                    : "text-red-600"
                }`}
              >
                {manifest.zip_verification.verified ? "سليم ومقروء" : "توجد أخطاء"}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {manifest.zip_verification.office_files_verified} /{" "}
                {manifest.zip_verification.office_files_expected} ملف مكتب
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">مخطط قاعدة البيانات</div>
              <div
                className="text-sm font-black text-slate-800 mt-1 font-mono"
                dir="ltr"
              >
                {manifest.db_schema_version}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {manifest.schema_discovery_mode === "openapi"
                  ? "فحص تلقائي للمخطط"
                  : "سجل الجداول المعتمد"}
              </div>
            </div>
          </div>

          {(manifest.failed_tables.length > 0 ||
            manifest.count_mismatches.length > 0 ||
            manifest.zip_verification.errors.length > 0) && (
            <div className="bg-white rounded-2xl border border-red-200 shadow-sm p-5 space-y-3">
              <h4 className="font-bold text-red-800 flex items-center gap-2">
                <ExclamationTriangleIcon className="w-5 h-5" />
                <span>الأخطاء والنواقص المكتشفة</span>
              </h4>
              {manifest.failed_tables.length > 0 && (
                <ul className="space-y-1.5 text-sm text-red-700">
                  {manifest.failed_tables.map((item) => (
                    <li
                      key={item.table}
                      className="bg-red-50 border border-red-100 rounded-lg px-3 py-2"
                    >
                      <span className="font-mono font-bold" dir="ltr">
                        {item.table}
                      </span>
                      : {item.reason}
                    </li>
                  ))}
                </ul>
              )}
              {manifest.zip_verification.errors.length > 0 && (
                <ul className="space-y-1.5 text-sm text-red-700">
                  {manifest.zip_verification.errors.map((errText, idx) => (
                    <li
                      key={idx}
                      className="bg-red-50 border border-red-100 rounded-lg px-3 py-2"
                    >
                      {errText}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {(manifest.discovered_extra_tables.length > 0 ||
            unassignedEntries.length > 0) && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 space-y-2">
              {manifest.discovered_extra_tables.length > 0 && (
                <p>
                  <b>جداول إضافية تم اكتشافها وتصديرها تلقائياً:</b>{" "}
                  <span className="font-mono" dir="ltr">
                    {manifest.discovered_extra_tables.join(", ")}
                  </span>
                </p>
              )}
              {unassignedEntries.length > 0 && (
                <p>
                  <b>سجلات غير منسوبة لمكتب محاماة (مفصولة لمنع الخلط):</b>{" "}
                  {unassignedEntries
                    .map(([tbl, count]) => `${tbl} (${count})`)
                    .join("، ")}
                </p>
              )}
            </div>
          )}

          {/* Tables Export Report */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setShowTableDetails((v) => !v)}
              className="w-full px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-sm font-bold text-slate-800 hover:bg-slate-100 transition-colors"
            >
              <span>
                تقرير تصدير الجداول ({manifest.tables_report.length} جدول)
              </span>
              <span className="text-xs text-slate-500">
                {showTableDetails ? "إخفاء" : "عرض"}
              </span>
            </button>
            {showTableDetails && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm text-right">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5">الجدول</th>
                      <th className="px-4 py-2.5 text-center">الحالة</th>
                      <th className="px-4 py-2.5 text-center">المتوقع</th>
                      <th className="px-4 py-2.5 text-center">المُصدَّر</th>
                      <th className="px-4 py-2.5 text-center">الصفحات</th>
                      <th className="px-4 py-2.5">ملاحظات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {manifest.tables_report.map((rep) => (
                      <tr key={rep.table} className="hover:bg-slate-50">
                        <td
                          className="px-4 py-2 font-mono font-semibold text-slate-800"
                          dir="ltr"
                        >
                          {rep.table}
                          {rep.is_metadata_only && (
                            <span className="mr-2 font-sans text-[10px] px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded border border-blue-100">
                              بيانات وصفية فقط
                            </span>
                          )}
                          {rep.discovered_dynamically && (
                            <span className="mr-2 font-sans text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200">
                              مكتشف تلقائياً
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-center whitespace-nowrap">
                          {rep.status === "ok" && (
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                              مكتمل
                            </span>
                          )}
                          {rep.status === "skipped_missing" && (
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700">
                              غير موجود
                            </span>
                          )}
                          {rep.status === "error" && (
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-800">
                              فشل
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-center font-mono">
                          {rep.expected_count ?? "-"}
                        </td>
                        <td className="px-4 py-2 text-center font-mono font-bold text-slate-800">
                          {rep.exported_count}
                        </td>
                        <td className="px-4 py-2 text-center font-mono text-slate-500">
                          {rep.pages_fetched}
                        </td>
                        <td className="px-4 py-2 text-xs text-slate-600">
                          {rep.error ||
                            rep.missing_reason ||
                            (rep.unassigned_count > 0
                              ? `${rep.unassigned_count} سجل خارج نطاق المكاتب`
                              : "—")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Offices Summary Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setShowOfficeDetails((v) => !v)}
              className="w-full px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-sm font-bold text-slate-800 hover:bg-slate-100 transition-colors"
            >
              <span className="flex items-center gap-2">
                <BuildingLibraryIcon className="w-4 h-4 text-blue-600" />
                <span>المكاتب المُصدَّرة ({manifest.offices.length} مكتب)</span>
              </span>
              <span className="text-xs text-slate-500">
                {showOfficeDetails ? "إخفاء" : "عرض"}
              </span>
            </button>
            {showOfficeDetails && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm text-right">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5">المحامي / المكتب</th>
                      <th className="px-4 py-2.5">المسار داخل ZIP</th>
                      <th className="px-4 py-2.5 text-center">المساعدون</th>
                      <th className="px-4 py-2.5 text-center">السجلات</th>
                      <th className="px-4 py-2.5 text-center">سجلات الوثائق</th>
                      <th className="px-4 py-2.5 text-center">حجم JSON</th>
                      <th className="px-4 py-2.5 text-center">العزل والتكامل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {manifest.offices.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-4 py-8 text-center text-slate-500"
                        >
                          لا توجد مكاتب مسجلة في قاعدة البيانات.
                        </td>
                      </tr>
                    ) : (
                      manifest.offices.map((office) => (
                        <tr
                          key={office.office_id}
                          className="hover:bg-slate-50"
                        >
                          <td className="px-4 py-2.5">
                            <div className="font-bold text-slate-800">
                              {office.owner_name || office.office_name}
                            </div>
                            <div
                              className="text-[11px] font-mono text-slate-400"
                              dir="ltr"
                            >
                              {office.office_id}
                            </div>
                          </td>
                          <td
                            className="px-4 py-2.5 font-mono text-xs text-slate-600"
                            dir="ltr"
                          >
                            {office.data_file}
                          </td>
                          <td className="px-4 py-2.5 text-center font-mono">
                            {office.assistants_count}
                          </td>
                          <td className="px-4 py-2.5 text-center font-mono font-bold text-blue-700">
                            {office.total_records}
                          </td>
                          <td className="px-4 py-2.5 text-center font-mono">
                            {office.document_metadata_count}
                          </td>
                          <td
                            className="px-4 py-2.5 text-center font-mono text-slate-600"
                            dir="ltr"
                          >
                            {formatBytes(office.json_size_bytes)}
                          </td>
                          <td className="px-4 py-2.5 text-center whitespace-nowrap">
                            {office.integrity_valid ? (
                              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                                سليم
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-800">
                                تداخل ({office.cross_office_leaks_detected})
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Operations History Table (Live from Supabase audit_logs) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <ListBulletIcon className="w-4 h-4 text-blue-600" />
            <span>سجل عمليات النسخ الاحتياطي والاستعادة</span>
            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800">
              {historyEntries.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadHistory()}
            disabled={historyLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-bold text-slate-700 disabled:opacity-50"
          >
            <ArrowPathIcon
              className={`w-3.5 h-3.5 ${historyLoading ? "animate-spin" : ""}`}
            />
            <span>{historyLoading ? "جاري التحديث..." : "تحديث السجل"}</span>
          </button>
        </div>

        {historyError && (
          <div className="px-5 py-3 bg-amber-50 border-b border-amber-200 text-xs text-amber-900">
            {historyError}
          </div>
        )}

        <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
          <table className="w-full text-xs sm:text-sm text-right">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-4 py-2.5 whitespace-nowrap">التاريخ والوقت</th>
                <th className="px-4 py-2.5 whitespace-nowrap text-center">نوع العملية</th>
                <th className="px-4 py-2.5 whitespace-nowrap text-center">الحالة</th>
                <th className="px-4 py-2.5 whitespace-nowrap">المدير</th>
                <th className="px-4 py-2.5">النتيجة والتفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {historyLoading && historyEntries.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-slate-500"
                  >
                    جاري تحميل سجل العمليات...
                  </td>
                </tr>
              ) : historyEntries.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-slate-500"
                  >
                    لا توجد عمليات نسخ احتياطي أو استعادة مسجلة بعد.
                  </td>
                </tr>
              ) : (
                historyEntries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 whitespace-nowrap text-xs text-slate-600">
                      {formatArabicDateTime(entry.created_at)}
                    </td>
                    <td className="px-4 py-2.5 text-center whitespace-nowrap">
                      {entry.operation_type === "restore" ? (
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-indigo-100 text-indigo-800">
                          استعادة
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800">
                          نسخ احتياطي
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-center whitespace-nowrap">
                      {entry.status === "success" && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                          ناجحة
                        </span>
                      )}
                      {entry.status === "partial" && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                          جزئية / غير مكتملة
                        </span>
                      )}
                      {entry.status === "failed" && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-800">
                          فاشلة
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap font-semibold text-slate-800">
                      {entry.user_name}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600 leading-relaxed max-w-2xl">
                      {entry.details}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mandatory 3-Step High-Severity Restore Warning Modal */}
      {restoreWarningStep > 0 && inspectedArchive && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
          dir="rtl"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="restore-danger-modal-title"
        >
          <div className="w-full max-w-2xl rounded-2xl bg-white border-2 border-red-500 shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="bg-red-700 text-white px-6 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <ExclamationTriangleIcon className="w-7 h-7 text-yellow-200 shrink-0" />
                <div>
                  <h3
                    id="restore-danger-modal-title"
                    className="text-base sm:text-lg font-black"
                  >
                    {restoreWarningStep === 1 &&
                      "تحذير خطير (1 من 3): استعادة البيانات في خطر شديد!"}
                    {restoreWarningStep === 2 &&
                      "تحذير شديد اللهجة (2 من 3): عواقب لا يمكن التراجع عنها!"}
                    {restoreWarningStep === 3 &&
                      "التأكيد النهائي الإلزامي (3 من 3): الإقرار وتحمّل المسؤولية!"}
                  </h3>
                  <p className="text-xs text-red-100 mt-0.5">
                    لن تبدأ عملية الاستعادة إطلاقاً قبل إتمام جميع رسائل التنبيه
                    الثلاث.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeRestoreWarningFlow}
                className="p-1.5 rounded-lg bg-red-800 hover:bg-red-900 text-white transition-colors"
                aria-label="إغلاق وإلغاء العملية"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            {/* Step Indicator */}
            <div className="bg-red-50 border-b border-red-200 px-6 py-2.5 flex items-center gap-2 text-xs font-bold">
              {[1, 2, 3].map((step) => (
                <div
                  key={step}
                  className={`flex-1 text-center py-1 rounded-lg border ${
                    restoreWarningStep === step
                      ? "bg-red-600 text-white border-red-700"
                      : restoreWarningStep > step
                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                        : "bg-white text-slate-400 border-slate-200"
                  }`}
                >
                  التنبيه {step} من 3
                </div>
              ))}
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 max-h-[65vh] overflow-y-auto text-sm text-slate-800 leading-relaxed">
              {restoreWarningStep === 1 && (
                <>
                  <div className="bg-red-50 border border-red-300 rounded-xl p-4 text-red-950 font-bold text-sm">
                    توقف وراجع بدقة شديدة! أنت على وشك إدخال أو تعديل بيانات
                    فعلية داخل قاعدة البيانات الحية الخاصة بمكاتب المحامين. أي
                    خطأ في اختيار الملف أو المكاتب قد يؤدي إلى إتلاف بيانات
                    الموكلين والقضايا والحسابات المالية!
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="text-slate-500">المكاتب المحددة</div>
                      <div className="text-lg font-black text-slate-900 mt-0.5">
                        {selectedOfficesList.length}
                      </div>
                    </div>
                    <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                      <div className="text-amber-700">موجودة مسبقاً</div>
                      <div className="text-lg font-black text-amber-900 mt-0.5">
                        {selectedExistingCount}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="text-slate-500">إجمالي السجلات</div>
                      <div className="text-lg font-black text-slate-900 mt-0.5">
                        {selectedTotalRecordsInFile.toLocaleString("en-US")}
                      </div>
                    </div>
                    <div className="bg-red-50 border border-red-200 rounded-lg p-3">
                      <div className="text-red-700">وضع الاستعادة</div>
                      <div className="text-xs font-black text-red-900 mt-1">
                        {restoreMode === "overwrite_upsert"
                          ? "تحديث واستبدال (خطير جداً)"
                          : "إدراج الناقص فقط"}
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1">
                    <div className="font-bold text-slate-700">
                      ملف النسخة الاحتياطية:{" "}
                      <span className="font-mono" dir="ltr">
                        {inspectedArchive.fileName}
                      </span>
                    </div>
                    <div className="text-slate-600">
                      المكاتب المستهدفة:{" "}
                      <b>
                        {selectedOfficesList
                          .slice(0, 8)
                          .map((o) => o.ownerName)
                          .join("، ")}
                        {selectedOfficesList.length > 8
                          ? ` ... (+${selectedOfficesList.length - 8} مكتب آخر)`
                          : ""}
                      </b>
                    </div>
                  </div>

                  <label className="flex items-start gap-3 bg-red-50 border-2 border-red-300 rounded-xl p-4 cursor-pointer text-xs font-bold text-red-950">
                    <input
                      type="checkbox"
                      checked={warningStep1Ack}
                      onChange={(e) => setWarningStep1Ack(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      أؤكد أنني راجعت اسم الملف وتاريخه وقائمة المكاتب المحددة
                      بالكامل، وأدرك تماماً أن استعادة البيانات عملية عالية
                      الخطورة على قاعدة البيانات الحية.
                    </span>
                  </label>
                </>
              )}

              {restoreWarningStep === 2 && (
                <>
                  <div className="bg-red-100 border-2 border-red-500 rounded-xl p-4 text-red-950 space-y-2">
                    <div className="font-black text-base text-red-900">
                      تحذير أخير قبل التوقيع: لا تستعد البيانات ما لم تكن متأكداً
                      100%!
                    </div>
                    <ul className="text-xs font-bold space-y-1.5 list-disc pr-5">
                      <li>
                        {restoreMode === "overwrite_upsert"
                          ? "في وضع التحديث والاستبدال، سيتم الكتابة مباشرة فوق السجلات المطابقة وتغيير بيانات حقيقية حالية في المكاتب."
                          : "حتى في وضع إدراج الناقص فقط، قد يتسبب استيراد سجلات قديمة أو غير مطابقة في تعارض أو ظهور بيانات محذوفة سابقاً."}
                      </li>
                      <li>
                        لا يوجد زر «تراجع تلقائي» يعيد قاعدة البيانات للحالة
                        السابقة بضغطة واحدة بعد تنفيذ الكتابة.
                      </li>
                      <li>
                        يجب أن تحتفظ حالياً بنسخة احتياطية كاملة حديثة محفوظة
                        خارج هذا المتصفح على جهازك قبل المتابعة.
                      </li>
                      <li>
                        الاستعادة لا تتضمن ملفات PDF أو الصور أو Word أو
                        محتويات Supabase Storage، بل بيانات السجلات فقط.
                      </li>
                      {restoreMode === "overwrite_upsert" &&
                        selectedExistingCount > 0 && (
                          <li className="text-blue-900">
                            سيحاول النظام أخذ نسخة أمان تلقائية للمكاتب الموجودة
                            قبل الكتابة — احرص على تنزيلها والاحتفاظ بها فور
                            انتهاء العملية.
                          </li>
                        )}
                    </ul>
                  </div>

                  <label className="flex items-start gap-3 bg-red-50 border-2 border-red-300 rounded-xl p-4 cursor-pointer text-xs font-bold text-red-950">
                    <input
                      type="checkbox"
                      checked={warningStep2Ack}
                      onChange={(e) => setWarningStep2Ack(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      أُقرّ بأنني أمتلك نسخة احتياطية حديثة محفوظة على جهازي،
                      وأدرك أن أي خطأ أو فقدان أو تعارض قد يحدث نتيجة الاستعادة
                      هو مسؤوليتي الكاملة، وأرغب في الانتقال إلى التأكيد النهائي.
                    </span>
                  </label>

                  {warningStep2Countdown > 0 && (
                    <div className="text-center text-xs font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg py-2">
                      مهلة أمان لقراءة التحذير بعناية: يمكنك المتابعة بعد{" "}
                      <span className="font-mono text-sm font-black">
                        {warningStep2Countdown}
                      </span>{" "}
                      ثانية...
                    </div>
                  )}
                </>
              )}

              {restoreWarningStep === 3 && (
                <>
                  <div className="bg-red-950 text-white rounded-xl p-4 space-y-2 text-xs leading-relaxed">
                    <div className="text-sm font-black text-yellow-300">
                      إنذار نهائي: بمجرد الضغط على زر التنفيذ ستبدأ الكتابة
                      الفعلية داخل قاعدة بيانات Supabase فوراً!
                    </div>
                    <p>
                      إذا كان لديك أي شك ولو بنسبة 1% في سلامة النسخة الاحتياطية
                      أو الحاجة لهذه الاستعادة، اضغط فوراً على زر{" "}
                      <b>«إلغاء وإيقاف العملية فوراً»</b>.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-bold text-slate-700">
                      للتأكيد النهائي، اكتب العبارة التالية حرفياً كما هي في
                      المربع أدناه:
                    </p>
                    <div className="bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 text-center font-black text-red-700 select-all">
                      {FINAL_RESTORE_CONFIRM_PHRASE}
                    </div>
                    <input
                      type="text"
                      value={warningStep3Phrase}
                      onChange={(e) => setWarningStep3Phrase(e.target.value)}
                      placeholder="اكتب عبارة التأكيد هنا..."
                      className="w-full rounded-xl border-2 border-red-300 focus:border-red-600 focus:outline-none px-4 py-3 text-sm font-bold text-slate-900 bg-white"
                      autoComplete="off"
                    />
                    {warningStep3Phrase.trim().length > 0 &&
                      warningStep3Phrase.trim() !==
                        FINAL_RESTORE_CONFIRM_PHRASE && (
                        <p className="text-xs font-bold text-red-600">
                          العبارة غير مطابقة بعد. يرجى كتابتها حرفياً دون زيادة
                          أو نقصان.
                        </p>
                      )}
                  </div>
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-50 border-t border-slate-200 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={closeRestoreWarningFlow}
                className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-bold"
              >
                إلغاء وإيقاف العملية فوراً
              </button>

              <div className="flex items-center gap-2">
                {restoreWarningStep > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setRestoreWarningStep(
                        (restoreWarningStep - 1) as 1 | 2,
                      )
                    }
                    className="px-4 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs sm:text-sm font-bold"
                  >
                    رجوع
                  </button>
                )}

                {restoreWarningStep === 1 && (
                  <button
                    type="button"
                    disabled={!warningStep1Ack}
                    onClick={() => {
                      setWarningStep2Ack(false);
                      setWarningStep2Countdown(5);
                      setRestoreWarningStep(2);
                    }}
                    className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    فهمت المخاطر — متابعة للتحذير 2 من 3
                  </button>
                )}

                {restoreWarningStep === 2 && (
                  <button
                    type="button"
                    disabled={!warningStep2Ack || warningStep2Countdown > 0}
                    onClick={() => {
                      setWarningStep3Phrase("");
                      setRestoreWarningStep(3);
                    }}
                    className="px-5 py-2.5 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs sm:text-sm font-bold disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {warningStep2Countdown > 0
                      ? `انتظر (${warningStep2Countdown}) ث...`
                      : "متابعة للتأكيد النهائي 3 من 3"}
                  </button>
                )}

                {restoreWarningStep === 3 && (
                  <button
                    type="button"
                    disabled={
                      warningStep3Phrase.trim() !== FINAL_RESTORE_CONFIRM_PHRASE
                    }
                    onClick={handleExecuteRestore}
                    className="px-5 py-2.5 rounded-xl bg-red-800 hover:bg-red-950 text-white text-xs sm:text-sm font-black shadow-md disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    تأكيد نهائي: بدء استعادة البيانات الآن
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FullOfficeBackupPanel;
