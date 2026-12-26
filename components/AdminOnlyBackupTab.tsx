import * as React from "react";
import {
  ArrowPathIcon,
  ArrowUpTrayIcon,
  CheckCircleIcon,
  CloudArrowDownIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  ServerIcon,
  ShieldCheckIcon,
  XMarkIcon,
} from "./icons";
import {
  ADMIN_BACKUP_SECTIONS,
  AdminBackupExecutionResult,
  AdminBackupProgress,
  AdminBackupSectionKey,
  AdminRestoreMode,
  AdminRestoreProgress,
  AdminRestoreReport,
  createAdminOnlyBackup,
  executeAdminOnlyRestore,
  inspectAdminBackupFile,
  InspectedAdminBackup,
  triggerAdminBackupDownload,
} from "../utils/adminOnlyBackup";
import { formatBytes } from "../utils/fullOfficeBackup";
import { useFeedback } from "../context/FeedbackContext";

interface AdminOnlyBackupTabProps {
  isOnline: boolean;
  isParentBusy: boolean;
  onBusyChange: (busy: boolean) => void;
  onHistoryRefresh: () => Promise<void>;
}

const AdminOnlyBackupTab: React.FC<AdminOnlyBackupTabProps> = ({
  isOnline,
  isParentBusy,
  onBusyChange,
  onHistoryRefresh,
}) => {
  const { showFeedback } = useFeedback();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [isBackupRunning, setIsBackupRunning] = React.useState(false);
  const [backupProgress, setBackupProgress] =
    React.useState<AdminBackupProgress | null>(null);
  const [backupError, setBackupError] = React.useState<string | null>(null);
  const [lastBackupResult, setLastBackupResult] =
    React.useState<AdminBackupExecutionResult | null>(null);

  const [isInspecting, setIsInspecting] = React.useState(false);
  const [inspectError, setInspectError] = React.useState<string | null>(null);
  const [inspected, setInspected] = React.useState<InspectedAdminBackup | null>(
    null,
  );
  const [selectedSections, setSelectedSections] = React.useState<
    Set<AdminBackupSectionKey>
  >(new Set());
  const [restoreMode, setRestoreMode] =
    React.useState<AdminRestoreMode>("skip_existing");
  const [confirmAccepted, setConfirmAccepted] = React.useState(false);

  const [isRestoreRunning, setIsRestoreRunning] = React.useState(false);
  const [restoreProgress, setRestoreProgress] =
    React.useState<AdminRestoreProgress | null>(null);
  const [restoreError, setRestoreError] = React.useState<string | null>(null);
  const [restoreReport, setRestoreReport] =
    React.useState<AdminRestoreReport | null>(null);

  const localBusy = isBackupRunning || isInspecting || isRestoreRunning;
  const isBusy = isParentBusy || localBusy;

  React.useEffect(() => {
    onBusyChange(localBusy);
  }, [localBusy, onBusyChange]);

  const clearInspected = () => {
    setInspected(null);
    setSelectedSections(new Set());
    setConfirmAccepted(false);
    setInspectError(null);
    setRestoreError(null);
    setRestoreMode("skip_existing");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleStartAdminBackup = async () => {
    if (isBusy) return;
    if (!isOnline) {
      const msg =
        "لا يوجد اتصال بالإنترنت. النسخة الاحتياطية لبيانات الإدارة تحتاج اتصالاً بقاعدة بيانات Supabase.";
      setBackupError(msg);
      showFeedback(msg, "warning");
      return;
    }

    setIsBackupRunning(true);
    setBackupError(null);
    setLastBackupResult(null);
    setBackupProgress({
      phase: "fetching",
      phaseLabel: "بدء تجهيز نسخة بيانات الإدارة ولوحة التحكم...",
      percent: 4,
    });

    try {
      const result = await createAdminOnlyBackup((p) => setBackupProgress(p));
      setLastBackupResult(result);
      triggerAdminBackupDownload(result);
      showFeedback(
        `تم إنشاء وتنزيل نسخة بيانات الإدارة فقط بنجاح (${result.fileName}).`,
        "success",
      );
      await onHistoryRefresh();
    } catch (err: any) {
      const msg = String(err?.message || "تعذر إنشاء نسخة بيانات الإدارة.");
      setBackupError(msg);
      showFeedback(`فشل نسخ بيانات الإدارة: ${msg}`, "error");
      await onHistoryRefresh();
    } finally {
      setIsBackupRunning(false);
    }
  };

  const handlePickRestoreFile = () => {
    if (isBusy) return;
    if (!isOnline) {
      showFeedback(
        "لا يوجد اتصال بالإنترنت. استعادة بيانات الإدارة تتطلب اتصالاً بقاعدة بيانات Supabase.",
        "warning",
      );
      return;
    }
    fileInputRef.current?.click();
  };

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsInspecting(true);
    setInspectError(null);
    setRestoreError(null);
    setRestoreReport(null);
    setInspected(null);
    setConfirmAccepted(false);

    try {
      const parsed = await inspectAdminBackupFile(file);
      setInspected(parsed);
      const nonEmptyKeys = ADMIN_BACKUP_SECTIONS.filter(
        (sec) => parsed.counts[sec.key] > 0,
      ).map((sec) => sec.key);
      setSelectedSections(new Set(nonEmptyKeys));
      showFeedback(
        `تم فحص نسخة الإدارة (${parsed.totalRecords} سجل). اختر الأقسام المطلوب استعادتها.`,
        "info",
      );
    } catch (err: any) {
      const msg = String(err?.message || "تعذر قراءة ملف النسخة الإدارية.");
      setInspectError(msg);
      showFeedback(msg, "error");
    } finally {
      setIsInspecting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const toggleSection = (key: AdminBackupSectionKey) => {
    setConfirmAccepted(false);
    setSelectedSections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const canRunRestore = Boolean(
    inspected &&
      inspected.errors.length === 0 &&
      selectedSections.size > 0 &&
      confirmAccepted &&
      !isBusy &&
      isOnline,
  );

  const handleExecuteAdminRestore = async () => {
    if (!inspected || !canRunRestore) return;

    setIsRestoreRunning(true);
    setRestoreError(null);
    setRestoreReport(null);
    setRestoreProgress({
      phaseLabel: "بدء استعادة بيانات الإدارة المحددة...",
      percent: 4,
      recordsProcessed: 0,
    });

    try {
      const report = await executeAdminOnlyRestore({
        inspected,
        selectedSections: Array.from(selectedSections),
        mode: restoreMode,
        onProgress: (p) => setRestoreProgress(p),
      });
      setRestoreReport(report);
      clearInspected();

      if (report.finalStatus === "success") {
        showFeedback(
          `اكتملت استعادة بيانات الإدارة بنجاح (${report.totalRestored} سجل).`,
          "success",
        );
      } else if (report.finalStatus === "partial") {
        showFeedback(
          "اكتملت استعادة بيانات الإدارة بشكل جزئي. راجع التفاصيل أدناه.",
          "warning",
        );
      } else {
        showFeedback("فشلت استعادة بيانات الإدارة.", "error");
      }

      await onHistoryRefresh();
    } catch (err: any) {
      const msg = String(err?.message || "حدث خطأ أثناء استعادة بيانات الإدارة.");
      setRestoreError(msg);
      showFeedback(`فشل الاستعادة: ${msg}`, "error");
      await onHistoryRefresh();
    } finally {
      setIsRestoreRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Main Card */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-start gap-3">
            <div className="w-12 h-12 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
              <ServerIcon className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-800">
                النسخ الاحتياطي والاستعادة لبيانات الإدارة فقط
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                نظام مستقل لحفظ واستعادة كل ما يتعلق بلوحة التحكم والإدارة فقط
                (حسابات المستخدمين والاشتراكات، المساعدين، مالية الموقع، إعدادات
                المنصة والشعار والدليل، السياسات والاتفاقيات القانونية وموافقاتها،
                وسجلات النظام) دون تضمين بيانات القضايا والموكلين الخاصة بالمكاتب.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleStartAdminBackup}
              disabled={isBusy || !isOnline}
              className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-sm transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isBackupRunning ? (
                <ArrowPathIcon className="w-5 h-5 animate-spin" />
              ) : (
                <CloudArrowDownIcon className="w-5 h-5" />
              )}
              <span>
                {isBackupRunning
                  ? "جاري إنشاء نسخة الإدارة..."
                  : "نسخة احتياطية لبيانات الإدارة فقط"}
              </span>
            </button>

            <button
              type="button"
              onClick={handlePickRestoreFile}
              disabled={isBusy || !isOnline}
              className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold text-sm shadow-sm transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isInspecting ? (
                <ArrowPathIcon className="w-5 h-5 animate-spin text-indigo-600" />
              ) : (
                <ArrowUpTrayIcon className="w-5 h-5 text-indigo-600" />
              )}
              <span>
                {isInspecting
                  ? "جاري فحص الملف..."
                  : "استعادة بيانات الإدارة (.json)"}
              </span>
            </button>
          </div>
        </div>

        {/* Scope Notes */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5 text-xs text-slate-700 leading-relaxed">
            <div className="flex items-center gap-2 font-bold text-slate-800 text-sm mb-1">
              <ShieldCheckIcon className="w-4 h-4 text-indigo-600" />
              <span>نطاق بيانات الإدارة المشمولة</span>
            </div>
            <p>• حسابات المستخدمين والمكاتب واشتراكاتهم وصلاحياتهم (<span className="font-mono">profiles</span> و <span className="font-mono">assistants</span>).</p>
            <p>• المالية العامة للموقع (<span className="font-mono">site_finances</span>) وسجل النشاطات (<span className="font-mono">audit_logs</span>).</p>
            <p>• إعدادات الموقع: الشعار، الباقات، التواصل، لقطات الشاشة، ودليل الاستخدام (<span className="font-mono">system_settings</span>).</p>
            <p>• السياسات والاتفاقيات القانونية وموافقات المستخدمين ونغمة التنبيهات.</p>
          </div>

          <div className="bg-indigo-50/60 border border-indigo-100 rounded-xl p-4 space-y-1.5 text-xs text-indigo-950 leading-relaxed">
            <div className="flex items-center gap-2 font-bold text-indigo-950 text-sm mb-1">
              <InformationCircleIcon className="w-4 h-4 text-indigo-600" />
              <span>فصل تام عن بيانات المكاتب</span>
            </div>
            <p>• لا تشمل هذه النسخة قضايا أو موكلي أو جلسات أو فواتير أو مستندات المكاتب.</p>
            <p>• خفيفة وسريعة ويمكن استعادتها جزئياً باختيار الأقسام الإدارية المطلوبة فقط.</p>
            <p>• متوافقة أيضاً مع ملفات «نسخة الإدارة» السابقة بصيغة JSON.</p>
          </div>
        </div>

        {/* Live Admin Backup Progress */}
        {isBackupRunning && backupProgress && (
          <div className="bg-indigo-50/50 border border-indigo-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-sm font-bold text-indigo-950">
              <div className="flex items-center gap-2">
                <ArrowPathIcon className="w-4 h-4 animate-spin text-indigo-600" />
                <span>{backupProgress.phaseLabel}</span>
                {backupProgress.detail && (
                  <span className="text-xs font-mono text-indigo-700">
                    ({backupProgress.detail})
                  </span>
                )}
              </div>
              <span className="font-black text-indigo-700">
                {backupProgress.percent}%
              </span>
            </div>
            <div className="w-full h-2.5 bg-indigo-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-indigo-600 rounded-full transition-all duration-300"
                style={{ width: `${Math.max(4, backupProgress.percent)}%` }}
              />
            </div>
          </div>
        )}

        {/* Live Admin Restore Progress */}
        {isRestoreRunning && restoreProgress && (
          <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-sm font-bold text-emerald-950">
              <div className="flex items-center gap-2">
                <ArrowPathIcon className="w-4 h-4 animate-spin text-emerald-600" />
                <span>{restoreProgress.phaseLabel}</span>
              </div>
              <span className="font-black text-emerald-700">
                {restoreProgress.percent}%
              </span>
            </div>
            <div className="w-full h-2.5 bg-emerald-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                style={{ width: `${Math.max(4, restoreProgress.percent)}%` }}
              />
            </div>
          </div>
        )}

        {/* Errors */}
        {backupError && !isBackupRunning && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3 text-sm text-red-800">
            <ExclamationCircleIcon className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">فشل إنشاء نسخة الإدارة</div>
              <p className="text-xs mt-0.5">{backupError}</p>
            </div>
          </div>
        )}

        {inspectError && !isInspecting && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3 text-sm text-red-800">
            <ExclamationCircleIcon className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">تعذر قراءة ملف نسخة الإدارة</div>
              <p className="text-xs mt-0.5">{inspectError}</p>
            </div>
          </div>
        )}

        {restoreError && !isRestoreRunning && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3 text-sm text-red-800">
            <ExclamationCircleIcon className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">فشل استعادة بيانات الإدارة</div>
              <p className="text-xs mt-0.5">{restoreError}</p>
            </div>
          </div>
        )}
      </div>

      {/* Admin Backup Result Summary */}
      {lastBackupResult && !isBackupRunning && (
        <div className="bg-white rounded-2xl border border-emerald-200 shadow-sm p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="flex items-start gap-3">
              <CheckCircleIcon className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  تم إنشاء نسخة بيانات الإدارة فقط بنجاح
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  الملف:{" "}
                  <span className="font-mono font-bold" dir="ltr">
                    {lastBackupResult.fileName}
                  </span>{" "}
                  · الحجم: <b>{formatBytes(lastBackupResult.sizeBytes)}</b> · إجمالي السجلات:{" "}
                  <b>{lastBackupResult.payload.summary.total_records.toLocaleString("en-US")}</b>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => triggerAdminBackupDownload(lastBackupResult)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm shrink-0"
            >
              <CloudArrowDownIcon className="w-4 h-4" />
              <span>إعادة تنزيل ملف نسخة الإدارة</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {ADMIN_BACKUP_SECTIONS.map((sec) => (
              <div
                key={sec.key}
                className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-800 truncate">
                    {sec.label}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {sec.source === "supabase" ? "قاعدة البيانات السحابية" : "تخزين الإدارة"}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-mono text-xs font-black text-indigo-700 shrink-0">
                  {lastBackupResult.payload.summary.counts[sec.key]}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Inspect & Selective Admin Restore Card */}
      {inspected && !isRestoreRunning && (
        <div className="bg-white rounded-2xl border border-indigo-200 shadow-sm p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="space-y-1">
              <h3 className="text-lg font-bold text-slate-800">
                معاينة واستعادة نسخة بيانات الإدارة
              </h3>
              <p className="text-xs text-slate-600">
                الملف:{" "}
                <span className="font-mono font-bold" dir="ltr">
                  {inspected.fileName}
                </span>{" "}
                · الحجم: <b>{formatBytes(inspected.fileSizeBytes)}</b> · المُنشئ:{" "}
                <b>{inspected.createdByName}</b> · إجمالي السجلات:{" "}
                <b>{inspected.totalRecords}</b>
              </p>
            </div>
            <button
              type="button"
              onClick={clearInspected}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 shrink-0"
            >
              <XMarkIcon className="w-4 h-4" />
              <span>إلغاء الملف</span>
            </button>
          </div>

          {inspected.warnings.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 space-y-1">
              {inspected.warnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}

          {/* Mode Selection */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label
              className={`cursor-pointer rounded-xl border p-4 transition-all ${
                restoreMode === "skip_existing"
                  ? "border-indigo-500 bg-indigo-50/50"
                  : "border-slate-200 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="admin_restore_mode"
                  checked={restoreMode === "skip_existing"}
                  onChange={() => {
                    setRestoreMode("skip_existing");
                    setConfirmAccepted(false);
                  }}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-bold text-slate-800">
                    إدراج السجلات الناقصة فقط (آمن)
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    يضيف العناصر غير الموجودة حالياً دون تعديل أو استبدال بيانات
                    الإدارة الحالية.
                  </p>
                </div>
              </div>
            </label>

            <label
              className={`cursor-pointer rounded-xl border p-4 transition-all ${
                restoreMode === "overwrite_upsert"
                  ? "border-amber-500 bg-amber-50/60"
                  : "border-slate-200 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="admin_restore_mode"
                  checked={restoreMode === "overwrite_upsert"}
                  onChange={() => {
                    setRestoreMode("overwrite_upsert");
                    setConfirmAccepted(false);
                  }}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-bold text-slate-800">
                    تحديث واستبدال السجلات المطابقة
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    يحدّث السجلات المطابقة ويدرج الناقص لإرجاع إعدادات الإدارة
                    وحساباتها كما كانت في النسخة.
                  </p>
                </div>
              </div>
            </label>
          </div>

          {/* Section Checkboxes */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-bold text-slate-800">
                اختر أقسام الإدارة المطلوب استعادتها ({selectedSections.size} /{" "}
                {ADMIN_BACKUP_SECTIONS.length})
              </span>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmAccepted(false);
                    setSelectedSections(
                      new Set(
                        ADMIN_BACKUP_SECTIONS.filter(
                          (s) => inspected.counts[s.key] > 0,
                        ).map((s) => s.key),
                      ),
                    );
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold text-slate-700 hover:bg-slate-100"
                >
                  تحديد المتوفر
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmAccepted(false);
                    setSelectedSections(new Set());
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold text-slate-700 hover:bg-slate-100"
                >
                  إلغاء التحديد
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {ADMIN_BACKUP_SECTIONS.map((sec) => {
                const count = inspected.counts[sec.key];
                const isChecked = selectedSections.has(sec.key);
                return (
                  <label
                    key={sec.key}
                    className={`flex items-center justify-between gap-3 px-4 py-3 cursor-pointer transition-colors ${
                      count === 0
                        ? "opacity-60 bg-slate-50/50 cursor-not-allowed"
                        : isChecked
                          ? "bg-indigo-50/40"
                          : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        disabled={count === 0}
                        checked={isChecked}
                        onChange={() => toggleSection(sec.key)}
                        className="mt-1"
                      />
                      <div>
                        <div className="text-xs sm:text-sm font-bold text-slate-800">
                          {sec.label}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {sec.description}
                        </div>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 font-mono text-xs font-bold text-slate-700 shrink-0">
                      {count} سجل
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <label className="flex items-start gap-3 bg-amber-50 border border-amber-300 rounded-xl p-4 cursor-pointer text-xs text-amber-950">
            <input
              type="checkbox"
              checked={confirmAccepted}
              onChange={(e) => setConfirmAccepted(e.target.checked)}
              className="mt-0.5"
            />
            <span className="leading-relaxed">
              <b>تأكيد استعادة بيانات الإدارة:</b> أوافق على استعادة ({selectedSections.size}) قسم من أقسام لوحة التحكم بنمط{" "}
              <b>
                {restoreMode === "skip_existing"
                  ? "إدراج الناقص فقط"
                  : "تحديث واستبدال المطابق"}
              </b>{" "}
              دون المساس بملفات الموكلين والقضايا الخاصة بالمكاتب.
            </span>
          </label>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleExecuteAdminRestore}
              disabled={!canRunRestore}
              className="flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ArrowUpTrayIcon className="w-5 h-5" />
              <span>تنفيذ استعادة بيانات الإدارة المحددة</span>
            </button>
          </div>
        </div>
      )}

      {/* Admin Post-Restore Report */}
      {restoreReport && !isRestoreRunning && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
            {restoreReport.finalStatus === "success" ? (
              <CheckCircleIcon className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <ExclamationTriangleIcon className="w-7 h-7 text-amber-600 shrink-0 mt-0.5" />
            )}
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                تقرير استعادة بيانات الإدارة —{" "}
                {restoreReport.finalStatus === "success"
                  ? "نجاح كامل"
                  : restoreReport.finalStatus === "partial"
                    ? "نجاح جزئي"
                    : "فشل"}
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                المستعادة: <b className="text-emerald-700">{restoreReport.totalRestored}</b> · المتخطاة:{" "}
                <b>{restoreReport.totalSkipped}</b> · الفاشلة:{" "}
                <b className={restoreReport.totalFailed > 0 ? "text-red-600" : ""}>
                  {restoreReport.totalFailed}
                </b>
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm text-right">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">القسم الإداري</th>
                  <th className="px-4 py-2.5 text-center">المستعادة</th>
                  <th className="px-4 py-2.5 text-center">المتخطاة</th>
                  <th className="px-4 py-2.5 text-center">الفاشلة</th>
                  <th className="px-4 py-2.5 text-center">النتيجة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {restoreReport.sectionResults.map((sec) => (
                  <tr key={sec.key} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-semibold text-slate-800">
                      {sec.label}
                      {sec.error && (
                        <div className="text-[11px] text-red-600 mt-0.5">
                          {sec.error}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-center font-mono font-bold text-emerald-700">
                      {sec.restored}
                    </td>
                    <td className="px-4 py-2.5 text-center font-mono text-slate-600">
                      {sec.skipped}
                    </td>
                    <td className="px-4 py-2.5 text-center font-mono font-bold text-red-600">
                      {sec.failed}
                    </td>
                    <td className="px-4 py-2.5 text-center whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                          sec.status === "success"
                            ? "bg-emerald-100 text-emerald-800"
                            : sec.status === "partial"
                              ? "bg-amber-100 text-amber-800"
                              : sec.status === "skipped_empty"
                                ? "bg-slate-100 text-slate-600"
                                : "bg-red-100 text-red-800"
                        }`}
                      >
                        {sec.status === "success"
                          ? "مكتمل"
                          : sec.status === "partial"
                            ? "جزئي"
                            : sec.status === "skipped_empty"
                              ? "فارغ"
                              : "فشل"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminOnlyBackupTab;
