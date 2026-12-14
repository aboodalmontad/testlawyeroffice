import * as React from "react";
import {
  ArrowPathIcon,
  CheckCircleIcon,
  ClockIcon,
  NoSymbolIcon,
  PowerIcon,
  ShieldCheckIcon,
} from "../components/icons";

export type PendingApprovalStage =
  | "platform_activation"
  | "lawyer_acceptance"
  | "deactivated"
  | "admin_review";

interface PendingApprovalPageProps {
  onLogout: () => void;
  isAssistant?: boolean;
  needsPermissionsOnly?: boolean;
  stage?: PendingApprovalStage;
  lawyerName?: string;
  onRefreshStatus?: () => void;
  isRefreshing?: boolean;
}

const PendingApprovalPage: React.FC<PendingApprovalPageProps> = ({
  onLogout,
  isAssistant = false,
  needsPermissionsOnly = false,
  stage,
  lawyerName,
  onRefreshStatus,
  isRefreshing = false,
}) => {
  const effectiveStage: PendingApprovalStage =
    stage ||
    (isAssistant
      ? needsPermissionsOnly
        ? "lawyer_acceptance"
        : "platform_activation"
      : "admin_review");

  const renderHeaderIcon = () => {
    if (effectiveStage === "deactivated") {
      return (
        <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-red-100 text-red-600 flex items-center justify-center">
          <NoSymbolIcon className="w-9 h-9" />
        </div>
      );
    }
    if (effectiveStage === "lawyer_acceptance") {
      return (
        <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center">
          <ShieldCheckIcon className="w-9 h-9" />
        </div>
      );
    }
    return (
      <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center">
        <ClockIcon className="w-9 h-9" />
      </div>
    );
  };

  const title =
    effectiveStage === "deactivated"
      ? "تم إيقاف دخولك إلى المكتب"
      : effectiveStage === "lawyer_acceptance"
        ? "بانتظار قبول المحامي ومنح الصلاحيات"
        : effectiveStage === "platform_activation"
          ? "بانتظار تفعيل الحساب من إدارة المنصة"
          : "الحساب قيد المراجعة";

  const description =
    effectiveStage === "deactivated"
      ? `تم تعطيل دخولك${lawyerName ? ` إلى مكتب (${lawyerName})` : ""}. يرجى التواصل مع المحامي المدير أو إدارة المنصة.`
      : effectiveStage === "lawyer_acceptance"
        ? `تم تفعيل حسابك من قِبل إدارة المنصة بنجاح، وتم إعلام المحامي المدير${lawyerName ? ` (${lawyerName})` : ""} برغبتك في الدخول إلى مكتبه. ستتمكن من الدخول فور قبول المحامي ومنحك الصلاحيات المطلوبة وإضافتك إلى مكتبه.`
        : effectiveStage === "platform_activation"
          ? `تم تسجيل طلب انضمامك كمساعد${lawyerName ? ` إلى مكتب (${lawyerName})` : ""}. الخطوة الأولى هي تفعيل حسابك من قِبل إدارة المنصة، وبعدها سيتم إعلام المحامي المدير لقبول دخولك ومنحك الصلاحيات وإضافتك للمكتب.`
          : "شكراً لتسجيلك. تم إرسال طلبك إلى المسؤول للموافقة عليه. ستتمكن من الدخول إلى حسابك فور الموافقة.";

  return (
    <div
      className="flex items-center justify-center min-h-screen bg-gray-100 p-4"
      dir="rtl"
    >
      <div className="w-full max-w-md p-8 text-center bg-white rounded-xl shadow-md border border-gray-100">
        {renderHeaderIcon()}
        <h1 className="text-2xl font-bold text-gray-800">{title}</h1>
        <p className="mt-4 text-gray-600 leading-relaxed text-sm sm:text-base">
          {description}
        </p>

        {isAssistant && effectiveStage !== "deactivated" && (
          <div className="mt-6 text-right bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2.5 text-sm">
              {effectiveStage === "lawyer_acceptance" ? (
                <CheckCircleIcon className="w-5 h-5 text-emerald-600 shrink-0" />
              ) : (
                <ClockIcon className="w-5 h-5 text-amber-600 shrink-0" />
              )}
              <span
                className={
                  effectiveStage === "lawyer_acceptance"
                    ? "font-bold text-emerald-800"
                    : "font-bold text-amber-800"
                }
              >
                1. تفعيل الحساب من إدارة المنصة
                {effectiveStage === "lawyer_acceptance"
                  ? " (مكتمل)"
                  : " (قيد الانتظار)"}
              </span>
            </div>
            <div className="flex items-center gap-2.5 text-sm">
              <ShieldCheckIcon
                className={`w-5 h-5 shrink-0 ${
                  effectiveStage === "lawyer_acceptance"
                    ? "text-blue-600"
                    : "text-slate-400"
                }`}
              />
              <span
                className={
                  effectiveStage === "lawyer_acceptance"
                    ? "font-bold text-blue-800"
                    : "font-medium text-slate-500"
                }
              >
                2. موافقة المحامي المدير، منح الصلاحيات، والإضافة للمكتب
                {effectiveStage === "lawyer_acceptance" ? " (قيد الانتظار)" : ""}
              </span>
            </div>
          </div>
        )}

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          {onRefreshStatus && (
            <button
              type="button"
              onClick={onRefreshStatus}
              disabled={isRefreshing}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors"
            >
              <ArrowPathIcon
                className={`w-4 h-4 ${isRefreshing ? "animate-spin" : ""}`}
              />
              <span>{isRefreshing ? "جاري التحقق..." : "تحديث حالة الطلب"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-gray-600 rounded-lg hover:bg-gray-700 transition-colors"
          >
            <PowerIcon className="w-5 h-5" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default PendingApprovalPage;
