import * as React from "react";
import {
  ArrowPathIcon,
  CheckCircleIcon,
  DocumentTextIcon,
  ExclamationTriangleIcon,
  EyeIcon,
  PencilIcon,
  PlusIcon,
  ShieldCheckIcon,
  UserGroupIcon,
  XMarkIcon,
} from "../components/icons";
import LegalDocumentModal from "../components/LegalDocumentModal";
import { useData } from "../context/DataContext";
import { useFeedback } from "../context/FeedbackContext";
import {
  buildConsentCountsByVersion,
  fetchAllLegalConsentsForAdmin,
  fetchLegalDocuments,
  formatLegalDate,
  isPlatformAdminProfile,
  LEGAL_DOC_LABELS,
  LegalDocType,
  LegalDocumentsBundle,
  LegalDocumentVersion,
  publishLegalVersion,
  saveLegalVersionDraft,
  suggestNextVersion,
  toggleLegalDocumentEnabled,
  UserLegalConsent,
} from "../utils/legalDocuments";

const SOURCE_LABELS: Record<string, string> = {
  signup: "إنشاء حساب جديد",
  login_gate: "عند تسجيل الدخول",
  reconsent: "إعادة موافقة على إصدار جديد",
  settings: "من الإعدادات",
};

const AdminLegalPoliciesPage: React.FC = () => {
  const { current_user_profile, profiles = [] } = useData();
  const { showFeedback, confirm } = useFeedback();

  const isAdmin = isPlatformAdminProfile(current_user_profile);

  const [activeDocType, setActiveDocType] = React.useState<LegalDocType>("privacy");
  const [bundle, setBundle] = React.useState<LegalDocumentsBundle | null>(null);
  const [allConsents, setAllConsents] = React.useState<UserLegalConsent[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  // Editor state
  const [editingVersionId, setEditingVersionId] = React.useState<string | null>(null);
  const [title, setTitle] = React.useState(LEGAL_DOC_LABELS.privacy);
  const [versionNumber, setVersionNumber] = React.useState("1.1");
  const [summary, setSummary] = React.useState("");
  const [content, setContent] = React.useState("");

  // Modals state
  const [previewDoc, setPreviewDoc] = React.useState<LegalDocumentVersion | null>(null);
  const [previewBadge, setPreviewBadge] = React.useState<string | undefined>(undefined);
  const [consentsModalVersion, setConsentsModalVersion] =
    React.useState<LegalDocumentVersion | null>(null);

  const profileNamesMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const p of profiles) {
      if (p?.id) {
        map.set(p.id, p.full_name || p.mobile_number || "مستخدم");
      }
    }
    return map;
  }, [profiles]);

  const loadData = React.useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [docsBundle, consents] = await Promise.all([
        fetchLegalDocuments({ includeDrafts: true }),
        fetchAllLegalConsentsForAdmin({ actorProfile: current_user_profile }),
      ]);
      setBundle(docsBundle);
      setAllConsents(consents);
    } catch (err: any) {
      showFeedback(
        `تعذر تحميل الوثائق القانونية: ${err?.message || "خطأ غير متوقع"}`,
        "error",
      );
    } finally {
      setLoading(false);
    }
  }, [isAdmin, current_user_profile, showFeedback]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  // Reset editor cleanly when switching document tab or first load
  const initNewVersionFrom = React.useCallback(
    (
      targetType: LegalDocType,
      targetBundle: LegalDocumentsBundle | null,
      sourceVersion?: LegalDocumentVersion | null,
      bump: "minor" | "major" = "minor",
    ) => {
      const versionsList = targetBundle?.versions[targetType] || [];
      const baseDoc =
        sourceVersion ||
        targetBundle?.activePublished[targetType] ||
        versionsList[0] ||
        null;
      setEditingVersionId(null);
      setTitle(baseDoc?.title || LEGAL_DOC_LABELS[targetType]);
      setVersionNumber(suggestNextVersion(versionsList, bump));
      setSummary("");
      setContent(baseDoc?.content || "");
    },
    [],
  );

  React.useEffect(() => {
    if (!bundle) return;
    initNewVersionFrom(activeDocType, bundle);
  }, [activeDocType, bundle?.loadedFromServer]);

  const consentCounts = React.useMemo(
    () => buildConsentCountsByVersion(allConsents),
    [allConsents],
  );

  if (!isAdmin) {
    return (
      <div className="bg-white rounded-xl border border-red-200 p-8 text-center space-y-3">
        <ExclamationTriangleIcon className="w-12 h-12 text-red-500 mx-auto" />
        <h2 className="text-xl font-bold text-slate-800">صلاحية مقيدة</h2>
        <p className="text-sm text-slate-600">
          إدارة السياسات والاتفاقيات القانونية وسجلات موافقات المستخدمين محصورة بإدارة المنصة العليا فقط.
        </p>
      </div>
    );
  }

  if (loading || !bundle) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-12 text-center space-y-3">
        <ArrowPathIcon className="w-8 h-8 animate-spin text-blue-600 mx-auto" />
        <p className="text-sm font-medium text-slate-600">
          جاري تحميل السياسات والاتفاقيات القانونية...
        </p>
      </div>
    );
  }

  const currentSettings = bundle.settings[activeDocType];
  const currentVersions = bundle.versions[activeDocType] || [];
  const activePublished = bundle.activePublished[activeDocType];
  const activePublishedAcceptCount = activePublished
    ? consentCounts[`${activeDocType}:${activePublished.version_number}`] || 0
    : 0;

  const handleLoadDraftForEdit = (ver: LegalDocumentVersion) => {
    setEditingVersionId(ver.id);
    setTitle(ver.title);
    setVersionNumber(ver.version_number);
    setSummary(ver.summary || "");
    setContent(ver.content);
  };

  const handlePreviewEditor = () => {
    const now = new Date().toISOString();
    setPreviewBadge("معاينة قبل النشر");
    setPreviewDoc({
      id: editingVersionId || "preview",
      doc_type: activeDocType,
      version_number: versionNumber.trim() || "—",
      title: title.trim() || LEGAL_DOC_LABELS[activeDocType],
      content,
      summary: summary.trim(),
      status: "draft",
      is_active: false,
      created_at: now,
      created_by: current_user_profile?.id || "admin",
      created_by_name: current_user_profile?.full_name || "إدارة المنصة",
      updated_at: now,
      published_at: null,
      published_by: null,
      published_by_name: "",
    });
  };

  const handleSaveDraft = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const { bundle: updated, version } = await saveLegalVersionDraft({
        actorProfile: current_user_profile,
        docType: activeDocType,
        versionNumber,
        title,
        content,
        summary,
        editingVersionId,
      });
      setBundle(updated);
      setEditingVersionId(version.id);
      showFeedback(
        `تم حفظ مسودة الإصدار ${version.version_number} بنجاح.`,
        "success",
      );
    } catch (err: any) {
      showFeedback(err?.message || "فشل حفظ المسودة.", "error");
    } finally {
      setSaving(false);
    }
  };

  const handlePublishFromEditor = () => {
    const cleanVer = versionNumber.trim();
    if (!cleanVer || content.trim().length < 20) {
      showFeedback("يرجى إدخال رقم إصدار صالح ونص قانوني مكتمل قبل النشر.", "warning");
      return;
    }

    confirm({
      title: "تأكيد نشر إصدار جديد",
      message: `هل أنت متأكد من نشر الإصدار (${cleanVer}) من «${LEGAL_DOC_LABELS[activeDocType]}»؟ سيُحتفظ بالإصدار السابق في السجل، وسيُطلب من المستخدمين الموافقة على الإصدار الجديد عند تسجيل الدخول.`,
      confirmText: "نعم، نشر الإصدار",
      cancelText: "إلغاء",
      variant: "default",
      onConfirm: async () => {
        setSaving(true);
        try {
          const versionIdToPublish = editingVersionId;
          let updatedBundle: LegalDocumentsBundle;
          let publishedVer: LegalDocumentVersion;

          if (versionIdToPublish) {
            const draftSaved = await saveLegalVersionDraft({
              actorProfile: current_user_profile,
              docType: activeDocType,
              versionNumber,
              title,
              content,
              summary,
              editingVersionId: versionIdToPublish,
            });
            const pubRes = await publishLegalVersion({
              actorProfile: current_user_profile,
              docType: activeDocType,
              versionId: draftSaved.version.id,
            });
            updatedBundle = pubRes.bundle;
            publishedVer = pubRes.version;
          } else {
            const pubRes = await publishLegalVersion({
              actorProfile: current_user_profile,
              docType: activeDocType,
              versionNumber,
              title,
              content,
              summary,
            });
            updatedBundle = pubRes.bundle;
            publishedVer = pubRes.version;
          }

          setBundle(updatedBundle);
          initNewVersionFrom(activeDocType, updatedBundle, publishedVer);
          showFeedback(
            `تم نشر الإصدار ${publishedVer.version_number} بنجاح وحفظه في سجل الإصدارات.`,
            "success",
          );
        } catch (err: any) {
          showFeedback(err?.message || "تعذر نشر الإصدار.", "error");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handlePublishExistingDraft = (ver: LegalDocumentVersion) => {
    confirm({
      title: "نشر المسودة",
      message: `هل تريد نشر المسودة (${ver.version_number}) لتصبح الإصدار الرسمي المعتمد؟ سيظل الإصدار السابق محفوظاً مع سجل موافقاته.`,
      confirmText: "نشر الآن",
      cancelText: "إلغاء",
      variant: "default",
      onConfirm: async () => {
        setSaving(true);
        try {
          const { bundle: updated } = await publishLegalVersion({
            actorProfile: current_user_profile,
            docType: activeDocType,
            versionId: ver.id,
          });
          setBundle(updated);
          initNewVersionFrom(activeDocType, updated, ver);
          showFeedback(`تم نشر الإصدار ${ver.version_number} بنجاح.`, "success");
        } catch (err: any) {
          showFeedback(err?.message || "تعذر نشر المسودة.", "error");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleToggleEnabled = () => {
    const nextEnabled = !currentSettings.is_enabled;
    confirm({
      title: nextEnabled ? "تفعيل عرض الوثيقة" : "إيقاف عرض الوثيقة مؤقتاً",
      message: nextEnabled
        ? `سيتم تفعيل عرض «${LEGAL_DOC_LABELS[activeDocType]}» للمستخدمين وتفعيل متطلب الموافقة عليها.`
        : `سيتم إيقاف عرض «${LEGAL_DOC_LABELS[activeDocType]}» مؤقتاً للمستخدمين دون حذف أي إصدار أو سجل موافقات.`,
      confirmText: nextEnabled ? "نعم، تفعيل العرض" : "نعم، إيقاف العرض",
      cancelText: "إلغاء",
      variant: nextEnabled ? "default" : "danger",
      onConfirm: async () => {
        setSaving(true);
        try {
          const updated = await toggleLegalDocumentEnabled({
            actorProfile: current_user_profile,
            docType: activeDocType,
            isEnabled: nextEnabled,
          });
          setBundle(updated);
          showFeedback(
            nextEnabled
              ? "تم تفعيل عرض الوثيقة بنجاح."
              : "تم إيقاف عرض الوثيقة مؤقتاً بنجاح.",
            "success",
          );
        } catch (err: any) {
          showFeedback(err?.message || "تعذر تحديث حالة العرض.", "error");
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const consentsForModal = consentsModalVersion
    ? allConsents.filter(
        (c) =>
          c.doc_type === consentsModalVersion.doc_type &&
          c.version_number === consentsModalVersion.version_number,
      )
    : [];

  return (
    <div className="space-y-6">
      {/* Header & Section Tabs */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <ShieldCheckIcon className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              إدارة النصوص والإصدارات القانونية
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              تُحفظ جميع الإصدارات السابقة وسجل موافقات المستخدمين بشكل موثق ودائم، وتُسجّل جميع التعديلات الإدارية في سجل النشاطات.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading || saving}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors self-start md:self-auto"
        >
          <ArrowPathIcon className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          تحديث السجل
        </button>
      </div>

      {/* Two independent legal document tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(["privacy", "terms"] as LegalDocType[]).map((type) => {
          const isActive = activeDocType === type;
          const st = bundle.settings[type];
          const pub = bundle.activePublished[type];
          const count = pub ? consentCounts[`${type}:${pub.version_number}`] || 0 : 0;

          return (
            <button
              key={type}
              type="button"
              onClick={() => {
                setActiveDocType(type);
                initNewVersionFrom(type, bundle);
              }}
              className={`text-right p-4 rounded-xl border transition-all flex items-start gap-3 ${
                isActive
                  ? "bg-blue-600 text-white border-blue-600 shadow-md"
                  : "bg-white text-slate-800 border-slate-200 hover:border-blue-300"
              }`}
            >
              <div
                className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                  isActive ? "bg-white/20 text-white" : "bg-blue-50 text-blue-600"
                }`}
              >
                {type === "privacy" ? (
                  <ShieldCheckIcon className="w-5 h-5" />
                ) : (
                  <DocumentTextIcon className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-sm sm:text-base leading-snug">
                  {LEGAL_DOC_LABELS[type]}
                </div>
                <div
                  className={`mt-1.5 flex items-center gap-2 flex-wrap text-[11px] font-semibold ${
                    isActive ? "text-blue-100" : "text-slate-500"
                  }`}
                >
                  <span>الإصدار الحالي: {pub?.version_number || "غير منشور"}</span>
                  <span>·</span>
                  <span>{st.is_enabled ? "مفعّلة للعرض" : "متوقفة"}</span>
                  <span>·</span>
                  <span>الموافقات: {count}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Stats & Display Toggle */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500 font-semibold">الإصدار المنشور حالياً</p>
          <p className="text-xl font-black text-blue-700 mt-1">
            {activePublished?.version_number || "—"}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500 font-semibold">الموافقون على الإصدار الحالي</p>
          <p className="text-xl font-black text-emerald-700 mt-1">
            {activePublishedAcceptCount}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500 font-semibold">آخر تحديث</p>
          <p className="text-xs sm:text-sm font-bold text-slate-800 mt-2">
            {formatLegalDate(currentSettings.last_updated_at)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-2">
          <p className="text-xs text-slate-500 font-semibold">حالة العرض للمستخدمين</p>
          <button
            type="button"
            onClick={handleToggleEnabled}
            disabled={saving}
            className={`w-full py-1.5 px-3 rounded-lg text-xs font-bold transition-colors disabled:opacity-50 ${
              currentSettings.is_enabled
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                : "bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
            }`}
          >
            {currentSettings.is_enabled ? "مفعّلة (اضغط للإيقاف)" : "متوقفة (اضغط للتفعيل)"}
          </button>
        </div>
      </div>

      {/* Main Editor */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {editingVersionId
                ? `تعديل مسودة الإصدار ${versionNumber}`
                : `إنشاء إصدار جديد من «${LEGAL_DOC_LABELS[activeDocType]}»`}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              لا تُحذف الإصدارات السابقة أبداً؛ نشر إصدار جديد يحتفظ بكل ما قبله وموافقاته.
            </p>
          </div>
          {editingVersionId && (
            <button
              type="button"
              onClick={() => initNewVersionFrom(activeDocType, bundle)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 self-start sm:self-auto"
            >
              <PlusIcon className="w-4 h-4" />
              إصدار جديد بدلاً منه
            </button>
          )}
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                عنوان الوثيقة
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder={LEGAL_DOC_LABELS[activeDocType]}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                رقم الإصدار
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={versionNumber}
                  onChange={(e) => setVersionNumber(e.target.value)}
                  disabled={Boolean(editingVersionId)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100"
                  placeholder="1.1"
                  dir="ltr"
                />
                {!editingVersionId && (
                  <div className="flex gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setVersionNumber(suggestNextVersion(currentVersions, "minor"))
                      }
                      className="px-2 py-2 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
                      title="اقتراح رقم إصدار فرعي"
                    >
                      فرعي
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setVersionNumber(suggestNextVersion(currentVersions, "major"))
                      }
                      className="px-2 py-2 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
                      title="اقتراح رقم إصدار رئيسي"
                    >
                      رئيسي
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              ملخص التحديث (يظهر للمستخدم عند طلب الموافقة على الإصدار الجديد)
            </label>
            <input
              type="text"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              placeholder="مثال: تحديث بند حفظ الوثائق السحابية وتوضيح حقوق المستخدم."
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
              <label className="block text-xs font-bold text-slate-700">
                نص الوثيقة القانونية
              </label>
              <span className="text-[11px] text-slate-500">
                يمكنك استخدام: <code className="bg-slate-100 px-1 rounded">## عنوان</code> ·{" "}
                <code className="bg-slate-100 px-1 rounded">- بند</code> ·{" "}
                <code className="bg-slate-100 px-1 rounded">**خط عريض**</code>
              </span>
            </div>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={12}
              className="w-full px-4 py-3 text-sm leading-relaxed border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              placeholder="اكتب النص الكامل للوثيقة القانونية هنا..."
            />
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={handlePreviewEditor}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              <EyeIcon className="w-4 h-4" />
              معاينة قبل النشر
            </button>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => void handleSaveDraft()}
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors disabled:opacity-50"
              >
                <PencilIcon className="w-4 h-4" />
                {editingVersionId ? "تحديث المسودة" : "حفظ كمسودة"}
              </button>
              <button
                type="button"
                onClick={handlePublishFromEditor}
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                {saving ? (
                  <ArrowPathIcon className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircleIcon className="w-4 h-4" />
                )}
                نشر الإصدار وتفعيله
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Version History & Consents Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              سجل الإصدارات والموافقات ({currentVersions.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              يُظهر عدد المستخدمين الذين أقرّوا بالموافقة الصريحة على كل إصدار.
            </p>
          </div>
        </div>

        <div className="divide-y divide-slate-200">
          {currentVersions.map((ver) => {
            const count = consentCounts[`${ver.doc_type}:${ver.version_number}`] || 0;
            const isCurrentPublished =
              ver.status === "published" &&
              activePublished?.version_number === ver.version_number;

            return (
              <div
                key={ver.id}
                className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-black text-slate-900">
                      الإصدار {ver.version_number}
                    </span>
                    {isCurrentPublished ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                        منشور حالياً
                      </span>
                    ) : ver.status === "draft" ? (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-bold">
                        مسودة غير منشورة
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[11px] font-bold">
                        إصدار سابق مؤرشف
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[11px] font-bold border border-blue-100">
                      <UserGroupIcon className="w-3.5 h-3.5" />
                      {count} مستخدم موافق
                    </span>
                  </div>
                  {ver.summary && (
                    <p className="text-xs text-slate-600">{ver.summary}</p>
                  )}
                  <p className="text-[11px] text-slate-500">
                    {ver.published_at
                      ? `تاريخ النشر: ${formatLegalDate(ver.published_at)} · بواسطة: ${ver.published_by_name || "إدارة المنصة"}`
                      : `آخر تعديل للمسودة: ${formatLegalDate(ver.updated_at)} · بواسطة: ${ver.created_by_name || "إدارة المنصة"}`}
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewBadge(
                        isCurrentPublished
                          ? "الإصدار الحالي"
                          : ver.status === "draft"
                            ? "مسودة"
                            : "إصدار سابق",
                      );
                      setPreviewDoc(ver);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                  >
                    <EyeIcon className="w-4 h-4" />
                    معاينة
                  </button>

                  {ver.status !== "draft" && (
                    <button
                      type="button"
                      onClick={() => setConsentsModalVersion(ver)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg"
                    >
                      <UserGroupIcon className="w-4 h-4" />
                      الموافقات ({count})
                    </button>
                  )}

                  {ver.status === "draft" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleLoadDraftForEdit(ver)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
                      >
                        <PencilIcon className="w-4 h-4" />
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePublishExistingDraft(ver)}
                        disabled={saving}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                      >
                        <CheckCircleIcon className="w-4 h-4" />
                        نشر
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => initNewVersionFrom(activeDocType, bundle, ver)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg"
                    >
                      <PlusIcon className="w-4 h-4" />
                      إصدار جديد منه
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Preview Modal */}
      <LegalDocumentModal
        isOpen={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        document={previewDoc}
        previewBadge={previewBadge}
      />

      {/* Accepted Users Consents Modal */}
      {consentsModalVersion && (
        <div
          className="fixed inset-0 z-[100] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
          onClick={() => setConsentsModalVersion(null)}
          dir="rtl"
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold">
                  سجل موافقات المستخدمين — الإصدار {consentsModalVersion.version_number}
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  {LEGAL_DOC_LABELS[consentsModalVersion.doc_type]} · إجمالي الموافقات:{" "}
                  {consentsForModal.length}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConsentsModalVersion(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                aria-label="إغلاق"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto">
              {consentsForModal.length === 0 ? (
                <p className="text-center text-sm text-slate-500 py-10">
                  لم يُسجّل أي موافقة على هذا الإصدار حتى الآن.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-right border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-500 bg-slate-50">
                        <th className="py-2.5 px-3 font-bold">المستخدم</th>
                        <th className="py-2.5 px-3 font-bold">معرف المستخدم</th>
                        <th className="py-2.5 px-3 font-bold">طريقة الموافقة</th>
                        <th className="py-2.5 px-3 font-bold">الحالة</th>
                        <th className="py-2.5 px-3 font-bold">تاريخ ووقت الموافقة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {consentsForModal.map((consent) => (
                        <tr key={consent.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                            {consent.user_name ||
                              profileNamesMap.get(consent.user_id) ||
                              "مستخدم"}
                          </td>
                          <td
                            className="py-2.5 px-3 text-xs font-mono text-slate-500"
                            dir="ltr"
                          >
                            {consent.user_id}
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                            {SOURCE_LABELS[consent.source] || consent.source}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                              موافق
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                            {formatLegalDate(consent.consented_at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminLegalPoliciesPage;
