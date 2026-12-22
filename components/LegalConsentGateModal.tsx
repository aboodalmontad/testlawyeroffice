import * as React from "react";
import { ShieldCheckIcon, DocumentTextIcon, PowerIcon, ArrowPathIcon } from "./icons";
import LegalDocumentModal from "./LegalDocumentModal";
import {
  formatLegalDate,
  LEGAL_DOC_LABELS,
  LegalDocType,
  LegalDocumentVersion,
  PendingLegalConsentItem,
} from "../utils/legalDocuments";

interface LegalConsentGateModalProps {
  pendingItems: PendingLegalConsentItem[];
  onAccept: (items: Array<{ doc_type: LegalDocType; version_number: string }>) => Promise<void>;
  onLogout: () => void;
}

const LegalConsentGateModal: React.FC<LegalConsentGateModalProps> = ({
  pendingItems,
  onAccept,
  onLogout,
}) => {
  const [checkedMap, setCheckedMap] = React.useState<Record<string, boolean>>({});
  const [readingDoc, setReadingDoc] = React.useState<LegalDocumentVersion | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Reset checkboxes to UNCHECKED whenever the required document versions change
  React.useEffect(() => {
    setCheckedMap({});
    setError(null);
  }, [pendingItems.map((i) => `${i.doc_type}:${i.document.version_number}`).join("|")]);

  if (!pendingItems || pendingItems.length === 0) return null;

  const allChecked = pendingItems.every((item) => {
    const key = `${item.doc_type}:${item.document.version_number}`;
    return Boolean(checkedMap[key]);
  });

  const handleConfirm = async () => {
    if (!allChecked || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onAccept(
        pendingItems.map((item) => ({
          doc_type: item.doc_type,
          version_number: item.document.version_number,
        })),
      );
    } catch (err: any) {
      setError(
        err?.message || "تعذر تسجيل موافقتك حالياً. يرجى التحقق من اتصال الإنترنت والمحاولة مجدداً.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[90] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-consent-gate-title"
      >
        <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full overflow-hidden border border-slate-200 max-h-[92vh] flex flex-col">
          <div className="px-5 sm:px-6 py-5 bg-slate-900 text-white">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-400/30 flex items-center justify-center shrink-0">
                <ShieldCheckIcon className="w-6 h-6 text-amber-300" />
              </div>
              <div>
                <h2
                  id="legal-consent-gate-title"
                  className="text-lg font-bold leading-snug"
                >
                  تحديث الوثائق القانونية للمنصة
                </h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  يرجى الاطلاع والموافقة على الإصدار المحدث للمتابعة في استخدام التطبيق
                </p>
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6 overflow-y-auto space-y-4">
            <p className="text-sm text-slate-600 leading-relaxed">
              تم نشر إصدار جديد من الوثائق القانونية التالية. لا يُعد تسجيل الدخول أو عرض الوثيقة موافقة تلقائية؛ يرجى قراءة كل وثيقة وتأكيد موافقتك الصريحة أدناه.
            </p>

            <div className="space-y-3">
              {pendingItems.map((item) => {
                const key = `${item.doc_type}:${item.document.version_number}`;
                const checked = Boolean(checkedMap[key]);
                const label = item.document.title || LEGAL_DOC_LABELS[item.doc_type];

                return (
                  <div
                    key={key}
                    className={`rounded-xl border p-4 transition-colors ${
                      checked
                        ? "border-blue-300 bg-blue-50/60"
                        : "border-slate-200 bg-slate-50/70"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3 mb-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        {item.doc_type === "privacy" ? (
                          <ShieldCheckIcon className="w-5 h-5 text-blue-600 shrink-0" />
                        ) : (
                          <DocumentTextIcon className="w-5 h-5 text-indigo-600 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-slate-900 truncate">
                            {label}
                          </h3>
                          <p className="text-[11px] text-slate-500">
                            الإصدار {item.document.version_number} ·{" "}
                            {formatLegalDate(
                              item.document.published_at || item.document.updated_at,
                            )}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReadingDoc(item.document)}
                        className="px-3 py-1.5 text-xs font-bold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg shrink-0 transition-colors"
                      >
                        قراءة النص
                      </button>
                    </div>

                    {item.document.summary && (
                      <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-2 mb-3">
                        <span className="font-bold text-slate-700">ملخص التحديث: </span>
                        {item.document.summary}
                      </p>
                    )}

                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setCheckedMap((prev) => ({
                            ...prev,
                            [key]: e.target.checked,
                          }))
                        }
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
                      />
                      <span className="text-xs sm:text-sm font-semibold text-slate-800">
                        {item.doc_type === "privacy"
                          ? `أوافق على سياسة الخصوصية وحماية البيانات (الإصدار ${item.document.version_number}).`
                          : `أوافق على شروط الاستخدام وإخلاء المسؤولية القانونية (الإصدار ${item.document.version_number}).`}
                      </span>
                    </label>
                  </div>
                );
              })}
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700">
                {error}
              </div>
            )}
          </div>

          <div className="px-5 sm:px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={onLogout}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 rounded-lg border border-red-200 transition-colors disabled:opacity-50"
            >
              <PowerIcon className="w-4 h-4" />
              تسجيل الخروج
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!allChecked || submitting}
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting ? (
                <>
                  <ArrowPathIcon className="w-4 h-4 animate-spin" />
                  جاري تسجيل الموافقة...
                </>
              ) : (
                "أوافق وأتابع إلى التطبيق"
              )}
            </button>
          </div>
        </div>
      </div>

      <LegalDocumentModal
        isOpen={Boolean(readingDoc)}
        onClose={() => setReadingDoc(null)}
        document={readingDoc}
      />
    </>
  );
};

export default LegalConsentGateModal;
