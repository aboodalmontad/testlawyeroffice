import * as React from "react";
import { ShieldCheck, FileText, LogOut, AlertCircle, Check } from "lucide-react";
import {
  formatLegalDateShort,
  getPendingRequiredConsents,
  LEGAL_DOC_META,
  LegalDocumentRecord,
  recordBatchUserConsents,
} from "../utils/legalDocuments";
import LegalDocumentModal from "./LegalDocumentModal";

interface LegalConsentGateModalProps {
  userId: string;
  userRole?: string | null;
  userName?: string | null;
  userMobile?: string | null;
  onLogout: () => void;
}

/**
 * Mandatory blocking gate shown to authenticated non-admin users whenever
 * a new published & active version of Privacy Policy or Terms of Use has not
 * yet been accepted by the user.
 */
const LegalConsentGateModal: React.FC<LegalConsentGateModalProps> = ({
  userId,
  userRole,
  userName,
  userMobile,
  onLogout,
}) => {
  const [pendingDocs, setPendingDocs] = React.useState<LegalDocumentRecord[]>(
    [],
  );
  const [checkedIds, setCheckedIds] = React.useState<Record<string, boolean>>(
    {},
  );
  const [readingDoc, setReadingDoc] =
    React.useState<LegalDocumentRecord | null>(null);
  const [isChecking, setIsChecking] = React.useState(true);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!userId || userRole === "admin") {
      setPendingDocs([]);
      setIsChecking(false);
      return;
    }

    let mounted = true;
    setIsChecking(true);

    getPendingRequiredConsents(userId)
      .then(({ pending }) => {
        if (!mounted) return;
        setPendingDocs(pending);
        setCheckedIds({});
      })
      .catch((err) => {
        console.warn("Could not check pending legal consents:", err);
      })
      .finally(() => {
        if (mounted) setIsChecking(false);
      });

    return () => {
      mounted = false;
    };
  }, [userId, userRole]);

  if (isChecking || pendingDocs.length === 0) {
    return null;
  }

  const allChecked = pendingDocs.every((d) => Boolean(checkedIds[d.id]));

  const handleAccept = async () => {
    if (!allChecked || isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await recordBatchUserConsents(userId, pendingDocs, {
        userName: userName || undefined,
        userMobile: userMobile || undefined,
        userRole: userRole || "user",
      });
      setPendingDocs([]);
    } catch (err: any) {
      setError(err?.message || "تعذر حفظ موافقتك. يرجى المحاولة مجدداً.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[110] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
        dir="rtl"
      >
        <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full overflow-hidden border border-slate-200 max-h-[92vh] flex flex-col">
          {/* Header */}
          <div className="px-6 py-5 bg-[#0B192C] text-white border-b-2 border-[#C69C43]">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-white/10 text-[#DFB968] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <h2 className="font-display text-lg sm:text-xl font-extrabold">
                  تحديث السياسات والاتفاقيات القانونية
                </h2>
                <p className="text-xs sm:text-sm text-slate-300 mt-0.5">
                  يرجى الاطلاع والموافقة على الإصدار المعتمد للمتابعة في استخدام التطبيق.
                </p>
              </div>
            </div>
          </div>

          {/* Body */}
          <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">
            <p className="text-sm text-slate-600 leading-relaxed">
              قامت إدارة منصة <strong>مكتب المحامي</strong> بنشر إصدار محدّث من الوثائق القانونية أدناه. لا يمكن المتابعة في استخدام خدمات التطبيق إلا بعد قراءتها والموافقة الصريحة عليها.
            </p>

            {error && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-3">
              {pendingDocs.map((doc) => {
                const meta = LEGAL_DOC_META[doc.doc_type];
                const isChecked = Boolean(checkedIds[doc.id]);
                return (
                  <div
                    key={doc.id}
                    className={`rounded-xl border p-4 transition-colors ${
                      isChecked
                        ? "border-emerald-300 bg-emerald-50/40"
                        : "border-slate-200 bg-slate-50/60"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <FileText className="w-4 h-4 text-[#9E7B2F] shrink-0" />
                          <h3 className="font-bold text-slate-900 text-sm sm:text-base">
                            {doc.title}
                          </h3>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          الإصدار <strong className="text-slate-700">{doc.version}</strong> · آخر تحديث:{" "}
                          {formatLegalDateShort(doc.published_at || doc.updated_at)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReadingDoc(doc)}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-[#0B192C] text-[#0B192C] text-xs font-bold transition-colors whitespace-nowrap"
                      >
                        قراءة الوثيقة كاملة
                      </button>
                    </div>

                    {doc.summary_of_changes && (
                      <p className="text-xs text-slate-600 mb-3 bg-white border border-slate-200 rounded-lg px-3 py-2">
                        <strong className="text-slate-800">أبرز التحديثات: </strong>
                        {doc.summary_of_changes}
                      </p>
                    )}

                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) =>
                          setCheckedIds((prev) => ({
                            ...prev,
                            [doc.id]: e.target.checked,
                          }))
                        }
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span className="text-sm font-semibold text-slate-800 leading-snug">
                        {meta.checkboxLabel}
                      </span>
                    </label>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Footer */}
          <div className="px-5 sm:px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={onLogout}
              disabled={isSubmitting}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-bold transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>تسجيل الخروج</span>
            </button>

            <button
              type="button"
              onClick={handleAccept}
              disabled={!allChecked || isSubmitting}
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-[#0B192C] hover:bg-[#132642] text-white text-sm font-bold transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <span>جاري تسجيل الموافقة...</span>
              ) : (
                <>
                  <Check className="w-4 h-4 text-[#DFB968]" />
                  <span>الموافقة والمتابعة</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {readingDoc && (
        <LegalDocumentModal
          docType={readingDoc.doc_type}
          document={readingDoc}
          onClose={() => setReadingDoc(null)}
        />
      )}
    </>
  );
};

export default LegalConsentGateModal;
