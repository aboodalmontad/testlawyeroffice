import * as React from "react";
import {
  Upload,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Image as ImageIcon,
  Sparkles,
} from "lucide-react";
import Logo from "./Logo";
import {
  SiteLogoConfig,
  deleteLandingScreenshotFile,
  fetchSiteLogo,
  resetSiteLogo,
  saveSiteLogo,
  uploadSiteLogo,
} from "../utils/landingConfig";
import { useFeedback } from "../context/FeedbackContext";

const AdminSiteLogoCard: React.FC = () => {
  const { showFeedback, confirm } = useFeedback();
  const [logoConfig, setLogoConfig] = React.useState<SiteLogoConfig | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [uploading, setUploading] = React.useState(false);
  const [resetting, setResetting] = React.useState(false);
  const [statusMessage, setStatusMessage] = React.useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    let active = true;
    fetchSiteLogo()
      .then((cfg) => {
        if (active) setLogoConfig(cfg);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploading(true);
    setStatusMessage(null);
    const previousStoragePath = logoConfig?.storage_path;

    try {
      const uploaded = await uploadSiteLogo(file);
      const nextConfig: SiteLogoConfig = {
        image_url: uploaded.image_url,
        storage_path: uploaded.storage_path,
        updated_at: new Date().toISOString(),
      };
      const saveResult = await saveSiteLogo(nextConfig);

      if (!saveResult.success) {
        await deleteLandingScreenshotFile(uploaded.storage_path);
        throw new Error(saveResult.error || "تعذر حفظ الشعار الجديد في قاعدة البيانات");
      }

      if (previousStoragePath && previousStoragePath !== uploaded.storage_path) {
        await deleteLandingScreenshotFile(previousStoragePath);
      }

      setLogoConfig(nextConfig);
      const msg = "تم رفع الشعار الجديد واعتماده في كافة صفحات الموقع والتطبيق بنجاح.";
      setStatusMessage({ type: "success", text: msg });
      showFeedback(msg, "success");
    } catch (err: any) {
      const msg = err?.message || "حدث خطأ أثناء رفع الشعار.";
      setStatusMessage({ type: "error", text: msg });
      showFeedback(msg, "error");
    } finally {
      setUploading(false);
    }
  };

  const handleResetLogo = () => {
    if (!logoConfig) return;
    confirm({
      title: "استعادة الشعار الافتراضي",
      message:
        "هل تريد إزالة الشعار المخصص واستعادة الشعار الافتراضي الرسمي لتطبيق مكتب المحامي؟",
      confirmText: "نعم، استعادة الافتراضي",
      cancelText: "إلغاء",
      variant: "danger",
      onConfirm: async () => {
        setResetting(true);
        setStatusMessage(null);
        try {
          const result = await resetSiteLogo(logoConfig.storage_path);
          if (!result.success) {
            throw new Error(result.error || "تعذر استعادة الشعار الافتراضي");
          }
          setLogoConfig(null);
          const msg = "تمت استعادة الشعار الافتراضي بنجاح.";
          setStatusMessage({ type: "success", text: msg });
          showFeedback(msg, "success");
        } catch (err: any) {
          const msg = err?.message || "تعذر استعادة الشعار الافتراضي.";
          setStatusMessage({ type: "error", text: msg });
          showFeedback(msg, "error");
        } finally {
          setResetting(false);
        }
      },
    });
  };

  return (
    <div className="bg-white p-5 sm:p-6 rounded-xl shadow border border-slate-200 space-y-5 lg:col-span-2">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
            <ImageIcon className="w-5 h-5 text-[#B8923A]" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              شعار الموقع والتطبيق (Logo)
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              ارفع شعاراً من جهازك ليظهر تلقائياً في الصفحة الرئيسية، دليل الاستخدام، شاشة الدخول، لوحة التطبيق، وأيقونة المتصفح.
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold self-start sm:self-center shrink-0 ${
            logoConfig
              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
              : "bg-slate-100 text-slate-600 border border-slate-200"
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{logoConfig ? "شعار مخصص مفعّل" : "الشعار الافتراضي مفعّل"}</span>
        </span>
      </div>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-xl flex items-center gap-2.5 text-sm font-medium ${
            statusMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
              : "bg-red-50 text-red-800 border border-red-200"
          }`}
        >
          {statusMessage.type === "success" ? (
            <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="w-5 h-5 shrink-0 text-red-600" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
        {/* Live Previews (Light & Dark headers) */}
        <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-3 min-h-[140px]">
            <span className="text-[11px] font-bold text-slate-500">
              معاينة على خلفية فاتحة
            </span>
            {loading ? (
              <Loader2 className="w-8 h-8 text-slate-400 animate-spin" />
            ) : (
              <div className="flex items-center gap-2.5 bg-white px-3.5 py-2.5 rounded-xl border border-slate-200 shadow-sm">
                <Logo className="w-12 h-12 rounded-xl object-contain" />
                <span className="font-bold text-sm text-[#0B192C]">
                  مكتب المحامي
                </span>
              </div>
            )}
          </div>

          <div className="p-4 rounded-xl border border-[#0B192C] bg-[#0B192C] flex flex-col items-center justify-center gap-3 min-h-[140px]">
            <span className="text-[11px] font-bold text-slate-300">
              معاينة على خلفية داكنة
            </span>
            {loading ? (
              <Loader2 className="w-8 h-8 text-slate-400 animate-spin" />
            ) : (
              <div className="flex items-center gap-2.5 bg-white/10 px-3.5 py-2.5 rounded-xl border border-white/15">
                <Logo className="w-12 h-12 rounded-xl object-contain" />
                <span className="font-bold text-sm text-white">
                  مكتب المحامي
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Upload & Reset Actions */}
        <div className="md:col-span-5 flex flex-col gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={handleFileSelected}
            className="hidden"
          />

          <button
            type="button"
            disabled={uploading || resetting}
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-3 bg-[#0B192C] hover:bg-[#132945] text-white font-bold rounded-xl shadow-sm transition-all disabled:opacity-50"
          >
            {uploading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin text-[#DFB968]" />
                <span>جاري رفع واعتماد الشعار...</span>
              </>
            ) : (
              <>
                <Upload className="w-5 h-5 text-[#DFB968]" />
                <span>
                  {logoConfig ? "تغيير الشعار من الجهاز" : "رفع شعار من الجهاز"}
                </span>
              </>
            )}
          </button>

          {logoConfig && (
            <button
              type="button"
              disabled={uploading || resetting}
              onClick={handleResetLogo}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold rounded-xl transition-all disabled:opacity-50"
            >
              {resetting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري الاستعادة...</span>
                </>
              ) : (
                <>
                  <RotateCcw className="w-4 h-4" />
                  <span>استعادة الشعار الافتراضي</span>
                </>
              )}
            </button>
          )}

          <p className="text-[11px] sm:text-xs text-slate-500 leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-100">
            الصيغ المدعومة: PNG، JPG، WebP، GIF (بحد أقصى 5 ميغابايت). يُنصح بصورة مربعة عالية الدقة وبخلفية شفافة لنتائج مثالية.
          </p>
        </div>
      </div>
    </div>
  );
};

export default AdminSiteLogoCard;
