import * as React from "react";
import { ShieldCheckIcon, XMarkIcon, DocumentTextIcon } from "./icons";
import {
  formatLegalDate,
  LEGAL_DOC_LABELS,
  LegalDocumentVersion,
  parseLegalTextBlocks,
} from "../utils/legalDocuments";

interface LegalDocumentModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: LegalDocumentVersion | null;
  previewBadge?: string;
}

function renderBoldSegments(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

const LegalDocumentModal: React.FC<LegalDocumentModalProps> = ({
  isOpen,
  onClose,
  document,
  previewBadge,
}) => {
  React.useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isOpen, onClose]);

  if (!isOpen || !document) return null;

  const blocks = parseLegalTextBlocks(document.content);
  const title = document.title || LEGAL_DOC_LABELS[document.doc_type];

  return (
    <div
      className="fixed inset-0 z-[100] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-doc-modal-title"
    >
      <div
        className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 sm:px-6 py-4 bg-slate-900 text-white flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {document.doc_type === "privacy" ? (
                <ShieldCheckIcon className="w-5 h-5 text-amber-400 shrink-0" />
              ) : (
                <DocumentTextIcon className="w-5 h-5 text-amber-400 shrink-0" />
              )}
              <h3
                id="legal-doc-modal-title"
                className="text-base sm:text-lg font-bold leading-snug"
              >
                {title}
              </h3>
            </div>
            <div className="mt-1.5 flex items-center gap-2 flex-wrap text-xs text-slate-300">
              <span className="px-2 py-0.5 rounded bg-white/10 font-bold text-amber-300">
                الإصدار {document.version_number}
              </span>
              {previewBadge && (
                <span className="px-2 py-0.5 rounded bg-blue-500/30 text-blue-100 font-semibold">
                  {previewBadge}
                </span>
              )}
              <span>
                آخر تحديث: {formatLegalDate(document.published_at || document.updated_at)}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors shrink-0"
            aria-label="إغلاق"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        {document.summary && (
          <div className="px-5 sm:px-6 py-3 bg-blue-50 border-b border-blue-100 text-xs sm:text-sm text-blue-900">
            <span className="font-bold">ملخص الإصدار: </span>
            {document.summary}
          </div>
        )}

        <div className="p-5 sm:p-6 overflow-y-auto space-y-3 text-sm text-slate-700 leading-relaxed">
          {blocks.map((block, index) => {
            if (block.type === "heading") {
              return (
                <h4
                  key={index}
                  className="text-base font-bold text-slate-900 pt-3 first:pt-0 border-b border-slate-100 pb-1.5"
                >
                  {renderBoldSegments(block.text)}
                </h4>
              );
            }
            if (block.type === "list_item") {
              return (
                <div key={index} className="flex items-start gap-2.5 pr-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600 mt-2 shrink-0" />
                  <p className="flex-1">{renderBoldSegments(block.text)}</p>
                </div>
              );
            }
            return <p key={index}>{renderBoldSegments(block.text)}</p>;
          })}
        </div>

        <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            تطبيق مكتب المحامي · وثيقة قانونية معتمدة
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white text-sm font-bold rounded-lg transition-colors"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};

export default LegalDocumentModal;
