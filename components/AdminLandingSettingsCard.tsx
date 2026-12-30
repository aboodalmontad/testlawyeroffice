import * as React from "react";
import {
  DEFAULT_LANDING_CONTACT,
  DEFAULT_SUBSCRIPTION_PACKAGES,
  deleteLandingScreenshotFile,
  fetchLandingConfig,
  LandingContactConfig,
  LandingScreenshot,
  saveLandingConfig,
  SubscriptionPackage,
  uploadLandingScreenshot,
} from "../utils/landingConfig";
import { useFeedback } from "../context/FeedbackContext";
import { CheckCircleIcon, PlusIcon, TrashIcon, ArrowPathIcon } from "./icons";
import { ArrowDown, ArrowUp, Image as ImageIcon, Upload } from "lucide-react";

const AdminLandingSettingsCard: React.FC = () => {
  const { showFeedback } = useFeedback();
  const [packages, setPackages] = React.useState<SubscriptionPackage[]>(
    DEFAULT_SUBSCRIPTION_PACKAGES,
  );
  const [contact, setContact] = React.useState<LandingContactConfig>(
    DEFAULT_LANDING_CONTACT,
  );
  const [screenshots, setScreenshots] = React.useState<LandingScreenshot[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [uploadingImages, setUploadingImages] = React.useState(false);
  const [pendingDeleteId, setPendingDeleteId] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    let mounted = true;
    fetchLandingConfig().then((cfg) => {
      if (!mounted) return;
      setPackages(cfg.packages);
      setContact(cfg.contact);
      setScreenshots(cfg.screenshots || []);
      setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const updatePkg = (
    index: number,
    patch: Partial<SubscriptionPackage>,
  ) => {
    setPackages((prev) =>
      prev.map((p, idx) => (idx === index ? { ...p, ...patch } : p)),
    );
  };

  const handleAddPackage = () => {
    setPackages((prev) => [
      ...prev,
      {
        id: `pkg-${Date.now()}`,
        name: "باقة جديدة",
        tagline: "وصف مختصر للباقة",
        price_label: "تواصل معنا لمعرفة الباقات",
        billing_note: "تُفعّل عبر الإدارة",
        highlighted: false,
        cta_type: "whatsapp",
        cta_label: "تواصل للاشتراك",
        features: ["إدارة الموكلين والقضايا", "متابعة الجلسات والتقويم"],
      },
    ]);
  };

  const handleRemovePackage = (index: number) => {
    if (packages.length <= 1) {
      showFeedback("يجب الإبقاء على باقة واحدة على الأقل.", "warning");
      return;
    }
    setPackages((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setUploadingImages(true);
    const newlyUploaded: LandingScreenshot[] = [];
    const errors: string[] = [];
    const existingHeroCount = screenshots.filter((s) => s.show_in_hero).length;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const { image_url, storage_path } = await uploadLandingScreenshot(file);
        const cleanTitle =
          file.name.replace(/\.[^/.]+$/, "").replace(/[-_]+/g, " ").trim() ||
          "لقطة من التطبيق";
        newlyUploaded.push({
          id: `scr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: cleanTitle,
          subtitle: "صورة حقيقية من واجهة تطبيق مكتب المحامي",
          module_label: "واجهة التطبيق",
          image_url,
          storage_path,
          show_in_hero: existingHeroCount + newlyUploaded.length < 4,
        });
      } catch (err: any) {
        errors.push(`${file.name}: ${err?.message || "فشل الرفع"}`);
      }
    }

    if (newlyUploaded.length > 0) {
      const nextScreenshots = [...screenshots, ...newlyUploaded];
      setScreenshots(nextScreenshots);
      const saveRes = await saveLandingConfig(packages, contact, nextScreenshots);
      if (saveRes.success) {
        showFeedback(
          `تم رفع وحفظ ${newlyUploaded.length} ${newlyUploaded.length === 1 ? "صورة" : "صور"} بنجاح وستظهر في الصفحة الرئيسية.`,
          "success",
        );
      } else {
        showFeedback(
          `تم رفع الصور ولكن تعذر حفظ القائمة: ${saveRes.error}`,
          "warning",
        );
      }
    }

    if (errors.length > 0) {
      showFeedback(errors.join(" | "), "error");
    }

    setUploadingImages(false);
    e.target.value = "";
  };

  const updateScreenshot = (
    id: string,
    patch: Partial<LandingScreenshot>,
  ) => {
    setScreenshots((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const moveScreenshot = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= screenshots.length) return;
    setScreenshots((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const confirmDeleteScreenshot = async (item: LandingScreenshot) => {
    setPendingDeleteId(null);
    const nextScreenshots = screenshots.filter((s) => s.id !== item.id);
    setScreenshots(nextScreenshots);
    await deleteLandingScreenshotFile(item.storage_path);
    const res = await saveLandingConfig(packages, contact, nextScreenshots);
    if (res.success) {
      showFeedback("تم حذف الصورة من الصفحة الرئيسية والتخزين السحابي.", "success");
    } else {
      showFeedback(`تمت إزالة الصورة محلياً ولكن تعذر تحديث الإعدادات: ${res.error}`, "warning");
    }
  };

  const handleSave = async () => {
    setSaving(true);
    const res = await saveLandingConfig(packages, contact, screenshots);
    setSaving(false);
    if (res.success) {
      showFeedback("تم حفظ إعدادات الباقات والصور وروابط الصفحة الرئيسية بنجاح.", "success");
    } else {
      showFeedback(`تعذر الحفظ: ${res.error}`, "error");
    }
  };

  const handleResetDefaults = () => {
    setPackages(DEFAULT_SUBSCRIPTION_PACKAGES);
    setContact(DEFAULT_LANDING_CONTACT);
    showFeedback("تمت استعادة القيم الافتراضية للباقات والتواصل (مع الإبقاء على الصور المرفوعة). اضغط حفظ لاعتمادها.", "info");
  };

  return (
    <div className="bg-white p-6 rounded-lg shadow space-y-8 lg:col-span-2">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3">
        <div>
          <h2 className="text-xl font-bold text-gray-800">
            إدارة باقات الاشتراك وصور وروابط الصفحة الرئيسية
          </h2>
          <p className="text-xs text-gray-500 mt-1">
            تُحفظ التعديلات في السحابة وتنعكس مباشرة على صفحة الهبوط للزوار (الصور، الباقات، ووسائل التواصل).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleAddPackage}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
          >
            <PlusIcon className="w-4 h-4" />
            <span>إضافة باقة</span>
          </button>
          <button
            type="button"
            onClick={handleResetDefaults}
            className="px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg"
          >
            استعادة الافتراضي
          </button>
        </div>
      </div>

      {loading ? (
        <div className="text-sm text-gray-500 flex items-center gap-2 py-4">
          <ArrowPathIcon className="w-4 h-4 animate-spin" />
          <span>جاري تحميل الإعدادات...</span>
        </div>
      ) : (
        <>
          {/* Real Screenshots Upload & Management Section */}
          <div className="p-4 sm:p-5 rounded-xl border border-blue-200/80 bg-blue-50/40 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ImageIcon className="w-5 h-5 text-blue-700" />
                  <span>صور حقيقية لواجهة التطبيق (من جهازك)</span>
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  ارفع لقطات شاشة حقيقية من التطبيق ليتم عرضها للزوار في القسم الرئيسي ومعرض الصور مع إمكانية التكبير. (PNG, JPG, WebP حتى 8 ميغابايت للصورة)
                </p>
              </div>
              <div className="shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  onChange={handleUploadFiles}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingImages}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl shadow-sm disabled:opacity-50"
                >
                  {uploadingImages ? (
                    <ArrowPathIcon className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  <span>{uploadingImages ? "جاري رفع الصور..." : "رفع صور من الجهاز"}</span>
                </button>
              </div>
            </div>

            {screenshots.length === 0 ? (
              <div className="bg-white border border-dashed border-slate-300 rounded-xl p-6 text-center text-xs text-slate-500">
                لم يتم رفع صور حقيقية بعد. حالياً تعرض الصفحة الرئيسية معاينات تفاعلية افتراضية، وبمجرد رفع أي صورة من جهازك ستظهر مكانها مباشرة.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {screenshots.map((shot, idx) => (
                  <div
                    key={shot.id}
                    className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm flex flex-col gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <a
                        href={shot.image_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-28 h-20 rounded-lg border border-slate-200 bg-slate-100 overflow-hidden shrink-0 block"
                        title="فتح الصورة بحجمها الكامل"
                      >
                        <img
                          src={shot.image_url}
                          alt={shot.title}
                          className="w-full h-full object-contain"
                        />
                      </a>
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-500">
                            صورة #{idx + 1}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => moveScreenshot(idx, -1)}
                              disabled={idx === 0}
                              className="p-1 text-slate-500 hover:bg-slate-100 rounded disabled:opacity-30"
                              title="تقديم"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveScreenshot(idx, 1)}
                              disabled={idx === screenshots.length - 1}
                              className="p-1 text-slate-500 hover:bg-slate-100 rounded disabled:opacity-30"
                              title="تأخير"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            {pendingDeleteId === shot.id ? (
                              <div className="flex items-center gap-1 bg-red-50 border border-red-200 rounded px-1.5 py-0.5">
                                <button
                                  type="button"
                                  onClick={() => confirmDeleteScreenshot(shot)}
                                  className="text-[11px] font-bold text-red-700 hover:underline"
                                >
                                  تأكيد الحذف
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteId(null)}
                                  className="text-[11px] text-slate-600 hover:underline"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setPendingDeleteId(shot.id)}
                                className="p-1 text-red-500 hover:bg-red-50 rounded"
                                title="حذف الصورة"
                              >
                                <TrashIcon className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>

                        <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={shot.show_in_hero}
                            onChange={(e) =>
                              updateScreenshot(shot.id, {
                                show_in_hero: e.target.checked,
                              })
                            }
                            className="rounded"
                          />
                          <span>عرض في الواجهة الرئيسية (أعلى الصفحة)</span>
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          اسم التبويب / القسم
                        </label>
                        <input
                          type="text"
                          value={shot.module_label}
                          onChange={(e) =>
                            updateScreenshot(shot.id, {
                              module_label: e.target.value,
                            })
                          }
                          placeholder="مثال: شاشة المفكرة"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          عنوان الصورة
                        </label>
                        <input
                          type="text"
                          value={shot.title}
                          onChange={(e) =>
                            updateScreenshot(shot.id, { title: e.target.value })
                          }
                          placeholder="مثال: جدول الجلسات اليومي"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        وصف مختصر يظهر تحت العنوان
                      </label>
                      <input
                        type="text"
                        value={shot.subtitle}
                        onChange={(e) =>
                          updateScreenshot(shot.id, { subtitle: e.target.value })
                        }
                        placeholder="وصف يوضح وظيفة هذه الشاشة..."
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {packages.map((pkg, idx) => (
              <div
                key={pkg.id}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-500">
                    باقة #{idx + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pkg.highlighted}
                        onChange={(e) =>
                          updatePkg(idx, { highlighted: e.target.checked })
                        }
                        className="rounded"
                      />
                      <span>مميزة</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => handleRemovePackage(idx)}
                      className="p-1 text-red-500 hover:bg-red-50 rounded"
                      title="حذف الباقة"
                    >
                      <TrashIcon className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    اسم الباقة
                  </label>
                  <input
                    type="text"
                    value={pkg.name}
                    onChange={(e) => updatePkg(idx, { name: e.target.value })}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    السعر أو عبارة الباقة
                  </label>
                  <input
                    type="text"
                    value={pkg.price_label}
                    onChange={(e) =>
                      updatePkg(idx, { price_label: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    الوصف المختصر
                  </label>
                  <input
                    type="text"
                    value={pkg.tagline}
                    onChange={(e) =>
                      updatePkg(idx, { tagline: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    ملاحظة التفعيل / الفوترة
                  </label>
                  <input
                    type="text"
                    value={pkg.billing_note}
                    onChange={(e) =>
                      updatePkg(idx, { billing_note: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      نص الزر
                    </label>
                    <input
                      type="text"
                      value={pkg.cta_label}
                      onChange={(e) =>
                        updatePkg(idx, { cta_label: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      إجراء الزر
                    </label>
                    <select
                      value={pkg.cta_type}
                      onChange={(e) =>
                        updatePkg(idx, {
                          cta_type: e.target.value as "signup" | "whatsapp",
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="signup">التسجيل / تجربة</option>
                      <option value="whatsapp">تواصل واتساب</option>
                    </select>
                  </div>
                </div>

                {pkg.id === "law-office-team" && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      الحد الافتراضي لعدد الحسابات (شامل المحامي الرئيسي)
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={200}
                      value={pkg.default_account_limit || 5}
                      onChange={(e) =>
                        updatePkg(idx, {
                          default_account_limit: Math.max(
                            2,
                            parseInt(e.target.value, 10) || 5,
                          ),
                          supports_assistants: true,
                        })
                      }
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    المزايا (كل سطر ميزة)
                  </label>
                  <textarea
                    rows={4}
                    value={pkg.features.join("\n")}
                    onChange={(e) =>
                      updatePkg(idx, {
                        features: e.target.value
                          .split("\n")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white leading-relaxed"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                رقم واتساب الدعم والاشتراك
              </label>
              <input
                type="text"
                dir="ltr"
                value={contact.whatsapp_number}
                onChange={(e) =>
                  setContact((prev) => ({
                    ...prev,
                    whatsapp_number: e.target.value,
                  }))
                }
                placeholder="963958932922"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                رابط صفحة فيسبوك الرسمية (اختياري)
              </label>
              <input
                type="url"
                dir="ltr"
                value={contact.facebook_url}
                onChange={(e) =>
                  setContact((prev) => ({
                    ...prev,
                    facebook_url: e.target.value,
                  }))
                }
                placeholder="https://facebook.com/..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                نص التواصل في التذييل
              </label>
              <input
                type="text"
                value={contact.support_note}
                onChange={(e) =>
                  setContact((prev) => ({
                    ...prev,
                    support_note: e.target.value,
                  }))
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold rounded-xl shadow-sm disabled:opacity-50"
            >
              {saving ? (
                <ArrowPathIcon className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircleIcon className="w-4 h-4" />
              )}
              <span>{saving ? "جاري الحفظ..." : "حفظ إعدادات الصفحة الرئيسية"}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminLandingSettingsCard;
