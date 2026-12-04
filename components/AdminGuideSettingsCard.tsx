import * as React from "react";
import {
  DEFAULT_USER_GUIDE_LESSONS,
  GuideLessonOverride,
  UserGuideOverrides,
} from "../data/userGuideData";
import {
  deleteLandingScreenshotFile,
  fetchUserGuideLessons,
  saveUserGuideOverrides,
  uploadLandingScreenshot,
} from "../utils/landingConfig";
import { useFeedback } from "../context/FeedbackContext";
import { ArrowPathIcon, CheckCircleIcon, TrashIcon } from "./icons";
import { BookOpen, Upload, Video } from "lucide-react";

const AdminGuideSettingsCard: React.FC = () => {
  const { showFeedback } = useFeedback();
  const [overrides, setOverrides] = React.useState<UserGuideOverrides>({});
  const [selectedId, setSelectedId] = React.useState<string>(
    DEFAULT_USER_GUIDE_LESSONS[0].id,
  );
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    let mounted = true;
    fetchUserGuideLessons().then(({ overrides: loaded }) => {
      if (!mounted) return;
      setOverrides(loaded || {});
      setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const baseLesson =
    DEFAULT_USER_GUIDE_LESSONS.find((l) => l.id === selectedId) ||
    DEFAULT_USER_GUIDE_LESSONS[0];
  const currentOv = overrides[baseLesson.id] || {};

  const updateField = (patch: Partial<GuideLessonOverride>) => {
    setOverrides((prev) => ({
      ...prev,
      [baseLesson.id]: {
        ...(prev[baseLesson.id] || {}),
        ...patch,
      },
    }));
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const oldPath = currentOv.storage_path;
      const { image_url, storage_path } = await uploadLandingScreenshot(file);
      const nextOverrides: UserGuideOverrides = {
        ...overrides,
        [baseLesson.id]: {
          ...(overrides[baseLesson.id] || {}),
          image_url,
          storage_path,
        },
      };
      setOverrides(nextOverrides);
      const res = await saveUserGuideOverrides(nextOverrides);
      if (oldPath) {
        await deleteLandingScreenshotFile(oldPath);
      }
      if (res.success) {
        showFeedback("تم رفع وحفظ صورة الدرس بنجاح.", "success");
      } else {
        showFeedback(`تم رفع الصورة ولكن تعذر الحفظ: ${res.error}`, "warning");
      }
    } catch (err: any) {
      showFeedback(err?.message || "فشل رفع صورة الدرس.", "error");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleRemoveImage = async () => {
    const oldPath = currentOv.storage_path;
    const nextOverrides: UserGuideOverrides = {
      ...overrides,
      [baseLesson.id]: {
        ...(overrides[baseLesson.id] || {}),
        image_url: "",
        storage_path: "",
      },
    };
    setOverrides(nextOverrides);
    if (oldPath) {
      await deleteLandingScreenshotFile(oldPath);
    }
    const res = await saveUserGuideOverrides(nextOverrides);
    if (res.success) {
      showFeedback("تمت إزالة الصورة المخصصة للدرس.", "success");
    }
  };

  const handleSave = async () => {
    setSaving(true);
    const res = await saveUserGuideOverrides(overrides);
    setSaving(false);
    if (res.success) {
      showFeedback("تم حفظ تعديلات «دليل استخدام مكتب المحامي» بنجاح.", "success");
    } else {
      showFeedback(`تعذر حفظ تعديلات الدليل: ${res.error}`, "error");
    }
  };

  const handleResetLesson = () => {
    setOverrides((prev) => {
      const copy = { ...prev };
      delete copy[baseLesson.id];
      return copy;
    });
    showFeedback(
      "تمت استعادة النصوص الافتراضية لهذا الدرس. اضغط «حفظ تعديلات الدليل» لاعتمادها.",
      "info",
    );
  };

  return (
    <div className="bg-white p-6 rounded-lg shadow space-y-6 lg:col-span-2">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3">
        <div>
          <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#9E7B2F]" />
            <span>إدارة محتوى وصور وفيديو «دليل الاستخدام»</span>
          </h2>
          <p className="text-xs text-gray-500 mt-1">
            عدّل شروحات الدروس أو ارفع لقطات شاشة حقيقية وروابط فيديو تعليمية لكل درس (تظهر فوراً للزوار والمستخدمين دون إعادة بناء الموقع).
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetLesson}
          className="px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg self-start sm:self-auto"
        >
          استعادة نص الدرس الافتراضي
        </button>
      </div>

      {loading ? (
        <div className="text-sm text-gray-500 flex items-center gap-2 py-4">
          <ArrowPathIcon className="w-4 h-4 animate-spin" />
          <span>جاري تحميل إعدادات الدليل...</span>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Lesson Selector */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              اختر الدرس المراد تعديله أو رفع وسائطه
            </label>
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="w-full px-3 py-2.5 text-sm font-semibold border border-slate-300 rounded-xl bg-slate-50 focus:bg-white"
            >
              {DEFAULT_USER_GUIDE_LESSONS.map((lesson) => {
                const ov = overrides[lesson.id];
                const hasImg = Boolean(ov?.image_url);
                const hasVid = Boolean(ov?.video_url);
                return (
                  <option key={lesson.id} value={lesson.id}>
                    {String(lesson.order).padStart(2, "0")}. {lesson.title}{" "}
                    {hasImg ? " [صورة مرفوعة]" : ""}
                    {hasVid ? " [فيديو]" : ""}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Image Upload for Selected Lesson */}
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">
                  لقطة شاشة حقيقية للدرس (اختياري)
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleUploadImage}
                  className="hidden"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B192C] hover:bg-[#132642] text-white text-xs font-bold disabled:opacity-50"
                  >
                    {uploading ? (
                      <ArrowPathIcon className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{uploading ? "جاري الرفع..." : "رفع صورة للدرس"}</span>
                  </button>
                  {currentOv.image_url && (
                    <button
                      type="button"
                      onClick={handleRemoveImage}
                      className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                      title="حذف صورة الدرس"
                    >
                      <TrashIcon className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {currentOv.image_url ? (
                <div className="aspect-[16/9] bg-white rounded-lg border border-slate-200 overflow-hidden">
                  <img
                    src={currentOv.image_url}
                    alt={baseLesson.title}
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : (
                <div className="p-5 rounded-lg border border-dashed border-slate-300 bg-white text-center text-xs text-slate-500">
                  لا توجد صورة مرفوعة لهذا الدرس حالياً.
                </div>
              )}
            </div>

            {/* Video URL & Summary */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5 text-[#9E7B2F]" />
                  <span>رابط الفيديو التعليمي (YouTube / Vimeo / MP4)</span>
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={currentOv.video_url || ""}
                  onChange={(e) => updateField({ video_url: e.target.value })}
                  placeholder="https://www.youtube.com/watch?v=... أو رابط ملف MP4"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  ملخص الدرس (اتركه فارغاً لاستخدام النص الافتراضي)
                </label>
                <textarea
                  rows={2}
                  value={currentOv.summary ?? ""}
                  onChange={(e) => updateField({ summary: e.target.value })}
                  placeholder={baseLesson.summary}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  الشرح المبسط
                </label>
                <textarea
                  rows={3}
                  value={currentOv.overview ?? ""}
                  onChange={(e) => updateField({ overview: e.target.value })}
                  placeholder={baseLesson.overview}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  المثال العملي
                </label>
                <textarea
                  rows={2}
                  value={currentOv.practicalExample ?? ""}
                  onChange={(e) =>
                    updateField({ practicalExample: e.target.value })
                  }
                  placeholder={baseLesson.practicalExample}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white leading-relaxed"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#0B192C] hover:bg-[#132642] text-white text-sm font-bold rounded-xl shadow-sm disabled:opacity-50"
            >
              {saving ? (
                <ArrowPathIcon className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircleIcon className="w-4 h-4 text-[#DFB968]" />
              )}
              <span>{saving ? "جاري الحفظ..." : "حفظ تعديلات الدليل"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminGuideSettingsCard;
