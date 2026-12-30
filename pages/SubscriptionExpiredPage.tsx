import * as React from "react";
import type { Profile } from "../types";
import { get_supabase_client } from "../supabaseClient";
import {
  getPackageLabelArabic,
  getPhoneVerificationMeta,
} from "../utils/subscriptionUtils";
import { submitPaidSubscriptionRequest } from "../utils/trialNotifications";
import {
  ArrowPathIcon,
  ExclamationTriangleIcon,
  NoSymbolIcon,
  PowerIcon,
  ShieldCheckIcon,
  ShareIcon,
  CheckCircleIcon,
} from "../components/icons";

const PLATFORM_WHATSAPP_NUMBER = "963958932922";

export type SubscriptionBlockReason =
  | "expired"
  | "suspended"
  | "office_plan_downgraded"
  | "rejected";

interface SubscriptionExpiredPageProps {
  onLogout: () => void;
  isAssistant?: boolean;
  lawyerName?: string;
  reason?: SubscriptionBlockReason;
  userProfile?: Partial<Profile> | null;
  isTrialExpired?: boolean;
  rejectionReason?: string | null;
  onRefreshStatus?: () => void;
  isRefreshing?: boolean;
  onOpenVerifyPhone?: () => void;
}

const SubscriptionExpiredPage: React.FC<SubscriptionExpiredPageProps> = ({
  onLogout,
  isAssistant = false,
  lawyerName,
  reason = "expired",
  userProfile,
  isTrialExpired = false,
  rejectionReason,
  onRefreshStatus,
  isRefreshing = false,
  onOpenVerifyPhone,
}) => {
  const [requestNotice, setRequestNotice] = React.useState<string | null>(null);
  const [requesting, setRequesting] = React.useState(false);

  const officeLabel = lawyerName ? ` (${lawyerName})` : "";
  const phoneMeta = getPhoneVerificationMeta(userProfile);
  const pkgLabel = getPackageLabelArabic(userProfile?.subscription_package_id);

  const title =
    reason === "office_plan_downgraded"
      ? "تم إيقاف الوصول الجماعي للمكتب"
      : reason === "suspended"
        ? isAssistant
          ? "تم إيقاف اشتراك المكتب الرئيسي"
          : "اشتراك موقوف"
        : reason === "rejected"
          ? "طلب الاشتراك مرفوض"
          : isAssistant
            ? "انتهى اشتراك المكتب الرئيسي"
            : isTrialExpired
              ? "انتهت الفترة التجريبية المجانية"
              : "انتهى الاشتراك المدفوع";

  const description =
    reason === "office_plan_downgraded"
      ? `تم تحويل باقة المكتب الرئيسي${officeLabel} إلى «اشتراك فردي»، لذلك تم إيقاف وصول حسابات المساعدين مؤقتاً وفق حالة الاشتراك الجديدة.`
      : reason === "suspended"
        ? isAssistant
          ? `تم إيقاف أو تعليق اشتراك المكتب الرئيسي${officeLabel} من قِبل إدارة المنصة. لا يمكن استخدام بيانات المكتب حالياً حتى إعادة تفعيل اشتراك المكتب.`
          : "تم إيقاف أو تعليق اشتراكك من قِبل إدارة المنصة مؤقتاً. يرجى التواصل مع الإدارة لإعادة التفعيل."
        : reason === "rejected"
          ? "تم رفض طلب تفعيل الاشتراك من قِبل إدارة المنصة. يرجى التواصل مع الإدارة لمراجعة الطلب."
          : isAssistant
            ? `لقد انتهت صلاحية اشتراك المكتب الرئيسي${officeLabel}. لا يمكن لحسابات المساعدين الاستمرار في استخدام بيانات المكتب حتى يقوم المحامي المدير بتجديد الاشتراك أو الانتقال إلى الاشتراك المدفوع.`
            : isTrialExpired
              ? "انتهت مدتك التجريبية المجانية (شهران / 60 يوماً). للانتقال إلى الاشتراك المدفوع واستعادة الوصول الكامل، يرجى توثيق رقم هاتفك إن لم يكن موثّقاً والتواصل مع إدارة المنصة."
              : "انتهت صلاحية اشتراكك المدفوع في التطبيق. يرجى التواصل مع إدارة المنصة لتجديد الاشتراك واستعادة الوصول إلى حسابك.";

  const iconBgClass =
    reason === "office_plan_downgraded"
      ? "bg-slate-100 text-slate-700"
      : reason === "suspended"
        ? "bg-orange-100 text-orange-600"
        : "bg-red-100 text-red-600";

  const handleRequestPaidOrRenew = async () => {
    setRequesting(true);
    setRequestNotice(null);
    try {
      const supabase = get_supabase_client();
      if (supabase && !isAssistant) {
        const res = await submitPaidSubscriptionRequest(
          supabase,
          isTrialExpired ? "upgrade" : "renewal",
        );
        setRequestNotice(res.message);
      }

      const verifyNote = phoneMeta.verified
        ? "رقم الهاتف موثّق وجاهز للتفعيل."
        : "ملاحظة: رقم الهاتف غير موثّق بعد وأرغب بإتمام توثيقه لتفعيل الاشتراك المدفوع.";
      const message = `مرحباً إدارة منصة مكتب المحامي،\n${
        isTrialExpired
          ? "انتهت الفترة التجريبية المجانية وأرغب في الانتقال إلى الاشتراك المدفوع."
          : "أرغب في تجديد اشتراكي المدفوع واستعادة الوصول لحسابي."
      }\nالاسم: ${userProfile?.full_name || "محامٍ"}\nرقم الهاتف: ${userProfile?.mobile_number || "غير محدد"}\nالباقة: ${pkgLabel}\n${verifyNote}`;

      window.open(
        `https://wa.me/${PLATFORM_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`,
        "_blank",
        "noopener,noreferrer",
      );
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div
      className="flex items-center justify-center min-h-screen bg-gray-100 p-4"
      dir="rtl"
    >
      <div className="w-full max-w-lg p-6 sm:p-8 text-center bg-white rounded-2xl shadow-md border border-gray-200 space-y-4">
        <div
          className={`mx-auto flex items-center justify-center h-14 w-14 rounded-full ${iconBgClass}`}
        >
          {reason === "office_plan_downgraded" ? (
            <ShieldCheckIcon className="h-7 w-7" aria-hidden="true" />
          ) : reason === "suspended" || reason === "rejected" ? (
            <NoSymbolIcon className="h-7 w-7" aria-hidden="true" />
          ) : (
            <ExclamationTriangleIcon className="h-7 w-7" aria-hidden="true" />
          )}
        </div>

        <h1 className="text-2xl font-bold text-gray-800">{title}</h1>
        <p className="text-gray-600 leading-relaxed text-sm sm:text-base">
          {description}
        </p>

        {/* Clear zero-data-loss assurance */}
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-right text-xs sm:text-sm text-emerald-900 leading-relaxed">
          <div className="flex items-start gap-2">
            <CheckCircleIcon className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              <strong>جميع بياناتك محفوظة بالكامل:</strong> لن يتم حذف أي موكلين أو قضايا أو جلسات أو وثائق أو حسابات مساعدين أو صلاحيات. عند تجديد الاشتراك أو تفعيل الاشتراك المدفوع ستُستعاد كافة صلاحيات المكتب تلقائياً.
            </span>
          </div>
        </div>

        {/* Phone verification status reminder for main lawyer */}
        {!isAssistant && userProfile && reason === "expired" && (
          <div
            className={`p-3.5 rounded-xl border text-right text-xs sm:text-sm leading-relaxed ${
              phoneMeta.verified
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-amber-50 border-amber-200 text-amber-900"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">حالة توثيق الهاتف: {phoneMeta.label}</span>
              {!phoneMeta.verified && onOpenVerifyPhone && (
                <button
                  type="button"
                  onClick={onOpenVerifyPhone}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs transition-colors"
                >
                  توثيق رقم الهاتف الآن
                </button>
              )}
            </div>
            {!phoneMeta.verified && (
              <p className="mt-1.5 text-xs">
                توثيق رقم الهاتف شرط أساسي قبل أن تتمكن إدارة المنصة من تفعيل الاشتراك المدفوع لحسابك.
              </p>
            )}
          </div>
        )}

        {rejectionReason && (reason === "suspended" || reason === "rejected") && (
          <div className="p-3 rounded-xl bg-orange-50 border border-orange-200 text-right text-xs sm:text-sm text-orange-900">
            <span className="font-bold block mb-1">ملاحظة إدارة المنصة:</span>
            <span>{rejectionReason}</span>
          </div>
        )}

        {requestNotice && (
          <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-right text-xs text-blue-900 font-semibold">
            {requestNotice}
          </div>
        )}

        <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
          {!isAssistant && reason !== "rejected" && (
            <button
              type="button"
              onClick={handleRequestPaidOrRenew}
              disabled={requesting}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 disabled:opacity-60 transition-colors"
            >
              <ShareIcon className="w-4 h-4" />
              <span>
                {isTrialExpired
                  ? "الانتقال إلى الاشتراك المدفوع"
                  : "تجديد الاشتراك عبر واتساب"}
              </span>
            </button>
          )}
          {onRefreshStatus && (
            <button
              type="button"
              onClick={onRefreshStatus}
              disabled={isRefreshing}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-60 transition-colors"
            >
              <ArrowPathIcon
                className={`w-4 h-4 ${isRefreshing ? "animate-spin" : ""}`}
              />
              <span>{isRefreshing ? "جاري التحقق..." : "تحديث حالة الاشتراك"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-gray-600 rounded-xl hover:bg-gray-700 transition-colors"
          >
            <PowerIcon className="w-5 h-5" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default SubscriptionExpiredPage;
