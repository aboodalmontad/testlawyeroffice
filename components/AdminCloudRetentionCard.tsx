import * as React from "react";
import {
  Cloud,
  Trash2,
  Save,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Clock,
  ShieldCheck,
} from "lucide-react";
import {
  CloudDocumentRetentionSettings,
  CloudRetentionCleanupStats,
  DEFAULT_CLOUD_DOCUMENT_RETENTION_DAYS,
  fetchCloudDocumentRetentionSettings,
  fetchCloudDocumentsCleanupStats,
  formatRetentionDaysArabic,
  MAX_CLOUD_DOCUMENT_RETENTION_DAYS,
  MIN_CLOUD_DOCUMENT_RETENTION_DAYS,
  runGlobalExpiredCloudDocumentsCleanup,
  saveCloudDocumentRetentionSettings,
} from "../utils/cloudRetentionSettings";
import { format_date } from "../utils/dateUtils";
import { useFeedback } from "../context/FeedbackContext";
import { useData } from "../context/DataContext";

const PRESET_DAYS = [1, 3, 7, 14, 30, 60, 90];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 ك.ب";
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} ك.ب`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

const AdminCloudRetentionCard: React.FC = () => {
  const { showFeedback, confirm } = useFeedback();
  const { current_user_profile } = useData();

  const [savedSettings, setSavedSettings] =
    React.useState<CloudDocumentRetentionSettings | null>(null);
  const [retentionDaysInput, setRetentionDaysInput] = React.useState<string>(
    String(DEFAULT_CLOUD_DOCUMENT_RETENTION_DAYS),
  );
  const [deleteAfterAllDelivered, setDeleteAfterAllDelivered] =
    React.useState<boolean>(false);

  const [stats, setStats] = React.useState<CloudRetentionCleanupStats | null>(
    null,
  );
  const [loading, setLoading] = React.useState<boolean>(true);
  const [loadingStats, setLoadingStats] = React.useState<boolean>(false);
  const [saving, setSaving] = React.useState<boolean>(false);
  const [cleaning, setCleaning] = React.useState<boolean>(false);

  const [statusMessage, setStatusMessage] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadStats = React.useCallback(async (days: number) => {
    setLoadingStats(true);
    try {
      const result = await fetchCloudDocumentsCleanupStats(days);
      if (result.success && result.stats) {
        setStats(result.stats);
      }
    } finally {
      setLoadingStats(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cfg = await fetchCloudDocumentRetentionSettings(undefined, {
          force: true,
        });
        if (!active) return;
        setSavedSettings(cfg);
        setRetentionDaysInput(String(cfg.retention_days));
        setDeleteAfterAllDelivered(Boolean(cfg.delete_after_all_delivered));
        await loadStats(cfg.retention_days);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadStats]);

  const parsedDays = Number(retentionDaysInput);
  const isValidDays =
    Number.isFinite(parsedDays) &&
    Number.isInteger(parsedDays) &&
    parsedDays >= MIN_CLOUD_DOCUMENT_RETENTION_DAYS &&
    parsedDays <= MAX_CLOUD_DOCUMENT_RETENTION_DAYS;

  const hasChanges =
    savedSettings !== null &&
    (parsedDays !== savedSettings.retention_days ||
      deleteAfterAllDelivered !==
        Boolean(savedSettings.delete_after_all_delivered));

  const handleSave = async () => {
    if (!isValidDays) {
      const msg = `يرجى إدخال عدد أيام صحيح بين ${MIN_CLOUD_DOCUMENT_RETENTION_DAYS} و ${MAX_CLOUD_DOCUMENT_RETENTION_DAYS}.`;
      setStatusMessage({ type: "error", text: msg });
      showFeedback(msg, "error");
      return;
    }

    setSaving(true);
    setStatusMessage(null);
    try {
      const result = await saveCloudDocumentRetentionSettings({
        retentionDays: parsedDays,
        deleteAfterAllDelivered,
        updatedById: current_user_profile?.id || null,
        updatedByName: current_user_profile?.full_name || "المدير",
      });

      if (!result.success || !result.settings) {
        throw new Error(result.error || "تعذر حفظ الإعداد في قاعدة البيانات.");
      }

      setSavedSettings(result.settings);
      setRetentionDaysInput(String(result.settings.retention_days));
      setDeleteAfterAllDelivered(
        Boolean(result.settings.delete_after_all_delivered),
      );
      await loadStats(result.settings.retention_days);

      const msg = `تم حفظ الإعداد بنجاح: سيتم حذف ملفات الوثائق من السحابة بعد مرور ${formatRetentionDaysArabic(result.settings.retention_days)} مع بقاء النسخ المحلية على أجهزة المستخدمين.`;
      setStatusMessage({ type: "success", text: msg });
      showFeedback(msg, "success");
    } catch (err: any) {
      const msg = err?.message || "حدث خطأ أثناء حفظ إعداد مدة الاحتفاظ.";
      setStatusMessage({ type: "error", text: msg });
      showFeedback(msg, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRunCleanupNow = () => {
    const targetDays = savedSettings?.retention_days ?? parsedDays;
    if (!Number.isFinite(targetDays) || targetDays < 1) return;

    const expiredCount = stats?.expiredDocsCount ?? 0;
    confirm({
      title: "حذف الوثائق المنتهية من السحابة",
      message: `سيتم حذف ملفات الوثائق الأقدم من ${formatRetentionDaysArabic(targetDays)} (${expiredCount} وثيقة تقريباً) من التخزين السحابي فقط لتوفير المساحة. لن تُحذف أي سجلات وثائق أو نسخ محفوظة محلياً على أجهزة المستخدمين. هل تريد المتابعة؟`,
      confirmText: "نعم، نفّذ التنظيف الآن",
      cancelText: "إلغاء",
      variant: "danger",
      onConfirm: async () => {
        setCleaning(true);
        setStatusMessage(null);
        try {
          const result = await runGlobalExpiredCloudDocumentsCleanup({
            retentionDays: targetDays,
            updatedById: current_user_profile?.id || null,
            updatedByName: current_user_profile?.full_name || "المدير",
          });

          if (!result.success) {
            throw new Error(result.error || "تعذر تنفيذ التنظيف السحابي.");
          }

          await loadStats(targetDays);

          if (result.deletedCount === 0 && result.failedCount === 0) {
            const msg = `لا توجد وثائق سحابية أقدم من ${formatRetentionDaysArabic(targetDays)} لحذفها حالياً.`;
            setStatusMessage({ type: "success", text: msg });
            showFeedback(msg, "info");
          } else {
            const msg = `تم حذف ${result.deletedCount} ملف سحابي (تحرير ${formatBytes(result.freedBytes)})${result.failedCount > 0 ? ` — تعذر حذف ${result.failedCount} ملف وستتم إعادة المحاولة` : ""}.`;
            setStatusMessage({
              type: result.failedCount > 0 ? "error" : "success",
              text: msg,
            });
            showFeedback(msg, result.failedCount > 0 ? "error" : "success");
          }
        } catch (err: any) {
          const msg = err?.message || "حدث خطأ أثناء التنظيف السحابي.";
          setStatusMessage({ type: "error", text: msg });
          showFeedback(msg, "error");
        } finally {
          setCleaning(false);
        }
      },
    });
  };

  return (
    <div className="bg-white p-6 rounded-lg shadow space-y-6 lg:col-span-2">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3">
        <h2 className="text-xl font-bold text-gray-800 flex items-center gap-3">
          <Cloud className="w-6 h-6 text-sky-600" />
          <span>إدارة الاحتفاظ بالوثائق السحابية</span>
        </h2>
        {savedSettings && !loading && (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-sky-50 text-sky-800 border border-sky-200 w-fit">
            <Clock className="w-3.5 h-3.5" />
            <span>
              المدة المعتمدة حالياً:{" "}
              {formatRetentionDaysArabic(savedSettings.retention_days)}
            </span>
          </span>
        )}
      </div>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-lg flex items-center gap-2.5 text-sm font-medium ${
            statusMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
              : "bg-red-50 text-red-800 border border-red-200"
          }`}
        >
          {statusMessage.type === "success" ? (
            <CheckCircle2 className="w-5 h-5 shrink-0" />
          ) : (
            <AlertCircle className="w-5 h-5 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-slate-500 text-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span>جاري تحميل إعدادات الاحتفاظ بالوثائق...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Controls Column */}
          <div className="lg:col-span-2 space-y-5">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
              <div>
                <label
                  htmlFor="cloud-retention-days"
                  className="block text-sm font-bold text-slate-800 mb-1"
                >
                  عدد الأيام قبل حذف ملف الوثيقة من السحابة تلقائياً
                </label>
                <p className="text-xs text-slate-600 leading-relaxed">
                  عند رفع أي وثيقة من مستخدم داخل مكتب، تُرفع إلى السحابة وتُرسل
                  تلقائياً إلى جميع المستخدمين المخولين في المكتب ليتم تنزيلها
                  على أجهزتهم. بعد مرور عدد الأيام المحدد أدناه، يُحذف الملف من
                  السحابة تلقائياً فقط لتوفير المساحة.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <input
                    id="cloud-retention-days"
                    type="number"
                    min={MIN_CLOUD_DOCUMENT_RETENTION_DAYS}
                    max={MAX_CLOUD_DOCUMENT_RETENTION_DAYS}
                    step={1}
                    value={retentionDaysInput}
                    onChange={(e) => {
                      setRetentionDaysInput(e.target.value);
                      setStatusMessage(null);
                    }}
                    className={`w-28 px-3 py-2 text-center font-black text-lg rounded-lg border outline-none transition-all ${
                      isValidDays
                        ? "border-slate-300 bg-white text-slate-900 focus:ring-2 focus:ring-sky-500"
                        : "border-red-400 bg-red-50 text-red-700 focus:ring-2 focus:ring-red-400"
                    }`}
                  />
                  <span className="text-sm font-bold text-slate-700">
                    يوم (من {MIN_CLOUD_DOCUMENT_RETENTION_DAYS} إلى{" "}
                    {MAX_CLOUD_DOCUMENT_RETENTION_DAYS})
                  </span>
                </div>
              </div>

              {/* Quick Presets */}
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-500">اختيار سريع:</p>
                <div className="flex flex-wrap gap-2">
                  {PRESET_DAYS.map((d) => {
                    const isSelected = parsedDays === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => {
                          setRetentionDaysInput(String(d));
                          setStatusMessage(null);
                          void loadStats(d);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                          isSelected
                            ? "bg-sky-600 text-white border-sky-600 shadow-sm"
                            : "bg-white text-slate-700 border-slate-300 hover:bg-sky-50 hover:border-sky-300"
                        }`}
                      >
                        {formatRetentionDaysArabic(d)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional immediate delete after all delivered */}
              <label className="flex items-start gap-3 pt-3 border-t border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteAfterAllDelivered}
                  onChange={(e) => {
                    setDeleteAfterAllDelivered(e.target.checked);
                    setStatusMessage(null);
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <strong className="block text-slate-900">
                    حذف فوري عند اكتمال التسليم لجميع مستخدمي المكتب
                  </strong>
                  عند التفعيل، يمكن حذف الوثيقة من السحابة فور التأكد من تنزيلها
                  على أجهزة جميع المستخدمين المخولين داخل حساب المكتب حتى قبل
                  انتهاء المدة المحددة.
                </span>
              </label>

              {/* Safety guarantee */}
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  <strong>حماية النسخ المحلية:</strong> عملية الحذف التلقائي أو
                  اليدوي تزيل ملف التخزين السحابي المؤقت فقط، ولا تحذف أبداً سجل
                  الوثيقة أو النسخ المحفوظة محلياً على أجهزة المحامي والمساعدين.
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-500">
                {savedSettings?.updated_at && !savedSettings.is_default ? (
                  <span>
                    آخر حفظ: {format_date(savedSettings.updated_at)}
                    {savedSettings.updated_by_name
                      ? ` بواسطة ${savedSettings.updated_by_name}`
                      : ""}
                  </span>
                ) : (
                  <span>يُستخدم حالياً الإعداد الافتراضي (30 يوماً)</span>
                )}
              </div>

              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !isValidDays || (!hasChanges && !savedSettings?.is_default)}
                className="flex items-center gap-2 px-5 py-2.5 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold text-sm rounded-lg transition-colors shadow-sm"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{saving ? "جاري الحفظ..." : "حفظ المدة والإعدادات"}</span>
              </button>
            </div>
          </div>

          {/* Live Cloud Storage Summary Column */}
          <div className="p-4 bg-sky-50/60 border border-sky-200 rounded-xl flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-sky-950">
                  ملخص الوثائق السحابية الآن
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    void loadStats(
                      isValidDays
                        ? parsedDays
                        : savedSettings?.retention_days ??
                            DEFAULT_CLOUD_DOCUMENT_RETENTION_DAYS,
                    )
                  }
                  disabled={loadingStats}
                  className="p-1.5 text-sky-700 hover:bg-sky-100 rounded-lg transition-colors"
                  title="تحديث الإحصائيات"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${loadingStats ? "animate-spin" : ""}`}
                  />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="bg-white p-3 rounded-lg border border-sky-100">
                  <p className="text-[11px] font-medium text-slate-500">
                    ملفات على السحابة
                  </p>
                  <p className="text-xl font-black text-slate-900">
                    {stats ? stats.activeCloudDocsCount : "-"}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {stats ? formatBytes(stats.activeCloudBytes) : "-"}
                  </p>
                </div>

                <div className="bg-white p-3 rounded-lg border border-amber-200">
                  <p className="text-[11px] font-medium text-amber-700">
                    تجاوزت المدة
                  </p>
                  <p className="text-xl font-black text-amber-700">
                    {stats ? stats.expiredDocsCount : "-"}
                  </p>
                  <p className="text-[11px] text-amber-600 mt-0.5">
                    {stats ? formatBytes(stats.expiredBytes) : "-"}
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-sky-900/80 leading-relaxed">
                تعرض خانة «تجاوزت المدة» عدد الملفات السحابية الأقدم من{" "}
                <strong>
                  {formatRetentionDaysArabic(
                    isValidDays
                      ? parsedDays
                      : savedSettings?.retention_days ??
                          DEFAULT_CLOUD_DOCUMENT_RETENTION_DAYS,
                  )}
                </strong>
                .
              </p>
            </div>

            <button
              type="button"
              onClick={handleRunCleanupNow}
              disabled={
                cleaning ||
                loadingStats ||
                !stats ||
                stats.expiredDocsCount === 0 ||
                Boolean(hasChanges)
              }
              title={
                hasChanges
                  ? "يرجى حفظ التعديلات أولاً قبل تنفيذ التنظيف"
                  : "حذف ملفات الوثائق المنتهية من التخزين السحابي فقط"
              }
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold text-xs rounded-lg transition-colors"
            >
              {cleaning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
              <span>
                {cleaning
                  ? "جاري تنظيف السحابة..."
                  : hasChanges
                    ? "احفظ المدة أولاً للتنظيف"
                    : "حذف الوثائق المنتهية من السحابة الآن"}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminCloudRetentionCard;
