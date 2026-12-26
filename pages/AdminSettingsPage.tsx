import * as React from "react";
import { useLocalStorage } from "../hooks/useLocalStorage";
import {
  MusicalNoteIcon,
  PlayCircleIcon,
  TrashIcon,
  ArrowUpTrayIcon,
  ServerIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
  ArrowPathIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
} from "../components/icons";
import { defaultUserApprovalSoundBase64 } from "../components/RealtimeNotifier";
import AdminLandingSettingsCard from "../components/AdminLandingSettingsCard";
import AdminGuideSettingsCard from "../components/AdminGuideSettingsCard";
import AdminSiteLogoCard from "../components/AdminSiteLogoCard";
import AdminCloudRetentionCard from "../components/AdminCloudRetentionCard";
import AdminLegalPoliciesPage from "./AdminLegalPoliciesPage";

const USER_APPROVAL_SOUND_KEY = "customUserApprovalSound";

interface AdminSettingsPageProps {
  on_open_config: () => void;
}

const AdminSettingsPage: React.FC<AdminSettingsPageProps> = ({
  on_open_config,
}) => {
  const [activeTab, setActiveTab] = React.useState<"general" | "legal_policies">(
    "general",
  );
  const [customSound, setCustomSound] = useLocalStorage<string | null>(
    USER_APPROVAL_SOUND_KEY,
    null,
  );
  const [feedback, setFeedback] = React.useState<{
    message: string;
    type: "success" | "error" | "info";
  } | null>(null);

  const showFeedback = (
    message: string,
    type: "success" | "error" | "info",
  ) => {
    setFeedback({ message, type });
    if (type !== "info") {
      setTimeout(() => setFeedback(null), 5000);
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("audio/")) {
      showFeedback("الرجاء اختيار ملف صوتي صالح.", "error");
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const base64 = e.target?.result as string;
      setCustomSound(base64);
      showFeedback("تم حفظ صوت التنبيه الجديد بنجاح.", "success");
    };
    reader.onerror = () => {
      showFeedback("فشل في قراءة الملف.", "error");
    };
    reader.readAsDataURL(file);
  };

  const playSound = () => {
    const soundSource = customSound || defaultUserApprovalSoundBase64;

    if (!soundSource) {
      showFeedback(
        "الملف الصوتي المعتمد للتنبيه غير موجود. الرجاء اختيار نغمة جديدة.",
        "error",
      );
      return;
    }

    try {
      const audio = new Audio(soundSource);
      audio.play().catch((e) => {
        console.error("Audio preview playback failed:", e);
        showFeedback(
          "فشل تشغيل الملف الصوتي. قد يكون الملف تالفاً أو غير مدعوم. الرجاء اختيار نغمة تنبيه جديدة.",
          "error",
        );
      });
    } catch (e) {
      console.error("Error creating Audio object for preview:", e);
      showFeedback(
        "حدث خطأ في تهيئة الصوت. الرجاء إعادة تحميل الصفحة أو اختيار نغمة جديدة.",
        "error",
      );
    }
  };

  const resetSound = () => {
    setCustomSound(null);
    showFeedback("تمت استعادة الصوت الافتراضي.", "success");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-3xl font-bold text-gray-800">إعدادات المدير</h1>
      </div>

      {/* Settings Sub-Tabs */}
      <div className="bg-white rounded-2xl border border-slate-200 p-1.5 shadow-sm grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setActiveTab("general")}
          className={`flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl font-bold text-sm transition-all ${
            activeTab === "general"
              ? "bg-blue-600 text-white shadow-sm"
              : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          <Cog6ToothIcon className="w-5 h-5 shrink-0" />
          <span>الإعدادات العامة وإعدادات الموقع</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("legal_policies")}
          className={`flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl font-bold text-sm transition-all ${
            activeTab === "legal_policies"
              ? "bg-blue-600 text-white shadow-sm"
              : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          <DocumentTextIcon className="w-5 h-5 shrink-0" />
          <span>السياسات والاتفاقيات القانونية</span>
        </button>
      </div>

      {activeTab === "legal_policies" ? (
        <AdminLegalPoliciesPage />
      ) : (
        <div className="space-y-8">

      {feedback && (
        <div
          className={`p-4 rounded-lg flex items-center gap-3 ${
            feedback.type === "success"
              ? "bg-green-100 text-green-800"
              : feedback.type === "error"
                ? "bg-red-100 text-red-800"
                : "bg-blue-100 text-blue-800"
          }`}
        >
          {feedback.type === "success" && (
            <CheckCircleIcon className="w-5 h-5" />
          )}
          {feedback.type === "error" && (
            <ExclamationTriangleIcon className="w-5 h-5" />
          )}
          {feedback.type === "info" && (
            <ArrowPathIcon className="w-5 h-5 animate-spin" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Database Setup Wizard */}
          <div className="bg-white p-6 rounded-lg shadow space-y-6">
            <h2 className="text-xl font-bold text-gray-800 border-b pb-3 flex items-center gap-3">
              <ServerIcon className="w-6 h-6 text-gray-600" />
              <span>تكوين النظام</span>
            </h2>
            <div className="p-4 bg-gray-50 border rounded-lg">
              <h3 className="font-semibold text-lg text-gray-800">
                معالج إعداد قاعدة البيانات
              </h3>
              <p className="text-sm text-gray-600 mt-1">
                استخدم هذه الأداة لإعداد جداول قاعدة البيانات، وتكوين صلاحيات
                التخزين، وإصلاح مشاكل المزامنة.
              </p>
              <div className="mt-4">
                <button
                  onClick={on_open_config}
                  className="flex items-center gap-2 px-4 py-2 bg-gray-600 text-white font-semibold rounded-lg hover:bg-gray-700 transition-colors w-full justify-center"
                >
                  <ServerIcon className="w-5 h-5" />
                  <span>فتح معالج الإعداد</span>
                </button>
              </div>
            </div>
          </div>

          {/* Sound Settings */}
          <div className="bg-white p-6 rounded-lg shadow space-y-6">
            <h2 className="text-xl font-bold text-gray-800 border-b pb-3 flex items-center gap-3">
              <MusicalNoteIcon className="w-6 h-6 text-purple-600" />
              <span>تخصيص صوت التنبيهات</span>
            </h2>

            <div className="p-4 bg-purple-50 border border-purple-100 rounded-lg">
              <h3 className="font-semibold text-lg text-purple-900">
                تنبيه تسجيل مستخدم جديد
              </h3>
              <p className="text-sm text-purple-700 mt-1 mb-4">
                اختر ملفًا صوتيًا ليتم تشغيله عند انضمام مستخدم جديد.
              </p>

              <div className="flex flex-col gap-3">
                <label className="flex items-center gap-2 px-4 py-2 bg-purple-600 text-white font-semibold rounded-lg hover:bg-purple-700 transition-colors cursor-pointer w-full justify-center">
                  <ArrowUpTrayIcon className="w-5 h-5" />
                  <span>اختر نغمة مخصصة...</span>
                  <input
                    type="file"
                    id="sound-upload"
                    accept="audio/*"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                </label>

                <div className="flex gap-2">
                  <button
                    onClick={playSound}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-white border border-purple-300 text-purple-700 font-semibold rounded-lg hover:bg-purple-50 transition-colors"
                  >
                    <PlayCircleIcon className="w-5 h-5" />
                    <span>تجربة</span>
                  </button>
                  {customSound && (
                    <button
                      onClick={resetSound}
                      className="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-red-100 text-red-700 font-semibold rounded-lg hover:bg-red-200 transition-colors"
                    >
                      <TrashIcon className="w-5 h-5" />
                      <span>حذف</span>
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs text-center mt-3 text-purple-600">
                {customSound
                  ? "تم تعيين نغمة مخصصة."
                  : "يتم استخدام النغمة الافتراضية."}
              </p>
            </div>
          </div>

        {/* Cloud Document Retention Settings */}
        <AdminCloudRetentionCard />

        {/* Site Logo Branding Settings */}
        <AdminSiteLogoCard />

        {/* Landing Page Packages & Links Settings */}
        <AdminLandingSettingsCard />

        {/* User Guide Content & Media Settings */}
        <AdminGuideSettingsCard />
      </div>
        </div>
      )}
    </div>
  );
};

export default AdminSettingsPage;
