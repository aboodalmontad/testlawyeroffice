import * as React from "react";
import {
  ShieldCheck,
  FileText,
  Plus,
  Eye,
  Pencil,
  CheckCircle2,
  XCircle,
  Users,
  RefreshCw,
  AlertTriangle,
  Clock,
  Send,
  Save,
  Copy,
  X,
} from "lucide-react";
import { useData } from "../context/DataContext";
import { useFeedback } from "../context/FeedbackContext";
import {
  createLegalDocumentVersion,
  fetchAllLegalDocumentVersions,
  fetchConsentCountsByDocument,
  fetchConsentsForDocument,
  formatLegalDate,
  formatLegalDateShort,
  getBuiltInDefaultContent,
  LEGAL_DOC_META,
  LegalConsentWithProfile,
  LegalDocType,
  LegalDocumentRecord,
  publishLegalDocumentVersion,
  suggestNextVersion,
  toggleLegalDocumentActive,
  updateDraftLegalDocument,
} from "../utils/legalDocuments";
import LegalDocumentModal, {
  LegalContentRenderer,
} from "../components/LegalDocumentModal";

interface EditorState {
  mode: "new" | "edit_draft";
  editingId: string | null;
  doc_type: LegalDocType;
  version: string;
  title: string;
  summary_of_changes: string;
  content: string;
  is_active: boolean;
}

const AdminLegalPoliciesPage: React.FC = () => {
  const { current_user_profile, user } = useData();
  const { showFeedback, confirm } = useFeedback();

  const [activeTab, setActiveTab] =
    React.useState<LegalDocType>("privacy_policy");
  const [documents, setDocuments] = React.useState<LegalDocumentRecord[]>([]);
  const [consentCounts, setConsentCounts] = React.useState<
    Record<string, number>
  >({});
  const [migrationMissing, setMigrationMissing] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [editor, setEditor] = React.useState<EditorState | null>(null);
  const [editorPreviewTab, setEditorPreviewTab] = React.useState<
    "write" | "preview"
  >("write");

  const [previewDoc, setPreviewDoc] =
    React.useState<LegalDocumentRecord | null>(null);

  const [consentsModalDoc, setConsentsModalDoc] =
    React.useState<LegalDocumentRecord | null>(null);
  const [consentsList, setConsentsList] = React.useState<
    LegalConsentWithProfile[]
  >([]);
  const [consentsLoading, setConsentsLoading] = React.useState(false);

  const email = String(user?.email || "").trim().toLowerCase();
  const isAdmin =
    current_user_profile?.role === "admin" ||
    email === "nahwiabdo@gmail.com" ||
    email === "avocat.nahwi@gmail.com" ||
    email === "sy963958932922@email.com";

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ documents: allDocs, migrationMissing: missing }, counts] =
        await Promise.all([
          fetchAllLegalDocumentVersions(),
          fetchConsentCountsByDocument().catch(() => ({})),
        ]);
      setMigrationMissing(missing);
      setDocuments(allDocs);
      setConsentCounts(counts);
    } catch (err: any) {
      setError(err?.message || "تعذر تحميل السياسات القانونية.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (isAdmin) {
      loadData();
    } else {
      setLoading(false);
    }
  }, [isAdmin, loadData]);

  const tabVersions = React.useMemo(() => {
    return documents
      .filter((d) => d.doc_type === activeTab)
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
  }, [documents, activeTab]);

  const currentPublished = React.useMemo(() => {
    return tabVersions.find((d) => d.status === "published") || null;
  }, [tabVersions]);

  const totalTabConsents = React.useMemo(() => {
    return tabVersions.reduce((acc, d) => acc + (consentCounts[d.id] || 0), 0);
  }, [tabVersions, consentCounts]);

  const meta = LEGAL_DOC_META[activeTab];

  const openNewVersionEditor = (baseDoc?: LegalDocumentRecord | null) => {
    const existingVersions = tabVersions.map((d) => d.version);
    const nextVer = suggestNextVersion(existingVersions);
    setEditorPreviewTab("write");
    setEditor({
      mode: "new",
      editingId: null,
      doc_type: activeTab,
      version: nextVer,
      title: baseDoc?.title || meta.defaultTitle,
      summary_of_changes: "",
      content: baseDoc?.content || "",
      is_active: true,
    });
  };

  const openEditDraftEditor = (doc: LegalDocumentRecord) => {
    setEditorPreviewTab("write");
    setEditor({
      mode: "edit_draft",
      editingId: doc.id,
      doc_type: doc.doc_type,
      version: doc.version,
      title: doc.title,
      summary_of_changes: doc.summary_of_changes || "",
      content: doc.content,
      is_active: doc.is_active,
    });
  };

  const handleSaveEditor = async (publishNow: boolean) => {
    if (!editor || saving) return;
    if (!editor.version.trim()) {
      showFeedback("يرجى إدخال رقم الإصدار.", "warning");
      return;
    }
    if (!editor.title.trim()) {
      showFeedback("يرجى إدخال عنوان الوثيقة.", "warning");
      return;
    }
    if (!editor.content.trim()) {
      showFeedback("يرجى إدخال نص الوثيقة القانونية.", "warning");
      return;
    }

    const doSave = async () => {
      setSaving(true);
      try {
        if (editor.mode === "edit_draft" && editor.editingId) {
          const updated = await updateDraftLegalDocument({
            id: editor.editingId,
            version: editor.version,
            title: editor.title,
            content: editor.content,
            summary_of_changes: editor.summary_of_changes,
            is_active: editor.is_active,
          });
          if (publishNow) {
            await publishLegalDocumentVersion(updated.id);
            showFeedback(
              `تم نشر الإصدار ${updated.version} بنجاح.`,
              "success",
            );
          } else {
            showFeedback(
              `تم تحديث مسودة الإصدار ${updated.version}.`,
              "success",
            );
          }
        } else {
          const created = await createLegalDocumentVersion({
            doc_type: editor.doc_type,
            version: editor.version,
            title: editor.title,
            content: editor.content,
            summary_of_changes: editor.summary_of_changes,
            publishNow,
            is_active: editor.is_active,
          });
          showFeedback(
            publishNow
              ? `تم نشر الإصدار الجديد (${created.version}) وحفظ الإصدارات السابقة.`
              : `تم حفظ مسودة الإصدار الجديد (${created.version}).`,
            "success",
          );
        }
        setEditor(null);
        await loadData();
      } catch (err: any) {
        showFeedback(err?.message || "حدث خطأ أثناء الحفظ.", "error");
      } finally {
        setSaving(false);
      }
    };

    if (publishNow) {
      confirm({
        title: "تأكيد نشر الإصدار القانوني",
        message: `سيتم نشر (${editor.title}) برقم الإصدار (${editor.version}). عند النشر سيُطلب من جميع المستخدمين الموافقة على الإصدار الجديد عند دخولهم للتطبيق، مع الاحتفاظ بكافة الإصدارات السابقة وسجل موافقاتها.`,
        confirmText: "نعم، انشر الإصدار الآن",
        cancelText: "إلغاء",
        variant: "default",
        onConfirm: doSave,
      });
    } else {
      await doSave();
    }
  };

  const handlePublishExisting = (doc: LegalDocumentRecord) => {
    confirm({
      title: "تأكيد نشر واعتماد الإصدار",
      message: `هل تريد نشر الإصدار (${doc.version}) من ${LEGAL_DOC_META[doc.doc_type].shortLabel}؟ سيصبح هذا الإصدار هو المعتمد لدى جميع المستخدمين.`,
      confirmText: "نشر الإصدار",
      cancelText: "إلغاء",
      variant: "default",
      onConfirm: async () => {
        try {
          await publishLegalDocumentVersion(doc.id);
          showFeedback(`تم نشر الإصدار ${doc.version} بنجاح.`, "success");
          await loadData();
        } catch (err: any) {
          showFeedback(err?.message || "تعذر نشر الإصدار.", "error");
        }
      },
    });
  };

  const handleToggleActive = async (doc: LegalDocumentRecord) => {
    const nextState = !doc.is_active;
    try {
      await toggleLegalDocumentActive(doc.id, nextState);
      showFeedback(
        nextState
          ? `تم تفعيل عرض الإصدار ${doc.version} للمستخدمين.`
          : `تم إيقاف عرض الإصدار ${doc.version} مؤقتاً.`,
        "success",
      );
      await loadData();
    } catch (err: any) {
      showFeedback(err?.message || "تعذر تحديث حالة العرض.", "error");
    }
  };

  const handleOpenConsentsModal = async (doc: LegalDocumentRecord) => {
    setConsentsModalDoc(doc);
    setConsentsLoading(true);
    setConsentsList([]);
    try {
      const list = await fetchConsentsForDocument(doc.id);
      setConsentsList(list);
    } catch (err: any) {
      showFeedback(err?.message || "تعذر جلب سجل الموافقات.", "error");
    } finally {
      setConsentsLoading(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-red-900">
        <div className="flex items-center gap-3 font-bold">
          <AlertTriangle className="w-6 h-6 text-red-600" />
          <span>هذه الصفحة متاحة حصراً لمدير المنصة ذي الصلاحية العليا.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6" dir="rtl">
      {/* Header Banner */}
      <div className="bg-gradient-to-l from-[#0B192C] to-[#162D4D] text-white rounded-2xl p-5 sm:p-6 border border-[#1E3556] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-12 h-12 rounded-xl bg-white/10 text-[#DFB968] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-extrabold">
              السياسات والاتفاقيات القانونية
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              الوثائق القانونية مدمجة ومحفوظة محلياً داخل التطبيق دون الحاجة لأي جداول في قاعدة البيانات، مع دعم الإصدارات والمعاينة والموافقات.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-bold transition-colors disabled:opacity-50 self-start md:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          <span>تحديث البيانات</span>
        </button>
      </div>

      {/* Info Notice */}
      <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 text-blue-950 text-xs sm:text-sm flex items-start gap-2.5">
        <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          تعمل <strong>سياسة الخصوصية</strong> و<strong>شروط الاستخدام</strong> مباشرة دون إضافتها إلى قاعدة البيانات. النص الأساسي (الإصدار 1.0) مفعّل تلقائياً ويمكنك تعديله بإصدار جديد أو إيقاف عرضه في أي وقت.
        </p>
      </div>

      {/* Error Notice */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-red-900 text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">{error}</p>
        </div>
      )}

      {/* Independent Policy Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(["privacy_policy", "terms_of_use"] as LegalDocType[]).map(
          (docType) => {
            const itemMeta = LEGAL_DOC_META[docType];
            const isSelected = activeTab === docType;
            const published = documents.find(
              (d) => d.doc_type === docType && d.status === "published",
            );
            return (
              <button
                key={docType}
                type="button"
                onClick={() => {
                  setActiveTab(docType);
                  setEditor(null);
                }}
                className={`text-right p-4 rounded-2xl border-2 transition-all flex items-start gap-3 ${
                  isSelected
                    ? "bg-white border-[#0B192C] shadow-md"
                    : "bg-white/70 border-slate-200 hover:border-slate-300"
                }`}
              >
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    isSelected
                      ? "bg-[#0B192C] text-[#DFB968]"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  <FileText className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-extrabold text-slate-900 text-sm sm:text-base">
                    {itemMeta.label}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2">
                    {published ? (
                      <>
                        <span
                          className={`font-bold ${
                            published.is_active
                              ? "text-emerald-700"
                              : "text-amber-700"
                          }`}
                        >
                          {published.is_active
                            ? `منشورة ومفعلة (إصدار ${published.version})`
                            : `متوقفة مؤقتاً (إصدار ${published.version})`}
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-500">لا يوجد إصدار منشور</span>
                    )}
                  </div>
                </div>
              </button>
            );
          },
        )}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-bold text-slate-500 mb-1">
            حالة الوثيقة الحالية
          </div>
          {currentPublished ? (
            currentPublished.is_active ? (
              <div className="flex items-center gap-2 text-emerald-700 font-extrabold text-lg">
                <CheckCircle2 className="w-5 h-5" />
                <span>مفعّلة ومنشورة</span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-amber-700 font-extrabold text-lg">
                <XCircle className="w-5 h-5" />
                <span>عرض متوقف</span>
              </div>
            )
          ) : (
            <div className="text-slate-600 font-extrabold text-lg">
              غير منشورة بعد
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-bold text-slate-500 mb-1">
            الإصدار المعتمد حالياً
          </div>
          <div className="text-2xl font-black text-[#0B192C] tabular-nums">
            {currentPublished ? `v${currentPublished.version}` : "—"}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            إجمالي الإصدارات المحفوظة: {tabVersions.length}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-bold text-slate-500 mb-1">
            تاريخ آخر تحديث منشور
          </div>
          <div className="text-sm font-extrabold text-slate-800 flex items-center gap-1.5 mt-1">
            <Clock className="w-4 h-4 text-[#9E7B2F] shrink-0" />
            <span>
              {currentPublished
                ? formatLegalDateShort(
                    currentPublished.published_at ||
                      currentPublished.updated_at,
                  )
                : "لم يُنشر بعد"}
            </span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-bold text-slate-500 mb-1">
            الموافقون على الإصدار الحالي
          </div>
          <div className="text-2xl font-black text-indigo-700 tabular-nums flex items-center gap-2">
            <Users className="w-5 h-5" />
            <span>
              {currentPublished
                ? consentCounts[currentPublished.id] || 0
                : 0}
            </span>
          </div>
          <div className="text-xs text-slate-500 mt-1">
            إجمالي الموافقات بكل الإصدارات: {totalTabConsents}
          </div>
        </div>
      </div>

      {/* Primary Action Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-extrabold text-slate-900 text-base">
            {meta.label}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">{meta.description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {currentPublished && (
            <>
              <button
                type="button"
                onClick={() => setPreviewDoc(currentPublished)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-bold transition-colors"
              >
                <Eye className="w-4 h-4" />
                <span>معاينة المنشورة</span>
              </button>
              <button
                type="button"
                onClick={() => handleToggleActive(currentPublished)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold transition-colors ${
                  currentPublished.is_active
                    ? "bg-amber-100 hover:bg-amber-200 text-amber-900"
                    : "bg-emerald-100 hover:bg-emerald-200 text-emerald-900"
                }`}
              >
                {currentPublished.is_active ? (
                  <>
                    <XCircle className="w-4 h-4" />
                    <span>إيقاف العرض</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تفعيل العرض</span>
                  </>
                )}
              </button>
            </>
          )}

          <button
            type="button"
            disabled={migrationMissing}
            onClick={() => openNewVersionEditor(currentPublished)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B192C] hover:bg-[#132642] text-white text-xs sm:text-sm font-bold transition-colors disabled:opacity-45"
          >
            <Plus className="w-4 h-4 text-[#DFB968]" />
            <span>
              {currentPublished ? "إضافة / تعديل بإصدار جديد" : "إضافة نص جديد"}
            </span>
          </button>
        </div>
      </div>

      {/* Editor Panel */}
      {editor && (
        <div className="bg-white rounded-2xl border-2 border-[#0B192C] shadow-lg overflow-hidden">
          <div className="px-5 py-4 bg-[#0B192C] text-white flex items-center justify-between gap-3">
            <div>
              <h4 className="font-extrabold text-base">
                {editor.mode === "edit_draft"
                  ? `تعديل المسودة (إصدار ${editor.version})`
                  : `إنشاء إصدار جديد — ${LEGAL_DOC_META[editor.doc_type].shortLabel}`}
              </h4>
              <p className="text-xs text-slate-300 mt-0.5">
                الإصدارات المنشورة السابقة تبقى محفوظة بالكامل مع سجل موافقات المستخدمين.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditor(null)}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  عنوان الوثيقة
                </label>
                <input
                  type="text"
                  value={editor.title}
                  onChange={(e) =>
                    setEditor({ ...editor, title: e.target.value })
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                  placeholder={meta.defaultTitle}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  رقم الإصدار
                </label>
                <input
                  type="text"
                  value={editor.version}
                  onChange={(e) =>
                    setEditor({ ...editor, version: e.target.value })
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm font-mono text-center"
                  dir="ltr"
                  placeholder="1.0"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                ملخص التحديثات في هذا الإصدار (اختياري)
              </label>
              <input
                type="text"
                value={editor.summary_of_changes}
                onChange={(e) =>
                  setEditor({ ...editor, summary_of_changes: e.target.value })
                }
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                placeholder="مثال: تحديث بند حفظ الأرشيف المحلي وإضافة ضوابط صلاحيات المساعدين"
              />
            </div>

            {/* Write vs Preview Tabs */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setEditorPreviewTab("write")}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      editorPreviewTab === "write"
                        ? "bg-white text-[#0B192C] shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    تحرير النص
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorPreviewTab("preview")}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-1 ${
                      editorPreviewTab === "preview"
                        ? "bg-white text-[#0B192C] shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    معاينة قبل النشر
                  </button>
                </div>

                <span className="text-[11px] text-slate-500">
                  التنسيق المدعوم: <code># عنوان</code> · <code>## عنوان فرعي</code> · <code>- نقطة</code>
                </span>
              </div>

              {editorPreviewTab === "write" ? (
                <textarea
                  rows={12}
                  value={editor.content}
                  onChange={(e) =>
                    setEditor({ ...editor, content: e.target.value })
                  }
                  className="w-full px-4 py-3 rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm leading-7 font-sans"
                  placeholder={`# مقدمة\nاكتب هنا النص القانوني المعتمد لوثيقة ${meta.label}...\n\n## نطاق البيانات\n- بند أول\n- بند ثانٍ`}
                />
              ) : (
                <div className="min-h-[260px] max-h-[460px] overflow-y-auto p-5 rounded-xl border border-slate-300 bg-slate-50">
                  <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
                    <div className="border-b border-slate-200 pb-3">
                      <h5 className="font-extrabold text-lg text-[#0B192C]">
                        {editor.title || meta.defaultTitle}
                      </h5>
                      <p className="text-xs text-slate-500 mt-1">
                        الإصدار: {editor.version || "—"}
                      </p>
                      {editor.summary_of_changes && (
                        <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 mt-2">
                          <strong>ملخص التحديثات:</strong>{" "}
                          {editor.summary_of_changes}
                        </p>
                      )}
                    </div>
                    <LegalContentRenderer content={editor.content} />
                  </div>
                </div>
              )}
            </div>

            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={editor.is_active}
                onChange={(e) =>
                  setEditor({ ...editor, is_active: e.target.checked })
                }
                className="w-4 h-4 rounded border-slate-300 text-emerald-600"
              />
              <span>إتاحة عرض هذا الإصدار للمستخدمين عند النشر</span>
            </label>

            <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const def = getBuiltInDefaultContent(editor.doc_type);
                  setEditor({
                    ...editor,
                    title: def.title,
                    content: def.content,
                    summary_of_changes: def.summary,
                  });
                }}
                disabled={saving}
                className="px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs sm:text-sm font-bold"
              >
                استعادة النص الأساسي المعتمد
              </button>
              <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEditor(null)}
                disabled={saving}
                className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => handleSaveEditor(false)}
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-sm font-bold disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? "جاري الحفظ..." : "حفظ كمسودة"}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSaveEditor(true)}
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span>{saving ? "جاري النشر..." : "نشر الإصدار الآن"}</span>
              </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Version History Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <div>
            <h4 className="font-extrabold text-slate-900 text-sm sm:text-base">
              سجل الإصدارات السابقة والموافقات — {meta.shortLabel}
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              يتم الاحتفاظ بكل إصدار مع عدد المستخدمين الذين وافقوا عليه دون حذف أو تعديل السجلات التاريخية.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-slate-500">
            جاري تحميل سجل الإصدارات...
          </div>
        ) : tabVersions.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-3">
            <FileText className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-600">
              لا توجد أي إصدارات مسجلة بعد لـ {meta.label}.
            </p>
            {!migrationMissing && (
              <button
                type="button"
                onClick={() => openNewVersionEditor(null)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B192C] text-white text-xs font-bold"
              >
                <Plus className="w-4 h-4" />
                إنشاء الإصدار الأول (1.0)
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs sm:text-sm min-w-[780px]">
              <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">الإصدار</th>
                  <th className="px-4 py-3">العنوان</th>
                  <th className="px-4 py-3">الحالة</th>
                  <th className="px-4 py-3">العرض</th>
                  <th className="px-4 py-3">تاريخ التحديث / النشر</th>
                  <th className="px-4 py-3 text-center">الموافقون</th>
                  <th className="px-4 py-3 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tabVersions.map((doc) => {
                  const count = consentCounts[doc.id] || 0;
                  return (
                    <tr key={doc.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-bold text-[#0B192C] whitespace-nowrap">
                        v{doc.version}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">
                          {doc.title}
                        </div>
                        {doc.summary_of_changes && (
                          <div className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                            {doc.summary_of_changes}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {doc.status === "published" ? (
                          <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                            منشور ومعتمد
                          </span>
                        ) : doc.status === "draft" ? (
                          <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                            مسودة
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
                            إصدار سابق
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(doc)}
                          className={`text-xs font-bold px-2.5 py-1 rounded-lg border transition-colors ${
                            doc.is_active
                              ? "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100"
                              : "bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200"
                          }`}
                        >
                          {doc.is_active ? "مفعّل" : "متوقف"}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {formatLegalDate(doc.published_at || doc.updated_at)}
                      </td>
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleOpenConsentsModal(doc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs transition-colors"
                          title="عرض المستخدمين الموافقين"
                        >
                          <Users className="w-3.5 h-3.5" />
                          <span className="tabular-nums">{count}</span>
                        </button>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(doc)}
                            className="p-2 rounded-lg text-slate-600 hover:bg-slate-200 hover:text-slate-900"
                            title="معاينة النص"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {doc.status === "draft" ? (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditDraftEditor(doc)}
                                className="p-2 rounded-lg text-blue-600 hover:bg-blue-50"
                                title="تعديل المسودة"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePublishExisting(doc)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                              >
                                نشر
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => openNewVersionEditor(doc)}
                                className="p-2 rounded-lg text-indigo-600 hover:bg-indigo-50"
                                title="إنشاء إصدار جديد مبني على هذا النص"
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                              {doc.status === "archived" && (
                                <button
                                  type="button"
                                  onClick={() => handlePublishExisting(doc)}
                                  className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold"
                                >
                                  اعتماد
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Preview Modal */}
      {previewDoc && (
        <LegalDocumentModal
          docType={previewDoc.doc_type}
          document={previewDoc}
          isPreview={true}
          onClose={() => setPreviewDoc(null)}
        />
      )}

      {/* Admin Consents Viewer Modal */}
      {consentsModalDoc && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
          onClick={() => setConsentsModalDoc(null)}
          dir="rtl"
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#0B192C] text-white flex items-center justify-between gap-3 border-b-2 border-[#C69C43]">
              <div>
                <h4 className="font-extrabold text-base">
                  سجل موافقات المستخدمين — الإصدار v{consentsModalDoc.version}
                </h4>
                <p className="text-xs text-slate-300 mt-0.5">
                  {consentsModalDoc.title} · إجمالي المسجلين:{" "}
                  {consentsList.length}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConsentsModalDoc(null)}
                className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {consentsLoading ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  جاري جلب سجل الموافقات...
                </div>
              ) : consentsList.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  لا توجد موافقات مسجلة على هذا الإصدار بعد.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs sm:text-sm min-w-[540px]">
                    <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2.5">المستخدم</th>
                        <th className="px-3 py-2.5">رقم الجوال</th>
                        <th className="px-3 py-2.5">الإصدار</th>
                        <th className="px-3 py-2.5">تاريخ الموافقة</th>
                        <th className="px-3 py-2.5 text-center">الحالة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {consentsList.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2.5 font-bold text-slate-900">
                            {c.user_name}
                          </td>
                          <td
                            className="px-3 py-2.5 font-mono text-xs text-slate-600"
                            dir="ltr"
                          >
                            {c.user_mobile}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-xs">
                            v{c.version}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-slate-600 whitespace-nowrap">
                            {formatLegalDate(c.accepted_at)}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-xs font-bold">
                              موافق
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setConsentsModalDoc(null)}
                className="px-5 py-2 rounded-xl bg-[#0B192C] text-white text-sm font-bold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminLegalPoliciesPage;
