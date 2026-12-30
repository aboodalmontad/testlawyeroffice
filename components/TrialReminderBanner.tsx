import * as React from "react";
import type { Profile, SubscriptionNotificationRecord } from "../types";
import { get_supabase_client } from "../supabaseClient";
import {
  getPackageLabelArabic,
  getPhoneVerificationMeta,
  getTrialCountdownInfo,
} from "../utils/subscriptionUtils";
import {
  acknowledgeTrialNotification,
  ensureTrialMilestoneLogged,
  submitPaidSubscriptionRequest,
} from "../utils/trialNotifications";
import {
  ClockIcon,
  ExclamationTriangleIcon,
  CheckCircleIcon,
  XMarkIcon,
  ShareIcon,
} from "./icons";

const PLATFORM_WHATSAPP_NUMBER = "963958932922";

interface TrialReminderBannerProps {
  user_profile: Partial<Profile> | null | undefined;
  is_offline?: boolean;
  on_open_verify_phone?: () => void;
  on_contact_admin?: (message: string, phone: string) => void;
  on_notify?: (message: string, type?: "info" | "success" | "warning") => void;
}

const formatEndDateDisplay = (raw?: string | null): string => {
  if (!raw) return "—";
  const str = String(raw).trim();
  const ymdMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymdMatch) {
    return `${ymdMatch[3]}-${ymdMatch[2]}-${ymdMatch[1]}`;
  }
  try {
    const dt = new Date(str);
    if (Number.isNaN(dt.getTime())) return str;
    const day = String(dt.getDate()).padStart(2, "0");
    const month = String(dt.getMonth() + 1).padStart(2, "0");
    const year = dt.getFullYear();
    return `${day}-${month}-${year}`;
  } catch {
    return str;
  }
};

export const TrialReminderBanner: React.FC<TrialReminderBannerProps> = ({
  user_profile,
  is_offline = false,
  on_open_verify_phone,
  on_contact_admin,
  on_notify,
}) => {
  const [activeRecord, setActiveRecord] =
    React.useState<SubscriptionNotificationRecord | null>(null);
  const [history, setHistory] = React.useState<SubscriptionNotificationRecord[]>(
    [],
  );
  const [dismissedInSession, setDismissedInSession] = React.useState(false);
  const [welcomeAllowed, setWelcomeAllowed] = React.useState(false);
  const [welcomeDismissed, setWelcomeDismissed] = React.useState(false);
  const [showHistory, setShowHistory] = React.useState(false);
  const [requestingUpgrade, setRequestingUpgrade] = React.useState(false);

  const countdown = React.useMemo(
    () => getTrialCountdownInfo(user_profile),
    [user_profile],
  );
  const phoneMeta = React.useMemo(
    () => getPhoneVerificationMeta(user_profile),
    [user_profile],
  );

  const isMainTrialLawyer = Boolean(
    user_profile &&
      user_profile.role !== "admin" &&
      !user_profile.lawyer_id &&
      countdown.isTrial,
  );

  React.useEffect(() => {
    if (!isMainTrialLawyer || !user_profile?.id) return;
    let cancelled = false;
    const supabase = get_supabase_client();

    ensureTrialMilestoneLogged(supabase, user_profile, {
      isOffline: is_offline,
    }).then((res) => {
      if (cancelled) return;
      setActiveRecord(res.activeRecord);
      setHistory(res.history);
      if (res.isNewlyCreated && res.activeRecord && on_notify) {
        on_notify(
          res.activeRecord.title,
          res.activeMilestone?.milestone.severity === "info"
            ? "info"
            : "warning",
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    isMainTrialLawyer,
    user_profile?.id,
    user_profile?.mobile_verified,
    user_profile?.trial_ends_at,
    user_profile?.subscription_end_date,
    user_profile?.subscription_phase,
    user_profile?.subscription_status,
    is_offline,
  ]);

  const welcomeStorageKey = user_profile?.id
    ? `lawyerAppTrialWelcomeSeen_v1_${user_profile.id}`
    : null;
  const welcomeSessionKey = user_profile?.id
    ? `lawyerAppTrialWelcomeSession_v1_${user_profile.id}`
    : null;

  React.useEffect(() => {
    if (
      !isMainTrialLawyer ||
      !user_profile?.id ||
      !welcomeStorageKey ||
      !welcomeSessionKey ||
      phoneMeta.verified
    ) {
      setWelcomeAllowed(false);
      return;
    }

    try {
      const sessionState = sessionStorage.getItem(welcomeSessionKey);
      if (sessionState === "dismissed") {
        setWelcomeAllowed(false);
        return;
      }
      if (sessionState === "active") {
        setWelcomeAllowed(true);
        return;
      }

      const alreadySeen = localStorage.getItem(welcomeStorageKey);
      if (!alreadySeen) {
        // First login only: keep visible for this session and suppress on future logins
        localStorage.setItem(welcomeStorageKey, new Date().toISOString());
        sessionStorage.setItem(welcomeSessionKey, "active");
        setWelcomeAllowed(true);
      } else {
        setWelcomeAllowed(false);
      }
    } catch {
      setWelcomeAllowed(false);
    }
  }, [
    isMainTrialLawyer,
    user_profile?.id,
    welcomeStorageKey,
    welcomeSessionKey,
    phoneMeta.verified,
  ]);

  if (!isMainTrialLawyer || !user_profile) return null;

  const daysRemaining = countdown.daysRemaining;
  const shouldShowAlertBanner =
    daysRemaining !== null &&
    daysRemaining <= 14 &&
    !dismissedInSession &&
    (!activeRecord || activeRecord.status !== "read" || daysRemaining <= 3);

  const handleDismissWelcome = () => {
    setWelcomeDismissed(true);
    setWelcomeAllowed(false);
    if (welcomeSessionKey) {
      try {
        sessionStorage.setItem(welcomeSessionKey, "dismissed");
      } catch {
        // ignore storage errors
      }
    }
  };

  // First-login welcome notice when >14 days remain on trial and phone is unverified.
  // Subsequent logins stay quiet until the scheduled milestone reminders (14, 7, 3, 1, 0 days).
  if (!shouldShowAlertBanner) {
    if (phoneMeta.verified || !welcomeAllowed || welcomeDismissed) return null;
    return (
      <div
        dir="rtl"
        className="mb-3 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 no-print"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <ExclamationTriangleIcon className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            أنت ضمن <strong>فترة تجريبية مجانية</strong> (حتى{" "}
            <strong dir="ltr" className="inline-block">
              {formatEndDateDisplay(countdown.endsAt)}
            </strong>
            ) — حالة هاتفك: <strong>رقم هاتف غير موثّق</strong>. التوثيق شرط للانتقال إلى{" "}
            <strong>الاشتراك المدفوع</strong>.
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {on_open_verify_phone && (
            <button
              type="button"
              onClick={on_open_verify_phone}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold transition-colors shrink-0"
            >
              توثيق رقم الهاتف
            </button>
          )}
          <button
            type="button"
            onClick={handleDismissWelcome}
            className="p-1.5 rounded-lg text-amber-800 hover:bg-amber-200/60 transition-colors"
            title="إغلاق الرسالة"
            aria-label="إغلاق الرسالة"
          >
            <XMarkIcon className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  const isUrgent = daysRemaining <= 3;
  const isWarning = daysRemaining > 3 && daysRemaining <= 7;
  const formattedEnd = formatEndDateDisplay(countdown.endsAt);
  const pkgLabel = getPackageLabelArabic(user_profile.subscription_package_id);

  const handleDismiss = async () => {
    setDismissedInSession(true);
    if (activeRecord && user_profile.id) {
      const supabase = get_supabase_client();
      const updated = await acknowledgeTrialNotification(
        supabase,
        user_profile.id,
        activeRecord.milestone_key,
        { isOffline: is_offline },
      );
      setHistory(updated);
      setActiveRecord((prev) => (prev ? { ...prev, status: "read" } : prev));
    }
  };

  const handleRequestPaid = async () => {
    setRequestingUpgrade(true);
    try {
      const supabase = get_supabase_client();
      if (supabase && !is_offline) {
        const res = await submitPaidSubscriptionRequest(supabase, "upgrade");
        if (on_notify) on_notify(res.message, res.ok ? "success" : "warning");
      }

      const verifyNote = phoneMeta.verified
        ? "رقم الهاتف موثّق وجاهز للتفعيل."
        : "ملاحظة: رقم الهاتف غير موثّق بعد وأرغب بإتمام توثيقه لتفعيل الاشتراك المدفوع.";
      const message = `مرحباً إدارة منصة مكتب المحامي،\nأرغب في الانتقال من الفترة التجريبية المجانية إلى الاشتراك المدفوع.\nالاسم: ${user_profile.full_name || "محامٍ"}\nرقم الهاتف: ${user_profile.mobile_number || "غير محدد"}\nالباقة الحالية: ${pkgLabel}\nتاريخ انتهاء التجربة: ${formattedEnd} (متبقي ${daysRemaining} يوم)\n${verifyNote}`;

      if (on_contact_admin) {
        on_contact_admin(message, PLATFORM_WHATSAPP_NUMBER);
      } else {
        window.open(
          `https://wa.me/${PLATFORM_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`,
          "_blank",
          "noopener,noreferrer",
        );
      }
    } finally {
      setRequestingUpgrade(false);
    }
  };

  const wrapperColor = isUrgent
    ? "border-red-300 bg-red-50 text-red-950"
    : isWarning
      ? "border-amber-300 bg-amber-50 text-amber-950"
      : "border-sky-300 bg-sky-50 text-sky-950";

  const barColor = isUrgent
    ? "bg-red-500"
    : isWarning
      ? "bg-amber-500"
      : "bg-sky-600";

  return (
    <div
      dir="rtl"
      className={`mb-4 rounded-2xl border p-4 shadow-sm no-print ${wrapperColor}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              isUrgent
                ? "bg-red-100 text-red-700"
                : isWarning
                  ? "bg-amber-100 text-amber-700"
                  : "bg-sky-100 text-sky-700"
            }`}
          >
            {isUrgent ? (
              <ExclamationTriangleIcon className="w-6 h-6" />
            ) : (
              <ClockIcon className="w-6 h-6" />
            )}
          </div>
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm sm:text-base font-extrabold">
                {activeRecord?.title ||
                  `تنبيه الفترة التجريبية المجانية (${daysRemaining} يوم متبقٍ)`}
              </h4>
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${phoneMeta.badgeClass}`}
              >
                {phoneMeta.label}
              </span>
            </div>
            <p className="text-xs sm:text-sm leading-relaxed opacity-90">
              {activeRecord?.message ||
                `بقي ${daysRemaining} يوم على تاريخ انتهاء التجربة (${formattedEnd}). يمكنك توثيق رقم هاتفك والانتقال إلى الاشتراك المدفوع دون فقدان أي بيانات.`}
            </p>
            <div className="text-[11px] font-semibold opacity-80 flex flex-wrap gap-x-4 gap-y-1">
              <span>الباقة الحالية: {pkgLabel}</span>
              <span>تاريخ انتهاء التجربة: {formattedEnd}</span>
              <span>الفترة التجريبية المجانية: شهران (60 يوماً)</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          className="p-1.5 rounded-lg hover:bg-black/5 transition-colors shrink-0"
          title="إخفاء هذا التنبيه"
          aria-label="إخفاء التنبيه"
        >
          <XMarkIcon className="w-5 h-5" />
        </button>
      </div>

      {/* 60-day trial progress bar */}
      <div className="mt-3 space-y-1">
        <div className="flex items-center justify-between text-[11px] font-bold opacity-80">
          <span>تقدّم الفترة التجريبية (60 يوماً)</span>
          <span>متبقي {daysRemaining} يوم</span>
        </div>
        <div className="w-full h-2 rounded-full bg-white/80 overflow-hidden border border-black/5">
          <div
            className={`h-full rounded-full transition-all ${barColor}`}
            style={{ width: `${countdown.progressPercent}%` }}
          />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!phoneMeta.verified && on_open_verify_phone && (
          <button
            type="button"
            onClick={on_open_verify_phone}
            className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-sm transition-colors"
          >
            توثيق رقم الهاتف الآن
          </button>
        )}
        {phoneMeta.verified && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-100 text-emerald-800 text-xs font-bold border border-emerald-200">
            <CheckCircleIcon className="w-4 h-4" />
            جاهز للاشتراك المدفوع
          </span>
        )}
        <button
          type="button"
          onClick={handleRequestPaid}
          disabled={requestingUpgrade}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm disabled:opacity-60 transition-colors"
        >
          <ShareIcon className="w-4 h-4" />
          الانتقال إلى الاشتراك المدفوع
        </button>
        {history.length > 0 && (
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="px-3 py-2 rounded-xl bg-white/80 hover:bg-white border border-black/10 text-xs font-bold transition-colors"
          >
            {showHistory ? "إخفاء سجل التنبيهات" : `سجل التنبيهات (${history.length})`}
          </button>
        )}
      </div>

      {showHistory && history.length > 0 && (
        <div className="mt-3 rounded-xl bg-white/90 border border-black/10 p-3 space-y-2 text-xs">
          <div className="font-extrabold text-slate-800">
            سجل تنبيهات الفترة التجريبية المرسلة:
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {history.map((item) => (
              <div
                key={item.id || item.milestone_key}
                className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 border border-slate-200"
              >
                <div className="font-semibold text-slate-800">{item.title}</div>
                <div className="text-[11px] text-slate-500 flex items-center gap-2">
                  <span>{formatEndDateDisplay(item.sent_at)}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold ${
                      item.status === "read"
                        ? "bg-slate-200 text-slate-700"
                        : "bg-sky-100 text-sky-800"
                    }`}
                  >
                    {item.status === "read" ? "مقروء" : "مُرسل"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default TrialReminderBanner;
