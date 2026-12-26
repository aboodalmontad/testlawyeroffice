import * as React from "react";
import { ShieldCheck, X, Calendar, FileText, AlertCircle } from "lucide-react";
import {
  fetchActiveLegalDocuments,
  formatLegalDate,
  LEGAL_DOC_META,
  LegalDocType,
  LegalDocumentRecord,
  parseLegalContentBlocks,
} from "../utils/legalDocuments";

export const LegalContentRenderer: React.FC<{ content: string }> = ({
  content,
}) => {
  const blocks = React.useMemo(
    () => parseLegalContentBlocks(content),
    [content],
  );

  if (blocks.length === 0) {
    return (
      <p className="text-sm text-slate-500 italic">لا يوجد محتوى نصي حالياً.</p>
    );
  }

  return (
    <div className="space-y-3 text-slate-700 leading-8 text-sm sm:text-[15px]">
      {blocks.map((block, index) => {
        switch (block.type) {
          case "h1":
            return (
              <h4
                key={index}
                className="font-display text-base sm:text-lg font-extrabold text-[#0B192C] pt-3 pb-1 border-b border-slate-200"
              >
                {block.text}
              </h4>
            );
          case "h2":
            return (
              <h5
                key={index}
                className="font-display text-sm sm:text-base font-bold text-[#0B192C] pt-2"
              >
                {block.text}
              </h5>
            );
          case "bullet":
            return (
              <div key={index} className="flex items-start gap-2.5 pr-1">
                <span className="mt-2.5 w-1.5 h-1.5 rounded-full bg-[#C69C43] shrink-0" />
                <p className="flex-1">{block.text}</p>
              </div>
            );
          case "numbered":
            return (
              <div key={index} className="flex items-start gap-2 pr-1">
                <span className="font-bold text-[#9E7B2F] shrink-0 tabular-nums">
                  {block.marker}
                </span>
                <p className="flex-1">{block.text}</p>
              </div>
            );
          default:
            return (
              <p key={index} className="whitespace-pre-line">
                {block.text}
              </p>
            );
        }
      })}
    </div>
  );
};

interface LegalDocumentModalProps {
  docType: LegalDocType;
  /** Optional explicit document for admin live preview or specific historical version */
  document?: LegalDocumentRecord | null;
  isPreview?: boolean;
  onClose: () => void;
}

const LegalDocumentModal: React.FC<LegalDocumentModalProps> = ({
  docType,
  document: providedDoc,
  isPreview = false,
  onClose,
}) => {
  const [doc, setDoc] = React.useState<LegalDocumentRecord | null>(
    providedDoc ?? null,
  );
  const [loading, setLoading] = React.useState<boolean>(
    providedDoc === undefined,
  );
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (providedDoc !== undefined) {
      setDoc(providedDoc);
      setLoading(false);
      setError(null);
      return;
    }

    let mounted = true;
    setLoading(true);
    setError(null);

    fetchActiveLegalDocuments()
      .then((bundle) => {
        if (!mounted) return;
        setDoc(bundle[docType]);
      })
      .catch((err: any) => {
        if (!mounted) return;
        setError(err?.message || "تعذر تحميل الوثيقة القانونية.");
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [docType, providedDoc]);

  const meta = LEGAL_DOC_META[docType];

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      dir="rtl"
    >
      <div
        className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 bg-[#0B192C] text-white flex items-start justify-between gap-4 border-b-2 border-[#C69C43]">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/10 text-[#DFB968] flex items-center justify-center shrink-0 mt-0.5">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base sm:text-lg font-extrabold leading-snug">
                  {doc?.title || meta.label}
                </h3>
                {isPreview && (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-400/20 text-[#DFB968] border border-[#DFB968]/40">
                    معاينة
                  </span>
                )}
              </div>
              {doc && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 mt-1">
                  <span className="inline-flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5 text-[#DFB968]" />
                    الإصدار: <strong className="text-white">{doc.version}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-[#DFB968]" />
                    آخر تحديث:{" "}
                    {formatLegalDate(doc.published_at || doc.updated_at)}
                  </span>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto flex-1 bg-white">
          {loading ? (
            <div className="py-12 text-center space-y-3">
              <div className="w-8 h-8 border-2 border-[#C69C43] border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-sm text-slate-500 font-medium">
                جاري تحميل الوثيقة القانونية...
              </p>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-3 text-sm">
              <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{error}</p>
            </div>
          ) : !doc ? (
            <div className="py-12 text-center space-y-3">
              <FileText className="w-10 h-10 text-slate-300 mx-auto" />
              <h4 className="font-bold text-slate-700 text-base">
                لم يتم نشر هذه الوثيقة بعد
              </h4>
              <p className="text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                ستظهر {meta.label} المعتمدة هنا فور نشرها من قِبل إدارة المنصة.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {doc.summary_of_changes && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-700">
                  <span className="font-bold text-[#0B192C]">
                    ملخص التحديثات في هذا الإصدار:{" "}
                  </span>
                  <span>{doc.summary_of_changes}</span>
                </div>
              )}

              <LegalContentRenderer content={doc.content} />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500 truncate">
            {meta.shortLabel} · تطبيق مكتب المحامي
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-[#0B192C] hover:bg-[#132642] text-white text-sm font-bold transition-colors"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};

export default LegalDocumentModal;
