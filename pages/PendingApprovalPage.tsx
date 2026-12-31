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
  | "rejected"
  | "admin_review";

interface PendingApprovalPageProps {
  onLogout: () => void;
  isAssistant?: boolean;
  needsPermissionsOnly?: boolean;
  stage?: PendingApprovalStage;
  lawyerName?: string;
  requestedPackageName?: string;
  rejectionReason?: string | null;
  mobileVerified?: boolean;
  onOpenVerifyPhone?: () => void;
  onRefreshStatus?: () => void;
  isRefreshing?: boolean;
}

const PendingApprovalPage: React.FC<PendingApprovalPageProps> = ({
  onLogout,
  isAssistant = false,
  needsPermissionsOnly = false,
  stage,
  lawyerName,
  requestedPackageName,
  rejectionReason,
  mobileVerified = false,
  onOpenVerifyPhone,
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
    if (effectiveStage === "deactivated" || effectiveStage === "rejected") {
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
    effectiveStage === "rejected"
      ? "تم رفض طلب الاشتراك"
      : effectiveStage === "deactivated"
        ? "تم إيقاف دخولك إلى المكتب"
        : effectiveStage === "lawyer_acceptance"
          ? "بانتظار قبول المحامي ومنح الصلاحيات"
          : effectiveStage === "platform_activation"
            ? "بانتظار تفعيل الحساب من إدارة المنصة"
            : "الحساب والاشتراك قيد المراجعة";

  const description =
    effectiveStage === "rejected"
      ? isAssistant
        ? `تم رفض طلب تفعيل حسابك للانضمام${lawyerName ? ` إلى مكتب (${lawyerName})` : ""} من قِبل إدارة المنصة.`
        : "نعتذر، لم تتم الموافقة على طلب تفعيل حسابك من قِبل إدارة المنصة. يرجى التواصل مع الإدارة للاستفسار أو إعادة المراجعة."
      : effectiveStage === "deactivated"
        ? `تم تعطيل دخولك${lawyerName ? ` إلى مكتب (${lawyerName})` : ""}. يرجى التواصل مع المحامي المدير أو إدارة المنصة.`
        : effectiveStage === "lawyer_acceptance"
          ? `تم تفعيل حسابك من المنصة فوراً بنجاح، وتم إعلام مدير المكتب${lawyerName ? ` (${lawyerName})` : ""} برغبتك في الدخول إلى مكتبه. ستتمكن من الدخول فور قبول مدير المكتب ومنحك الصلاحيات المطلوبة.${!mobileVerified ? " كما يُرجى توثيق رقم جوالك عبر رمز واتساب بنفس الآلية المعتمدة." : ""}`
          : effectiveStage === "platform_activation"
            ? `تم تسجيل طلب انضمامك كمساعد${lawyerName ? ` إلى مكتب (${lawyerName})` : ""}. الخطوة الأولى هي تفعيل حسابك من قِبل إدارة المنصة، وبعدها سيتم إعلام المحامي المدير لقبول دخولك ومنحك الصلاحيات وإضافتك للمكتب.`
            : "شكراً لتسجيلك. تم حفظ طلب اشتراكك وإرساله إلى إدارة المنصة للمراجعة والتفعيل. ستتمكن من الدخول فور اعتماد الباقة وتفعيل الحساب.";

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

        {!isAssistant && requestedPackageName && (
          <div className="mt-4 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-100 border border-slate-200 text-xs sm:text-sm font-bold text-slate-800">
            <span>الباقة المطلوبة:</span>
            <span className="text-[#9E7B2F]">{requestedPackageName}</span>
          </div>
        )}

        {effectiveStage === "rejected" && rejectionReason && (
          <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-right text-xs sm:text-sm text-rose-800">
            <span className="font-bold block mb-1">سبب الرفض / ملاحظة الإدارة:</span>
            <span>{rejectionReason}</span>
          </div>
        )}

        {!isAssistant && effectiveStage === "admin_review" && (
          <p className="mt-3 text-xs text-slate-500">
            لا يتم تفعيل الاشتراك تلقائياً بمجرد اختيار الباقة، وسيجري تفعيل الحساب وفق الباقة التي تعتمدها إدارة المنصة.
          </p>
        )}

        {isAssistant && effectiveStage !== "deactivated" && effectiveStage !== "rejected" && (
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
                1. تفعيل الحساب من المنصة
                {effectiveStage === "lawyer_acceptance"
                  ? " (تم تلقائياً)"
                  : " (قيد الانتظار)"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-sm">
              <div className="flex items-center gap-2.5">
                {mobileVerified ? (
                  <CheckCircleIcon className="w-5 h-5 text-emerald-600 shrink-0" />
                ) : (
                  <ClockIcon className="w-5 h-5 text-amber-600 shrink-0" />
                )}
                <span
                  className={
                    mobileVerified
                      ? "font-bold text-emerald-800"
                      : "font-bold text-amber-800"
                  }
                >
                  2. تأكيد رقم الجوال عبر واتساب
                  {mobileVerified ? " (موثّق)" : " (مطلوب)"}
                </span>
              </div>
              {!mobileVerified && onOpenVerifyPhone && (
                <button
                  type="button"
                  onClick={onOpenVerifyPhone}
                  className="px-2.5 py-1 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors shrink-0"
                >
                  تأكيد الآن
                </button>
              )}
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
                3. قبول مدير المكتب، منح الصلاحيات، والإضافة للمكتب
                {effectiveStage === "lawyer_acceptance" ? " (قيد الانتظار)" : ""}
              </span>
            </div>
          </div>
        )}

        {isAssistant &&
          effectiveStage !== "deactivated" &&
          effectiveStage !== "rejected" &&
          !mobileVerified &&
          onOpenVerifyPhone && (
            <div className="mt-4 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-right space-y-2.5">
              <p className="text-xs text-amber-900 leading-relaxed font-medium">
                حالة هاتفك: <strong>رقم هاتف غير موثّق</strong>. يرجى تأكيد رقم جوالك عبر رمز واتساب (بنفس خطة التحقق المعتمدة في المنصة).
              </p>
              <button
                type="button"
                onClick={onOpenVerifyPhone}
                className="w-full py-2.5 px-4 text-xs sm:text-sm font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors shadow-sm"
              >
                توثيق رقم الجوال الآن
              </button>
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
