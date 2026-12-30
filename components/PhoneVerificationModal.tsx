import * as React from "react";
import { get_supabase_client } from "../supabaseClient";
import type { Profile } from "../types";
import {
  CheckCircleIcon,
  ExclamationCircleIcon,
  XMarkIcon,
  ArrowPathIcon,
  ShareIcon,
} from "./icons";

const PLATFORM_WHATSAPP_NUMBER = "963958932922";

interface PhoneVerificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: Partial<Profile> | null | undefined;
  onVerified?: () => Promise<void> | void;
  onOpenWhatsApp?: (text: string, phone: string) => void;
}

export const PhoneVerificationModal: React.FC<PhoneVerificationModalProps> = ({
  isOpen,
  onClose,
  profile,
  onVerified,
  onOpenWhatsApp,
}) => {
  const [otpInput, setOtpInput] = React.useState("");
  const [issuedCode, setIssuedCode] = React.useState<string | null>(null);
  const [loadingRequest, setLoadingRequest] = React.useState(false);
  const [loadingVerify, setLoadingVerify] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [verifiedDone, setVerifiedDone] = React.useState(false);

  React.useEffect(() => {
    if (isOpen) {
      setError(null);
      setMessage(null);
      setOtpInput("");
      setIssuedCode(null);
      setVerifiedDone(Boolean(profile?.mobile_verified));
    }
  }, [isOpen, profile?.mobile_verified]);

  if (!isOpen || !profile) return null;

  const isAlreadyVerified = verifiedDone || Boolean(profile.mobile_verified);

  const handleSendWhatsAppRequest = (code?: string | null) => {
    const codeLine = code ? `\nرمز التوثيق المؤقت: ${code}` : "";
    const text = `مرحباً إدارة منصة مكتب المحامي،\nأرغب في توثيق رقم هاتفي خلال الفترة التجريبية المجانية تمهيداً للاشتراك المدفوع.\nالاسم: ${profile.full_name || "محامٍ"}\nرقم الهاتف: ${profile.mobile_number || "غير محدد"}${codeLine}\nيرجى تأكيد وتزويد رمز توثيق رقم الهاتف. شكراً لكم.`;
    if (onOpenWhatsApp) {
      onOpenWhatsApp(text, PLATFORM_WHATSAPP_NUMBER);
      return;
    }
    const url = `https://wa.me/${PLATFORM_WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleRequestCode = async () => {
    const supabase = get_supabase_client();
    if (!supabase) {
      setError("يرجى الاتصال بالإنترنت لطلب رمز توثيق رقم الهاتف.");
      return;
    }
    setLoadingRequest(true);
    setError(null);
    setMessage(null);

    try {
      const { data, error: rpcErr } = await supabase.rpc(
        "request_mobile_verification_otp",
      );

      if (!rpcErr && data?.success) {
        if (data.already_verified) {
          setVerifiedDone(true);
          setMessage("رقم هاتفك موثّق مسبقاً.");
          if (onVerified) await onVerified();
          return;
        }
        setIssuedCode(data.otp_code || null);
        setMessage(
          data.rate_limited
            ? "تم إصدار رمز توثيق قبل قليل. يمكنك إرساله لإدارة المنصة عبر واتساب لتأكيده."
            : "تم تجهيز طلب توثيق رقم الهاتف بنجاح. أرسل الطلب لإدارة المنصة عبر واتساب ثم أدخل الرمز المستلم أدناه.",
        );
        handleSendWhatsAppRequest(data.otp_code || null);
        return;
      }

      if (
        rpcErr &&
        !/does not exist|could not find/i.test(String(rpcErr.message || ""))
      ) {
        throw new Error(rpcErr.message);
      }

      // Compatibility fallback if new RPC is not deployed yet
      if (profile.id) {
        const { error: legacyErr } = await supabase.rpc("generate_mobile_otp", {
          target_user_id: profile.id,
        });
        if (legacyErr && !/does not exist|could not find/i.test(legacyErr.message || "")) {
          throw new Error(legacyErr.message);
        }
      }
      setMessage(
        "تم فتح طلب التوثيق. راسل إدارة المنصة عبر واتساب لاستلام رمز توثيق رقم الهاتف المكون من 6 أرقام.",
      );
      handleSendWhatsAppRequest(null);
    } catch (err: any) {
      setError(err?.message || "تعذر طلب رمز التوثيق حالياً.");
    } finally {
      setLoadingRequest(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = otpInput.replace(/\D/g, "").slice(0, 6);
    if (clean.length !== 6) {
      setError("يرجى إدخال رمز التوثيق المكوّن من 6 أرقام.");
      return;
    }

    const supabase = get_supabase_client();
    if (!supabase) {
      setError("يرجى الاتصال بالإنترنت لإتمام توثيق رقم الهاتف.");
      return;
    }

    setLoadingVerify(true);
    setError(null);
    setMessage(null);

    try {
      const { data, error: rpcErr } = await supabase.rpc(
        "verify_mobile_otp_secure",
        { p_code: clean },
      );

      if (!rpcErr && data?.success) {
        setVerifiedDone(true);
        setMessage(
          data.message ||
            "تم توثيق رقم الهاتف بنجاح! حسابك جاهز الآن للانتقال إلى الاشتراك المدفوع.",
        );
        if (onVerified) await onVerified();
        return;
      }

      if (
        rpcErr &&
        !/does not exist|could not find/i.test(String(rpcErr.message || ""))
      ) {
        throw new Error(rpcErr.message);
      }

      // Compatibility fallback to existing verify_mobile_otp RPC
      const { data: legacyData, error: legacyErr } = await supabase.rpc(
        "verify_mobile_otp",
        {
          phone_number: profile.mobile_number || "",
          code_input: clean,
        },
      );
      if (legacyErr) {
        throw new Error(legacyErr.message || "رمز التوثيق غير صحيح.");
      }
      if (!legacyData) {
        throw new Error("رمز التوثيق غير صحيح أو منتهي الصلاحية.");
      }
      if (profile.id) {
        await supabase
          .from("profiles")
          .update({
            mobile_verified: true,
            updated_at: new Date().toISOString(),
          })
          .eq("id", profile.id);
      }
      setVerifiedDone(true);
      setMessage(
        "تم توثيق رقم الهاتف بنجاح! حسابك جاهز الآن للانتقال إلى الاشتراك المدفوع.",
      );
      if (onVerified) await onVerified();
    } catch (err: any) {
      setError(err?.message || "تعذر التحقق من الرمز. يرجى المحاولة مجدداً.");
    } finally {
      setLoadingVerify(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 bg-slate-50 border-b border-slate-200">
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">
              توثيق رقم الهاتف
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              الرقم المسجّل:{" "}
              <span dir="ltr" className="font-mono font-bold text-slate-800">
                {profile.mobile_number || "غير محدد"}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-800 transition-colors"
            aria-label="إغلاق"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {isAlreadyVerified ? (
            <div className="text-center py-6 space-y-3">
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircleIcon className="w-10 h-10" />
              </div>
              <h4 className="text-lg font-extrabold text-emerald-800">
                رقم الهاتف موثّق بنجاح
              </h4>
              <p className="text-sm text-slate-600 leading-relaxed">
                أصبح رقم هاتفك موثّقاً بالكامل، ويمكنك الآن الانتقال إلى الاشتراك المدفوع في أي وقت عبر إدارة المنصة دون أي عوائق.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm transition-colors"
              >
                حسناً
              </button>
            </div>
          ) : (
            <>
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900 leading-relaxed space-y-1.5">
                <div className="flex items-center gap-2 font-bold">
                  <ExclamationCircleIcon className="w-5 h-5 text-amber-600 shrink-0" />
                  <span>لماذا نطلب توثيق رقم الهاتف خلال التجربة؟</span>
                </div>
                <p>
                  حالة هاتفك الحالية هي <strong>رقم هاتف غير موثّق</strong>. يمكنك الاستمرار في استخدام جميع مزايا باقتك خلال الفترة التجريبية المجانية، لكن{" "}
                  <strong>توثيق رقم الهاتف شرط للانتقال إلى الاشتراك المدفوع</strong>.
                </p>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 font-semibold">
                  {error}
                </div>
              )}

              {message && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-800 font-semibold">
                  {message}
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleRequestCode}
                  disabled={loadingRequest}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-green-600 hover:bg-green-700 text-white font-bold text-sm shadow-sm disabled:opacity-60 transition-colors"
                >
                  {loadingRequest ? (
                    <ArrowPathIcon className="w-5 h-5 animate-spin" />
                  ) : (
                    <ShareIcon className="w-5 h-5" />
                  )}
                  <span>
                    طلب رمز توثيق رقم الهاتف عبر واتساب
                  </span>
                </button>
                {issuedCode && (
                  <p className="text-[11px] text-slate-600 text-center">
                    أُرسل طلبك لإدارة المنصة — أدخل رمز التحقق المؤكَّد بعد استلامه من الإدارة.
                  </p>
                )}
              </div>

              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-white px-3 text-slate-500 font-bold">
                    أدخل رمز التوثيق (6 أرقام)
                  </span>
                </div>
              </div>

              <form onSubmit={handleVerify} className="space-y-3">
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={otpInput}
                  onChange={(e) =>
                    setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="000000"
                  maxLength={6}
                  className="w-full text-center text-2xl sm:text-3xl font-black tracking-[0.45em] py-3.5 px-4 rounded-xl border-2 border-slate-200 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/15 outline-none bg-slate-50"
                  required
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={loadingVerify || otpInput.length !== 6}
                    className="flex-1 py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm disabled:opacity-50 transition-colors"
                  >
                    {loadingVerify ? (
                      <ArrowPathIcon className="w-5 h-5 animate-spin mx-auto" />
                    ) : (
                      "تأكيد وتوثيق رقم الهاتف"
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm transition-colors"
                  >
                    لاحقاً
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default PhoneVerificationModal;
