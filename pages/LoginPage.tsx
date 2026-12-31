import * as React from "react";
import Logo from "../components/Logo";
import { get_supabase_client } from "../supabaseClient";
import {
  check_supabase_schema,
  fetch_data_from_supabase,
  transform_remote_to_local,
} from "../hooks/useOnlineData";
import { get_db, DATA_STORE_NAME } from "../utils/db";
import { APP_VERSION, get_app_data_key } from "../hooks/useSupabaseData";
import {
  ExclamationCircleIcon,
  EyeIcon,
  EyeSlashIcon,
  ClipboardDocumentIcon,
  ClipboardDocumentCheckIcon,
  ArrowTopRightOnSquareIcon,
  CheckCircleIcon,
  UserGroupIcon,
  KeyIcon,
  ArrowPathIcon,
  ShareIcon,
  ClockIcon,
} from "../components/icons";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import {
  normalize_mobile_for_db,
  normalize_mobile_to_e164,
} from "../utils/mobileUtils";
import { to_input_date_string } from "../utils/dateUtils";
import type { Session as AuthSession, User } from "@supabase/supabase-js";
import {
  EMPTY_ASSISTANT_PERMISSIONS,
  SubscriptionPackageId,
} from "../types";
import {
  canAssistantAccessOffice,
  isAssistantAcceptedByLawyer,
  normalizePermissions,
} from "../utils/visibilityControl";
import {
  DEFAULT_SUBSCRIPTION_PACKAGES,
  fetchLandingConfig,
  SubscriptionPackage,
} from "../utils/landingConfig";
import {
  canJoinOfficeAsAssistant,
  getEffectiveSubscriptionStatus,
  getPackageLabelArabic,
  GROUP_PACKAGE_ID,
  SOLO_PACKAGE_ID,
} from "../utils/subscriptionUtils";
import LegalDocumentModal from "../components/LegalDocumentModal";
import {
  ActiveLegalDocumentsBundle,
  fetchActiveLegalDocuments,
  LegalDocType,
  recordBatchUserConsents,
} from "../utils/legalDocuments";
import {
  createOfflineAuthUser,
  listOfflineCredentials,
  migrateAndPurgeLegacyPlaintextCredentials,
  saveOfflineCredential,
  setActiveOfflineSession,
  verifyOfflineCredential,
} from "../utils/offlineAuth";

interface auth_page_props {
  on_force_setup: () => void;
  on_login_success: (
    user: User,
    is_offline_login?: boolean,
    auth_session?: AuthSession | null,
  ) => void;
  initial_mode?: "login" | "signup" | "otp";
  current_user?: User;
  current_mobile?: string;
  on_verification_success?: () => void;
  on_logout?: () => void;
  sync_log?: any[];
  on_clear_log?: () => void;
  is_local_empty?: boolean;
  is_update_available?: boolean;
  on_back_to_landing?: () => void;
}

const CopyButton: React.FC<{ text_to_copy: string }> = ({ text_to_copy }) => {
  const [copied, set_copied] = React.useState(false);
  const handle_copy = () => {
    navigator.clipboard.writeText(text_to_copy).then(() => {
      set_copied(true);
      setTimeout(() => set_copied(false), 2000);
    });
  };
  return (
    <button
      type="button"
      onClick={handle_copy}
      className="flex items-center gap-1 text-xs text-gray-300 hover:text-white"
      title="نسخ الأمر"
    >
      {copied ? (
        <ClipboardDocumentCheckIcon className="w-4 h-4 text-green-400" />
      ) : (
        <ClipboardDocumentIcon className="w-4 h-4" />
      )}
      {copied ? "تم النسخ" : "نسخ"}
    </button>
  );
};

const LoginPage: React.FC<auth_page_props> = ({
  on_force_setup,
  on_login_success,
  initial_mode = "login",
  current_user,
  current_mobile,
  on_verification_success,
  on_logout,
  sync_log = [],
  on_clear_log = () => {},
  is_local_empty = false,
  is_update_available = false,
  on_back_to_landing,
}) => {
  const [auth_step, set_auth_step] = React.useState<
    "login" | "signup" | "otp" | "forgot-password"
  >(initial_mode);

  React.useEffect(() => {
    migrateAndPurgeLegacyPlaintextCredentials();
  }, []);

  const [forgot_password_step, set_forgot_password_step] = React.useState<
    "request" | "verify"
  >("request");
  const [loading, set_loading] = React.useState(false);
  const [error, set_error] = React.useState<React.ReactNode | null>(null);
  const [message, set_message] = React.useState<string | null>(null);
  const [info, set_info] = React.useState<string | null>(null);
  const [auth_failed, set_auth_failed] = React.useState(false);
  const [show_password, set_show_password] = React.useState(false);
  const [otp_code, set_otp_code] = React.useState("");
  const [waiting_approval, set_waiting_approval] = React.useState(false);
  const [new_password, set_new_password] = React.useState("");
  const [is_assistant_signup, set_is_assistant_signup] = React.useState(false);
  const [signup_step, set_signup_step] = React.useState<"plan" | "details">("plan");
  const [selected_package_id, set_selected_package_id] =
    React.useState<SubscriptionPackageId>(SOLO_PACKAGE_ID);
  const [available_packages, set_available_packages] = React.useState<
    SubscriptionPackage[]
  >(DEFAULT_SUBSCRIPTION_PACKAGES);
  const [agree_privacy, set_agree_privacy] = React.useState(false);
  const [agree_terms, set_agree_terms] = React.useState(false);
  const [active_legal_docs, set_active_legal_docs] =
    React.useState<ActiveLegalDocumentsBundle | null>(null);
  const [viewing_legal_doc, set_viewing_legal_doc] =
    React.useState<LegalDocType | null>(null);
  const [db_status, set_db_status] = React.useState<
    "checking" | "connected" | "failed"
  >("checking");
  const [is_cleaned, set_is_cleaned] = React.useState(false);

  React.useEffect(() => {
    let mounted = true;
    fetchActiveLegalDocuments()
      .then((bundle) => {
        if (mounted) set_active_legal_docs(bundle);
      })
      .catch(() => {});
    fetchLandingConfig()
      .then((cfg) => {
        if (mounted && Array.isArray(cfg?.packages) && cfg.packages.length > 0) {
          set_available_packages(cfg.packages);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);
  const [force_sync_loading, set_force_sync_loading] = React.useState(false);
  const [diagnostic_loading, set_diagnostic_loading] = React.useState(false);
  const [diagnostic_clients_loading, set_diagnostic_clients_loading] =
    React.useState(false);
  const [diagnostic_profiles_loading, set_diagnostic_profiles_loading] =
    React.useState(false);
  const [show_diagnostic_modal, set_show_diagnostic_modal] =
    React.useState(false);
  const is_online = useOnlineStatus();

  const [form, set_form] = React.useState({
    full_name: "",
    mobile: current_mobile || "",
    password: "",
    lawyer_mobile: "",
  });

  const has_saved_offline_account = React.useMemo(
    () => listOfflineCredentials().length > 0,
    [],
  );

  React.useEffect(() => {
    if (current_mobile) {
      set_form((prev) => ({ ...prev, mobile: current_mobile }));
    }
    if (initial_mode) {
      set_auth_step(initial_mode);
    }
  }, [current_mobile, initial_mode]);

  React.useEffect(() => {
    if (!is_online) {
      set_db_status("failed");
      return;
    }
    let mounted = true;
    set_db_status("checking");
    check_supabase_schema()
      .then((res) => {
        if (mounted) {
          set_db_status(res.success ? "connected" : "failed");
        }
      })
      .catch(() => {
        if (mounted) set_db_status("failed");
      });
    return () => {
      mounted = false;
    };
  }, [is_online]);

  const supabase = get_supabase_client();

  const sync_user_cloud_data_to_local = async (user_id: string) => {
    if (!supabase) return;
    try {
      console.log(`Checking local data for user: ${user_id}`);
      const storage_key = get_app_data_key(user_id);
      const db = await get_db();
      const cached_data = await db.get(DATA_STORE_NAME, storage_key);

      // Check if data exists and is not effectively empty
      const is_effectively_empty =
        !cached_data ||
        ((cached_data.clients?.length || 0) === 0 &&
          (cached_data.admin_tasks?.length || 0) === 0 &&
          (cached_data.appointments?.length || 0) === 0 &&
          (cached_data.accounting_entries?.length || 0) === 0 &&
          (cached_data.invoices?.length || 0) === 0 &&
          (cached_data.documents?.length || 0) === 0);

      if (!is_effectively_empty) {
        console.log("Local data already exists for this user.");
        return;
      }

      if (!is_online) {
        console.warn("User is offline, cannot sync cloud data to local.");
        return;
      }

      console.log(
        `Fetching cloud data for user: ${user_id} as it's missing or empty locally...`,
      );
      const remote_data_raw = await fetch_data_from_supabase(user_id);
      const remote_flat_data = transform_remote_to_local(remote_data_raw);

      const session_map = new Map<string, any[]>();
      (remote_flat_data.sessions || []).forEach((s) => {
        const stage_id = (s as any).stage_id;
        if (!session_map.has(stage_id)) session_map.set(stage_id, []);
        session_map.get(stage_id)!.push(s);
      });

      const stage_map = new Map<string, any[]>();
      (remote_flat_data.stages || []).forEach((st) => {
        const stage = { ...st, sessions: session_map.get(st.id) || [] };
        const case_id = (st as any).case_id;
        if (!stage_map.has(case_id)) stage_map.set(case_id, []);
        stage_map.get(case_id)!.push(stage);
      });

      const case_map = new Map<string, any[]>();
      (remote_flat_data.cases || []).forEach((cs) => {
        const case_item = { ...cs, stages: stage_map.get(cs.id) || [] };
        const client_id = (cs as any).client_id;
        if (!case_map.has(client_id)) case_map.set(client_id, []);
        case_map.get(client_id)!.push(case_item);
      });

      const invoice_item_map = new Map<string, any[]>();
      (remote_flat_data.invoice_items || []).forEach((item) => {
        const invoice_id = (item as any).invoice_id;
        if (!invoice_item_map.has(invoice_id))
          invoice_item_map.set(invoice_id, []);
        invoice_item_map.get(invoice_id)!.push(item);
      });

      const clients_built = (remote_flat_data.clients || []).map((c) => ({
        ...c,
        cases: case_map.get(c.id) || [],
      }));
      const included_session_ids = new Set<string>();
      clients_built.forEach((c: any) =>
        (c.cases || []).forEach((cs: any) =>
          (cs.stages || []).forEach((st: any) =>
            (st.sessions || []).forEach((s: any) => included_session_ids.add(s.id)),
          ),
        ),
      );
      const standalone_sessions = (remote_flat_data.sessions || []).filter(
        (s: any) => s && !included_session_ids.has(s.id),
      );

      const full_data = {
        clients: clients_built,
        standalone_sessions:
          standalone_sessions.length > 0 ? standalone_sessions : undefined,
        admin_tasks: remote_flat_data.admin_tasks || [],
        appointments: remote_flat_data.appointments || [],
        accounting_entries: remote_flat_data.accounting_entries || [],
        assistants: (remote_flat_data.assistants || []).map((a: any) => ({
          name: a.name,
          user_id: a.user_id,
        })),
        invoices: (remote_flat_data.invoices || []).map((inv) => ({
          ...inv,
          items: invoice_item_map.get(inv.id) || [],
        })),
        documents: remote_flat_data.case_documents || [],
        profiles: remote_flat_data.profiles || [],
        site_finances: remote_flat_data.site_finances || [],
      };

      await db.put(DATA_STORE_NAME, full_data, storage_key);
      console.log(
        `Initial cloud-to-local sync complete for key: ${storage_key}`,
      );
    } catch (err) {
      console.error("Failed to sync user cloud data to local:", err);
      // We don't throw here to avoid blocking the login process if sync fails
    }
  };

  const handle_force_sync = async () => {
    if (!supabase) return;
    set_force_sync_loading(true);
    set_error(null);
    set_message(null);
    try {
      console.log("Starting forced cloud-to-local sync...");

      // 1. Find user ID by mobile first to ensure we only fetch THEIR data
      const normalized_mobile = normalize_mobile_for_db(form.mobile);
      const raw_mobile = form.mobile;

      let profile = null;
      let p_error = null;

      // Try normalized first
      if (normalized_mobile) {
        const res = await supabase
          .from("profiles")
          .select("id")
          .eq("mobile_number", normalized_mobile)
          .maybeSingle();
        profile = res.data;
        p_error = res.error;
      }

      // If not found, try raw
      if (!profile && !p_error) {
        const res = await supabase
          .from("profiles")
          .select("id")
          .eq("mobile_number", raw_mobile)
          .maybeSingle();
        profile = res.data;
        p_error = res.error;
      }

      // If still not found, try E164
      if (!profile && !p_error) {
        const e164_mobile = normalize_mobile_to_e164(raw_mobile);
        if (e164_mobile) {
          const res = await supabase
            .from("profiles")
            .select("id")
            .eq("mobile_number", e164_mobile)
            .maybeSingle();
          profile = res.data;
          p_error = res.error;
        }
      }

      if (p_error)
        throw new Error("فشل العثور على الملف الشخصي: " + p_error.message);
      if (!profile)
        throw new Error(
          "لم يتم العثور على ملف شخصي لهذا الرقم. يرجى التأكد من الرقم أو إنشاء حساب جديد.",
        );

      const user_id = profile.id;

      // Force delete local cache first to ensure a fresh pull
      const db = await get_db();
      const storage_key = get_app_data_key(user_id);
      await db.delete(DATA_STORE_NAME, storage_key);

      await sync_user_cloud_data_to_local(user_id);

      set_message(
        "تم جلب كافة البيانات من السحابة وحفظها محلياً بنجاح. يرجى محاولة تسجيل الدخول الآن.",
      );
    } catch (err: any) {
      console.error("Forced sync failed:", err);
      set_error("فشل جلب البيانات: " + err.message);
    } finally {
      set_force_sync_loading(false);
    }
  };

  const fetch_all_diagnostic_data = async () => {
    set_diagnostic_loading(true);
    set_diagnostic_clients_loading(true);
    set_diagnostic_profiles_loading(true);
    try {
      // Try to find user_id by mobile first
      const normalized_mobile = normalize_mobile_for_db(form.mobile);
      const { data: profile } = await supabase!
        .from("profiles")
        .select("id")
        .eq("mobile_number", normalized_mobile || form.mobile)
        .maybeSingle();

      const user_id = profile?.id;

      // Sequentialize these calls to avoid concurrent auth token refresh attempts and network congestion
      await fetch_diagnostic_tasks(user_id);
      await fetch_diagnostic_clients(user_id);
      await fetch_diagnostic_profiles(user_id);

      set_show_diagnostic_modal(true);
    } finally {
      set_diagnostic_loading(false);
      set_diagnostic_clients_loading(false);
      set_diagnostic_profiles_loading(false);
    }
  };

  const fetch_diagnostic_tasks = async (user_id?: string) => {
    // Implementation placeholder
    console.log("Fetching diagnostic tasks for:", user_id);
  };
  const fetch_diagnostic_clients = async (user_id?: string) => {
    // Implementation placeholder
    console.log("Fetching diagnostic clients for:", user_id);
  };
  const fetch_diagnostic_profiles = async (user_id?: string) => {
    // Implementation placeholder
    console.log("Fetching diagnostic profiles for:", user_id);
  };

  const toggle_view = (e: React.MouseEvent) => {
    e.preventDefault();
    set_auth_step((prev) => (prev === "login" ? "signup" : "login"));
    set_error(null);
    set_message(null);
    set_info(
      is_online
        ? null
        : "أنت غير متصل. تسجيل الدخول متاح فقط للمستخدم الأخير الذي سجل دخوله على هذا الجهاز.",
    );
    set_auth_failed(false);
    set_is_assistant_signup(false);
    set_signup_step("plan");
  };

  const handle_input_change = (e: React.ChangeEvent<HTMLInputElement>) => {
    set_form((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    if (error) set_error(null);
    if (auth_failed) set_auth_failed(false);
  };

  const handle_forgot_password_request = async (e: React.FormEvent) => {
    e.preventDefault();
    set_loading(true);
    set_error(null);
    set_message(null);

    const normalized_mobile = normalize_mobile_for_db(form.mobile);
    if (!normalized_mobile) {
      set_error("رقم الجوال غير صالح.");
      set_loading(false);
      return;
    }

    if (!supabase) {
      set_error("Supabase client is not available.");
      set_loading(false);
      return;
    }

    try {
      // Step 1: Call RPC to generate the code in the system so the Admin can see it
      // The RPC now returns an object { code: string, full_name: string }
      const { data: res, error: otp_error } = await supabase.rpc(
        "generate_otp_by_mobile",
        {
          mobile_to_check: normalized_mobile,
        },
      );

      if (otp_error) {
        if (
          otp_error.code === "PGRST202" ||
          String(otp_error.message).includes("Could not find the function")
        ) {
          set_error(
            <div className="space-y-2">
              <p>يجب تحديث إعدادات قاعدة البيانات لاستخدام هذه الميزة.</p>
              <button onClick={on_force_setup} className="underline font-bold">
                اضغط هنا لفتح معالج التحديث
              </button>
            </div>,
          );
          return;
        }
        throw otp_error;
      }

      if (!res || !res.code) {
        throw new Error(
          "رقم الجوال غير مسجل في النظام. تأكد من إدخال الرقم الصحيح.",
        );
      }

      // Step 2: Send WhatsApp to the MANAGER with user name and phone
      const manager_wa_number = "963958932922";
      const message_text = `طلب تغيير كلمة مرور:\nالمستخدم: ${res.full_name}\nرقم الهاتف: ${normalized_mobile}\nيريد تغيير كلمة المرور الخاصة به. يرجى تزويده بكود التحقق الظاهر في لوحة التحكم الخاصة بك.`;
      const url = `https://wa.me/${manager_wa_number}?text=${encodeURIComponent(message_text)}`;
      window.open(url, "_blank");

      set_message(
        "تم إرسال طلبك إلى المدير. يرجى التواصل معه للحصول على كود التحقق وإدخاله أدناه.",
      );
      set_forgot_password_step("verify");
    } catch (err: any) {
      let error_message = err.message || "حدث خطأ أثناء إرسال الطلب.";
      if (error_message.toLowerCase().includes("failed to fetch")) {
        error_message =
          "تعذر الاتصال بالخادم. يرجى التحقق من اتصالك بالإنترنت، أو التأكد من أن مشروع Supabase الخاص بك يعمل (غير متوقف).";
      }
      set_error(error_message);
    } finally {
      set_loading(false);
    }
  };

  const handle_forgot_password_reset = async (e: React.FormEvent) => {
    e.preventDefault();
    set_loading(true);
    set_error(null);

    const normalized_mobile = normalize_mobile_for_db(form.mobile);
    if (!normalized_mobile) {
      set_error("رقم الجوال غير صالح.");
      set_loading(false);
      return;
    }
    if (new_password.length < 6) {
      set_error("كلمة المرور يجب أن تكون 6 أحرف على الأقل.");
      set_loading(false);
      return;
    }

    if (!supabase) {
      set_error("Supabase client is not available.");
      set_loading(false);
      return;
    }

    try {
      const { data: success, error: rpc_error } = await supabase.rpc(
        "reset_password_with_otp",
        {
          target_mobile: normalized_mobile,
          code_to_check: otp_code.trim(),
          new_password: new_password,
        },
      );

      if (rpc_error) throw rpc_error;

      if (success) {
        set_message("تم تغيير كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول.");
        set_auth_step("login");
        set_forgot_password_step("request");
        set_form((prev) => ({ ...prev, password: "" })); // Clear password field
        set_otp_code("");
        set_new_password("");
      } else {
        throw new Error("رمز التحقق غير صحيح.");
      }
    } catch (err: any) {
      let error_message = err.message || "فشل تغيير كلمة المرور.";
      if (error_message.toLowerCase().includes("failed to fetch")) {
        error_message =
          "تعذر الاتصال بالخادم. يرجى التحقق من اتصالك بالإنترنت، أو التأكد من أن مشروع Supabase الخاص بك يعمل (غير متوقف).";
      }
      set_error(error_message);
    } finally {
      set_loading(false);
    }
  };

  const resolve_lawyer_by_mobile = async (raw_lawyer_mobile: string) => {
    if (!supabase) return null;
    const normalized = normalize_mobile_for_db(raw_lawyer_mobile);
    const e164 = normalize_mobile_to_e164(raw_lawyer_mobile);
    const candidates = Array.from(
      new Set([normalized, raw_lawyer_mobile.trim(), e164].filter(Boolean)),
    ) as string[];
    const digitsOnly = raw_lawyer_mobile.replace(/\D/g, "");
    const lastNine = digitsOnly.length >= 9 ? digitsOnly.slice(-9) : "";

    for (const candidate of candidates) {
      const { data: lawyerRow, error: lawyerRowErr } = await supabase
        .from("profiles")
        .select(
          "id, full_name, mobile_number, role, lawyer_id, is_approved, is_active, subscription_end_date, subscription_package_id, subscription_phase, trial_ends_at, subscription_status, subscription_account_limit",
        )
        .eq("mobile_number", candidate)
        .is("lawyer_id", null)
        .maybeSingle();
      if (lawyerRow?.id) return lawyerRow;
      if (
        lawyerRowErr &&
        /column .* does not exist/i.test(lawyerRowErr.message || "")
      ) {
        const { data: fallbackRow } = await supabase
          .from("profiles")
          .select(
            "id, full_name, mobile_number, role, lawyer_id, is_approved, is_active, subscription_end_date",
          )
          .eq("mobile_number", candidate)
          .is("lawyer_id", null)
          .maybeSingle();
        if (fallbackRow?.id) return fallbackRow;
      }
    }

    for (const candidate of candidates) {
      const { data: viewRow } = await supabase
        .from("public_profiles_view")
        .select("id, full_name, mobile_number, role, subscription_end_date")
        .eq("mobile_number", candidate)
        .maybeSingle();
      if (viewRow?.id) return viewRow;
    }

    if (lastNine) {
      const { data: fuzzyViewRow } = await supabase
        .from("public_profiles_view")
        .select("id, full_name, mobile_number, role, subscription_end_date")
        .ilike("mobile_number", `%${lastNine}`)
        .limit(1)
        .maybeSingle();
      if (fuzzyViewRow?.id) return fuzzyViewRow;
    }

    return null;
  };

  const register_assistant_in_dropdown = async (
    assistant_name: string,
    lawyer_id: string,
  ) => {
    if (!supabase) return;
    const trimmed = assistant_name.trim();
    if (!trimmed || trimmed === "بدون تخصيص" || !lawyer_id) return;
    const nowIso = new Date().toISOString();
    try {
      const { error: upsertErr } = await supabase
        .from("assistants")
        .upsert(
          [{ name: trimmed, user_id: lawyer_id, updated_at: nowIso }],
          { onConflict: "name,user_id" },
        );
      if (upsertErr) {
        const { data: existing } = await supabase
          .from("assistants")
          .select("name")
          .eq("user_id", lawyer_id)
          .eq("name", trimmed)
          .maybeSingle();
        if (!existing) {
          await supabase
            .from("assistants")
            .insert([{ name: trimmed, user_id: lawyer_id, updated_at: nowIso }]);
        }
      }
    } catch (e) {
      console.warn("Notice: register_assistant_in_dropdown:", e);
    }
  };

  const handle_otp_submit = async (e: React.FormEvent) => {
    e.preventDefault();
    set_loading(true);
    set_error(null);
    try {
      if (!supabase) throw new Error("Client not initialized");
      const normalized_mobile = normalize_mobile_for_db(form.mobile) || form.mobile;
      const e164_phone = normalize_mobile_to_e164(form.mobile) || form.mobile;
      if (!normalized_mobile) throw new Error("رقم الجوال غير صالح.");

      const { data: is_verified, error: rpc_error } = await supabase.rpc(
        "verify_mobile_otp",
        { target_mobile: normalized_mobile, code_to_check: otp_code.trim() },
      );
      if (rpc_error) throw rpc_error;
      if (is_verified) {
        // Fetch current profile to check if trial was already used (search all mobile formats)
        const { data: profileData } = await supabase
          .from("profiles")
          .select("*")
          .or(`mobile_number.eq.${normalized_mobile},mobile_number.eq.${form.mobile},mobile_number.eq.${e164_phone}`)
          .maybeSingle();

        const isAssistantAccount = Boolean(
          profileData?.lawyer_id ||
            profileData?.lawyerId ||
            current_user?.user_metadata?.lawyer_id ||
            current_user?.user_metadata?.lawyer_mobile_number ||
            is_assistant_signup ||
            form.lawyer_mobile.trim(),
        );

        if (isAssistantAccount) {
          const assistantUpdatePayload = {
            mobile_verified: true,
            trial_used: true,
            updated_at: new Date().toISOString(),
          };
          if (profileData?.id) {
            await supabase
              .from("profiles")
              .update(assistantUpdatePayload)
              .eq("id", profileData.id);
          }

          const assistantPerms = normalizePermissions(
            profileData?.permissions,
            profileData,
          );
          if (profileData && canAssistantAccessOffice(profileData, assistantPerms)) {
            set_message("تم تأكيد كود التحقق بنجاح. جاري تسجيل الدخول...");
            if (on_verification_success) {
              on_verification_success();
            } else if (form.password) {
              const phone = normalize_mobile_to_e164(form.mobile);
              const email = `sy${phone!.substring(1)}@email.com`;
              localStorage.removeItem("lawyerAppManualLogout");
              const { data: sign_in_data } =
                await supabase.auth.signInWithPassword({
                  email,
                  password: form.password,
                });
              if (sign_in_data.user) {
                await saveOfflineCredential({
                  user: sign_in_data.user,
                  profile: profileData,
                  mobile: form.mobile,
                  password: form.password,
                });
                sessionStorage.setItem(
                  `just_logged_in_user_${sign_in_data.user.id}`,
                  "true",
                );
                on_login_success(sign_in_data.user, false, sign_in_data.session);
              }
            }
          } else {
            set_message(
              !profileData?.is_approved
                ? "تم التحقق من رقم جوالك بنجاح. حسابك بانتظار التفعيل من إدارة المنصة أولاً، وبعد التفعيل سيتم إعلام المحامي المدير للبت في دخولك ومنحك الصلاحيات."
                : "تم تفعيل حسابك من إدارة المنصة وإعلام المحامي المدير برغبتك في الدخول إلى مكتبه. بانتظار قبول المحامي ومنحك الصلاحيات وإضافتك للمكتب.",
            );
            set_waiting_approval(true);
          }
          return;
        }

        const hasUsedTrial = Boolean(
          profileData?.trial_used || profileData?.trialUsed
        );

        // Calculate exact 60 days (2 months) trial duration from today
        const now = new Date();
        const sixtyDaysLater = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + 60
        );
        const startDateStr = to_input_date_string(now);
        const endDateStr = to_input_date_string(sixtyDaysLater);

        if (!hasUsedTrial) {
          // Verify mobile and keep trial metadata consistent (60 days)
          const updatePayload: any = {
            is_approved: true,
            is_active: true,
            mobile_verified: true,
            phone_verified_at: now.toISOString(),
            trial_used: true,
            subscription_phase: profileData?.subscription_phase || "trial",
            subscription_status: profileData?.subscription_status || "trial",
            subscription_start_date: profileData?.subscription_start_date || startDateStr,
            subscription_end_date: profileData?.subscription_end_date || endDateStr,
            trial_started_at: profileData?.trial_started_at || now.toISOString(),
            trial_ends_at: profileData?.trial_ends_at || sixtyDaysLater.toISOString(),
            updated_at: now.toISOString(),
          };

          // 1. Update by profile ID if found
          if (profileData?.id) {
            let { error: updateError } = await supabase
              .from("profiles")
              .update(updatePayload)
              .eq("id", profileData.id);

            if (updateError && updateError.message?.toLowerCase().includes("trial_used")) {
              const { trial_used, ...fallbackPayload } = updatePayload;
              await supabase
                .from("profiles")
                .update(fallbackPayload)
                .eq("id", profileData.id);
            }
          }

          // 2. Also update by mobile numbers to be 100% resilient
          await supabase
            .from("profiles")
            .update(updatePayload)
            .or(`mobile_number.eq.${normalized_mobile},mobile_number.eq.${form.mobile},mobile_number.eq.${e164_phone}`);

          set_message(
            `تم تفعيل حسابك تلقائياً بنجاح لفترة تجريبية مجانية لمدة شهرين (60 يوماً) كاملة (حتى ${endDateStr}). جاري الدخول...`
          );

          if (on_verification_success) {
            on_verification_success();
          } else {
            if (form.password) {
              const phone = normalize_mobile_to_e164(form.mobile);
              const email = `sy${phone!.substring(1)}@email.com`;
              localStorage.removeItem("lawyerAppManualLogout");
              const { data: sign_in_data } =
                await supabase.auth.signInWithPassword({
                  email,
                  password: form.password,
                });
              if (sign_in_data.user) {
                // Ensure profile updated by user.id as well
                await supabase
                  .from("profiles")
                  .update(updatePayload)
                  .eq("id", sign_in_data.user.id);

                await saveOfflineCredential({
                  user: sign_in_data.user,
                  profile: { ...(profileData || {}), ...updatePayload, id: sign_in_data.user.id },
                  mobile: form.mobile,
                  password: form.password,
                });
                sessionStorage.setItem(`just_logged_in_user_${sign_in_data.user.id}`, "true");
                on_login_success(sign_in_data.user, false, sign_in_data.session);
              }
            } else {
              set_auth_step("login");
              set_otp_code("");
            }
          }
        } else {
          // Trial has already been used in the past -> Only admin can activate
          const phoneFilter = `mobile_number.eq.${normalized_mobile},mobile_number.eq.${form.mobile},mobile_number.eq.${e164_phone}`;
          if (profileData?.id) {
            await supabase
              .from("profiles")
              .update({
                mobile_verified: true,
                updated_at: new Date().toISOString(),
              })
              .eq("id", profileData.id);
          } else {
            await supabase
              .from("profiles")
              .update({
                mobile_verified: true,
                updated_at: new Date().toISOString(),
              })
              .or(phoneFilter);
          }

          if (profileData?.is_approved) {
            // Already approved by admin
            set_message("تم تأكيد كود التحقق بنجاح. جاري تسجيل الدخول...");
            if (on_verification_success) {
              on_verification_success();
            } else if (form.password) {
              const phone = normalize_mobile_to_e164(form.mobile);
              const email = `sy${phone!.substring(1)}@email.com`;
              localStorage.removeItem("lawyerAppManualLogout");
              const { data: sign_in_data } =
                await supabase.auth.signInWithPassword({
                  email,
                  password: form.password,
                });
              if (sign_in_data.user) {
                await saveOfflineCredential({
                  user: sign_in_data.user,
                  profile: profileData,
                  mobile: form.mobile,
                  password: form.password,
                });
                sessionStorage.setItem(`just_logged_in_user_${sign_in_data.user.id}`, "true");
                on_login_success(sign_in_data.user, false, sign_in_data.session);
              }
            }
          } else {
            // Needs admin approval
            set_message(
              "تم التحقق من رقم الجوال بنجاح. لقد تم استهلاك الفترة التجريبية (شهرين / 60 يوماً) مسبقاً لهذا الحساب. تفعيل الحساب أو التجديد يتم حصراً من قبل المدير."
            );
            set_waiting_approval(true);
          }
        }
      } else {
        throw new Error("رمز التحقق غير صحيح.");
      }
    } catch (err: any) {
      let error_message = err.message || "حدث خطأ أثناء التحقق.";
      if (error_message.toLowerCase().includes("failed to fetch")) {
        error_message =
          "تعذر الاتصال بالخادم. يرجى التحقق من اتصالك بالإنترنت، أو التأكد من أن مشروع Supabase الخاص بك يعمل (غير متوقف).";
      }
      set_error(error_message);
    } finally {
      set_loading(false);
    }
  };

  const handle_auth = async (e: React.FormEvent) => {
    e.preventDefault();
    set_loading(true);
    set_error(null);
    set_message(null);
    set_auth_failed(false);
    set_waiting_approval(false);

    const phone = normalize_mobile_to_e164(form.mobile);
    if (!phone) {
      set_error("رقم الجوال غير صالح.");
      set_loading(false);
      set_auth_failed(true);
      return;
    }
    const email = `sy${phone.substring(1)}@email.com`;

    if (auth_step === "login") {
      const attemptOfflineLogin = async (): Promise<string | null> => {
        const result = await verifyOfflineCredential({
          mobile: form.mobile,
          password: form.password,
        });

        if (result.status === "not_found") {
          return "لا توجد بيانات تسجيل دخول محلية محفوظة لهذا الحساب على هذا الجهاز. يجب إجراء أول تسجيل دخول مع وجود اتصال بالإنترنت.";
        }
        if (result.status === "wrong_password") {
          return "بيانات الدخول غير صحيحة (وضع عدم الاتصال).";
        }
        if (result.status === "unsupported") {
          return result.message;
        }

        const cachedProfile = result.record.profile;
        if (cachedProfile.is_active === false) {
          return "تم تعطيل هذا الحساب. يرجى التواصل مع المحامي المدير أو إدارة المنصة.";
        }
        if (cachedProfile.lawyer_id) {
          if (!cachedProfile.is_approved) {
            return "حسابك بانتظار التفعيل من إدارة المنصة أولاً.";
          }
          const assistantPerms = normalizePermissions(
            cachedProfile.permissions,
            cachedProfile,
          );
          if (!isAssistantAcceptedByLawyer(cachedProfile, assistantPerms)) {
            return "حسابك بانتظار موافقة المحامي المدير ومنحك الصلاحيات.";
          }
        }

        setActiveOfflineSession(result.record);
        localStorage.removeItem("lawyerAppManualLogout");
        sessionStorage.setItem(
          `just_logged_in_user_${result.record.userId}`,
          "true",
        );
        const offlineUser = createOfflineAuthUser(result.record);
        on_login_success(offlineUser, true, null);
        return null;
      };

      if (!is_online || !supabase) {
        try {
          const offlineErr = await attemptOfflineLogin();
          if (offlineErr) {
            set_error(offlineErr);
          }
        } finally {
          set_loading(false);
        }
        return;
      }

      try {
        localStorage.removeItem("lawyerAppManualLogout");
        const signInPromise = supabase.auth.signInWithPassword({
          email,
          password: form.password,
        });
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("timeout: signInWithPassword")), 8000),
        );
        const { data: sign_in_data, error: sign_in_error } =
          await Promise.race([signInPromise, timeoutPromise]);
        if (sign_in_error) throw sign_in_error;
        if (sign_in_data.user) {
          let { data: profile, error: profile_error } = await supabase
            .from("profiles")
            .select("*")
            .eq("id", sign_in_data.user.id)
            .maybeSingle();

          // If profile is missing, try to create it on the fly (Self-healing)
          if (!profile) {
            console.log("Profile missing for user, creating one...");
            const normalized_mobile =
              normalize_mobile_for_db(form.mobile) || form.mobile;
            const now = new Date();
            const oneYearLater = new Date(
              now.getFullYear() + 1,
              now.getMonth(),
              now.getDate(),
            );
            const metaLawyerMobile =
              sign_in_data.user.user_metadata?.lawyer_mobile_number;
            let metaLawyerId =
              sign_in_data.user.user_metadata?.lawyer_id || null;
            if (!metaLawyerId && metaLawyerMobile) {
              const resolved = await resolve_lawyer_by_mobile(metaLawyerMobile);
              metaLawyerId = resolved?.id || null;
            }
            const isMetaAssistant = Boolean(metaLawyerId || metaLawyerMobile);
            const new_profile: any = {
              id: sign_in_data.user.id,
              full_name: sign_in_data.user.user_metadata?.full_name || "مستخدم",
              mobile_number: normalized_mobile,
              role:
                email === "nahwiabdo@gmail.com" ||
                email === "avocat.nahwi@gmail.com" ||
                email === "sy963958932922@email.com"
                  ? "admin"
                  : "user",
              is_approved: !isMetaAssistant,
              is_active: true,
              mobile_verified: true,
              lawyer_id: metaLawyerId,
              permissions: isMetaAssistant
                ? { ...EMPTY_ASSISTANT_PERMISSIONS, office_approved: false }
                : null,
              subscription_start_date: to_input_date_string(now),
              subscription_end_date: to_input_date_string(oneYearLater),
            };
            const { data: created_profile, error: create_error } =
              await supabase
                .from("profiles")
                .upsert([new_profile])
                .select()
                .single();
            if (!create_error) {
              profile = created_profile;
            } else {
              console.warn("Direct profile upsert on login failed, trying RPC:", create_error);
              await supabase.rpc("register_pending_profile", {
                target_user_id: sign_in_data.user.id,
                expected_email: email,
                p_full_name: new_profile.full_name,
                p_mobile_number: normalized_mobile,
                p_lawyer_id: metaLawyerId,
              });
              const { data: rpcFetched } = await supabase
                .from("profiles")
                .select("*")
                .eq("id", sign_in_data.user.id)
                .maybeSingle();
              if (rpcFetched) profile = rpcFetched;
            }
          }

          if (profile && profile.lawyer_id) {
            if (profile.is_active === false) {
              set_error(
                "تم تعطيل حسابك. يرجى التواصل مع المحامي المدير أو إدارة المنصة.",
              );
              set_loading(false);
              await supabase.auth.signOut();
              return;
            }
            if (!profile.is_approved) {
              set_error(
                "حسابك بانتظار التفعيل من إدارة المنصة أولاً، وبعد التفعيل سيتم إعلام المحامي المدير لقبول دخولك ومنحك الصلاحيات.",
              );
              set_loading(false);
              await supabase.auth.signOut();
              return;
            }
            const assistantPerms = normalizePermissions(
              profile.permissions,
              profile,
            );
            if (!isAssistantAcceptedByLawyer(profile, assistantPerms)) {
              set_error(
                "تم تفعيل حسابك من إدارة المنصة وإعلام المحامي المدير برغبتك في الدخول إلى مكتبه. بانتظار موافقة المحامي ومنحك الصلاحيات وإضافتك للمكتب.",
              );
              set_loading(false);
              await supabase.auth.signOut();
              return;
            }
            // Enforce parent office subscription state & group package inheritance on login
            const { data: parentLawyerRow } = await supabase
              .from("profiles")
              .select("*")
              .eq("id", profile.lawyer_id)
              .maybeSingle();
            if (parentLawyerRow) {
              const effectiveSub = getEffectiveSubscriptionStatus(
                profile,
                parentLawyerRow,
                [parentLawyerRow, profile],
              );
              if (effectiveSub.state !== "active") {
                set_error(
                  effectiveSub.reason ||
                    "اشتراك المكتب الرئيسي غير نشط حالياً. يرجى التواصل مع المحامي المدير أو إدارة المنصة.",
                );
                set_loading(false);
                await supabase.auth.signOut();
                return;
              }
            }
          }

          // Phone verification is performed during the 2-month free trial (required before paid subscription, NOT before login or trial start).

          // Save salted PBKDF2-SHA256 verifier (never plaintext password) for future offline logins on this device
          await saveOfflineCredential({
            user: sign_in_data.user,
            profile,
            mobile: form.mobile,
            password: form.password,
          });
          localStorage.removeItem("lawyerAppLastUserData");

          // استدعاء نجاح تسجيل الدخول مع تمرير الجلسة الفعلية لضمان حفظ رمز المصادقة
          sessionStorage.setItem(`just_logged_in_user_${sign_in_data.user.id}`, "true");
          on_login_success(sign_in_data.user, false, sign_in_data.session);
        }
      } catch (err: any) {
        const rawMsg = String(err?.message || "").toLowerCase();
        const isNetworkErr =
          rawMsg.includes("failed to fetch") ||
          rawMsg.includes("network") ||
          rawMsg.includes("abort") ||
          rawMsg.includes("timeout") ||
          rawMsg.includes("load failed") ||
          !is_online;

        if (isNetworkErr) {
          const offlineErr = await attemptOfflineLogin();
          if (!offlineErr) {
            set_loading(false);
            return;
          }
          set_error(
            `تعذر الاتصال بالخادم حالياً. ${offlineErr}`,
          );
        } else {
          set_error(err?.message || "فشل تسجيل الدخول.");
        }
      } finally {
        set_loading(false);
      }
    } else {
      // Sign up
      try {
        if (!supabase) {
          set_error("لا يمكن إنشاء حساب جديد دون توفر الاتصال بالخادم.");
          set_loading(false);
          return;
        }
        if (!agree_privacy || !agree_terms) {
          set_error(
            "لا يمكن إكمال إنشاء الحساب دون الموافقة على سياسة الخصوصية وحماية البيانات وشروط الاستخدام وإخلاء المسؤولية القانونية.",
          );
          set_loading(false);
          return;
        }
        if (!is_online)
          throw new Error("لا يمكن إنشاء حساب جديد بدون اتصال بالإنترنت.");
        const normalized_mobile = normalize_mobile_for_db(form.mobile);
        if (!normalized_mobile) {
          set_error("رقم الجوال غير صالح.");
          set_loading(false);
          set_auth_failed(true);
          return;
        }

        const trimmed_name = form.full_name.trim();
        let meta_data: any = {
          full_name: trimmed_name,
          mobile_number: form.mobile,
        };

        let target_lawyer: any = null;
        if (is_assistant_signup) {
          const normalized_lawyer_mobile = normalize_mobile_for_db(
            form.lawyer_mobile,
          );
          if (!normalized_lawyer_mobile) {
            set_error("رقم جوال المحامي غير صالح.");
            set_loading(false);
            return;
          }
          target_lawyer = await resolve_lawyer_by_mobile(form.lawyer_mobile);
          if (!target_lawyer?.id) {
            set_error(
              "لم يتم العثور على مكتب محامٍ مسجل بهذا الرقم. يرجى التأكد من رقم جوال المحامي الرئيسي.",
            );
            set_loading(false);
            return;
          }

          // Server-side RPC eligibility check (preferred) with client fallback
          let eligibilityChecked = false;
          try {
            const { data: eligibility, error: eligErr } = await supabase.rpc(
              "check_office_join_eligibility",
              { p_lawyer_id: target_lawyer.id },
            );
            if (!eligErr && eligibility && typeof eligibility === "object") {
              eligibilityChecked = true;
              if (!eligibility.allowed) {
                set_error(
                  eligibility.message ||
                    "لا يمكن الانضمام إلى هذا المكتب حالياً بسبب حالة الاشتراك أو حد الحسابات.",
                );
                set_loading(false);
                return;
              }
            }
          } catch {
            // Fallback to client check if migration RPC isn't deployed yet
          }

          if (!eligibilityChecked) {
            const { data: officeAssistants } = await supabase
              .from("profiles")
              .select("id, lawyer_id, role, is_approved, is_active, permissions")
              .eq("lawyer_id", target_lawyer.id);
            const fallbackCheck = canJoinOfficeAsAssistant(
              target_lawyer,
              [target_lawyer, ...(officeAssistants || [])],
            );
            if (!fallbackCheck.allowed) {
              set_error(
                fallbackCheck.reason ||
                  "لا يمكن الانضمام إلى هذا المكتب حالياً.",
              );
              set_loading(false);
              return;
            }
          }

          meta_data.lawyer_mobile_number = normalized_lawyer_mobile;
          meta_data.lawyer_id = target_lawyer.id;
          meta_data.role = "user";
        } else {
          // Persist requested subscription plan (never auto-activates on signup!)
          meta_data.requested_subscription_package_id = selected_package_id;
        }

        if (!is_assistant_signup) {
          localStorage.removeItem("lawyerAppManualLogout");
        }
        const { data, error: sign_up_error } =
          await supabase.auth.admin.createUser({
            email,
            password: form.password,
            email_confirm: true,
            user_metadata: meta_data,
          });

        let created_user = data?.user || null;
        let has_signup_session = false;

        if (sign_up_error) {
          // If admin.createUser fails, try standard signUp as fallback
          console.warn(
            "Admin createUser failed, trying standard signUp:",
            sign_up_error.message,
          );
          const { data: standard_data, error: standard_error } =
            await supabase.auth.signUp({
              email,
              password: form.password,
              options: { data: meta_data },
            });
          if (standard_error) throw standard_error;
          if (
            standard_data?.user &&
            Array.isArray(standard_data.user.identities) &&
            standard_data.user.identities.length === 0
          ) {
            throw new Error("رقم الجوال هذا مسجل مسبقاً. يرجى تسجيل الدخول أو استعادة كلمة المرور.");
          }
          created_user = standard_data.user;
          has_signup_session = Boolean(standard_data?.session);
        }

        if (created_user) {
          const now = new Date();
          const sixtyDaysLater = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 60,
          );
          const is_admin_signup_email =
            email === "nahwiabdo@gmail.com" ||
            email === "avocat.nahwi@gmail.com" ||
            email === "sy963958932922@email.com";

          let profilePersisted = false;
          const nowIso = now.toISOString();
          const trialEndsIso = sixtyDaysLater.toISOString();
          const trialEndDateStr = to_input_date_string(sixtyDaysLater);
          const requestedPkgForInsert = is_assistant_signup
            ? null
            : selected_package_id;
          const trialAccountLimit =
            selected_package_id === GROUP_PACKAGE_ID ? 5 : 1;

          // Sign in immediately after admin.createUser for both new lawyers AND new eligible group-office assistants
          // Assistants enter immediately with platform activation complete, awaiting office manager acceptance + phone verification
          let active_signup_session: any = null;
          if (!has_signup_session) {
            try {
              const { data: autoSignIn } = await supabase.auth.signInWithPassword({
                email,
                password: form.password,
              });
              if (autoSignIn?.session) {
                active_signup_session = autoSignIn.session;
                has_signup_session = true;
              }
            } catch {
              // continue with RPC fallback
            }
          }

          if (has_signup_session) {
            const baseProfilePayload: any = {
              id: created_user.id,
              full_name: trimmed_name,
              mobile_number: normalized_mobile,
              role: is_admin_signup_email ? "admin" : "user",
              is_approved: true,
              is_active: true,
              mobile_verified: is_admin_signup_email ? true : false,
              trial_used: !is_assistant_signup && !is_admin_signup_email,
              lawyer_id: target_lawyer?.id || null,
              permissions: is_assistant_signup
                ? { ...EMPTY_ASSISTANT_PERMISSIONS, office_approved: false }
                : null,
              subscription_start_date: to_input_date_string(now),
              subscription_end_date: is_assistant_signup
                ? target_lawyer?.trial_ends_at ||
                  target_lawyer?.subscription_end_date ||
                  trialEndDateStr
                : trialEndDateStr,
            };
            const extendedProfilePayload: any = {
              ...baseProfilePayload,
              requested_subscription_package_id: requestedPkgForInsert,
              subscription_package_id: is_assistant_signup
                ? null
                : is_admin_signup_email
                  ? GROUP_PACKAGE_ID
                  : selected_package_id,
              subscription_phase: is_assistant_signup
                ? null
                : is_admin_signup_email
                  ? "paid"
                  : "trial",
              subscription_status: is_assistant_signup
                ? "active"
                : is_admin_signup_email
                  ? "paid"
                  : "trial",
              subscription_account_limit: is_assistant_signup
                ? null
                : is_admin_signup_email
                  ? 999
                  : trialAccountLimit,
              trial_started_at:
                is_assistant_signup || is_admin_signup_email ? null : nowIso,
              trial_ends_at:
                is_assistant_signup || is_admin_signup_email ? null : trialEndsIso,
              paid_subscription_request_status: "none",
              subscription_requested_at: nowIso,
            };
            // Prefer register_pending_profile RPC first so server trigger enforces anti-abuse & instant trial safely
            const { error: prefRpcErr } = await supabase.rpc(
              "register_pending_profile",
              {
                target_user_id: created_user.id,
                expected_email: email,
                p_full_name: trimmed_name,
                p_mobile_number: normalized_mobile,
                p_lawyer_id: target_lawyer?.id || null,
                p_requested_package_id: requestedPkgForInsert,
              },
            );
            if (!prefRpcErr) {
              profilePersisted = true;
            } else {
              if (
                prefRpcErr.message &&
                /مسجل مسبقاً|فترة تجريبية مجانية جديدة/.test(prefRpcErr.message)
              ) {
                throw new Error(prefRpcErr.message);
              }
              let { error: upsertErr } = await supabase
                .from("profiles")
                .upsert([extendedProfilePayload]);
              if (upsertErr && /column .* does not exist/i.test(upsertErr.message || "")) {
                const retryRes = await supabase
                  .from("profiles")
                  .upsert([baseProfilePayload]);
                upsertErr = retryRes.error;
              }
              if (!upsertErr) {
                profilePersisted = true;
              } else {
                console.warn("Direct profile upsert after signUp failed:", upsertErr.message);
              }
            }
          }

          if (!profilePersisted) {
            let { error: rpcErr } = await supabase.rpc("register_pending_profile", {
              target_user_id: created_user.id,
              expected_email: email,
              p_full_name: trimmed_name,
              p_mobile_number: normalized_mobile,
              p_lawyer_id: target_lawyer?.id || null,
              p_requested_package_id: requestedPkgForInsert,
            });
            if (rpcErr && /function public\.register_pending_profile|could not find the function/i.test(rpcErr.message || "")) {
              const fallbackRpc = await supabase.rpc("register_pending_profile", {
                target_user_id: created_user.id,
                expected_email: email,
                p_full_name: trimmed_name,
                p_mobile_number: normalized_mobile,
                p_lawyer_id: target_lawyer?.id || null,
              });
              rpcErr = fallbackRpc.error;
            }
            if (!rpcErr) {
              profilePersisted = true;
            } else {
              // Check if handle_new_user database trigger already created the profile (readable when session exists)
              if (has_signup_session) {
                const { data: existingProfile } = await supabase
                  .from("profiles")
                  .select("id")
                  .eq("id", created_user.id)
                  .maybeSingle();
                if (existingProfile?.id) {
                  profilePersisted = true;
                }
              }
              if (!profilePersisted) {
                console.error("register_pending_profile failed:", rpcErr);
                throw new Error(
                  "تم إنشاء حساب الدخول لكن تعذر تسجيل الملف الشخصي في قاعدة البيانات. يرجى من مدير المنصة تشغيل سكربت تحديث قاعدة البيانات أو المحاولة مجدداً.",
                );
              }
            }
          }

          // Record mandatory user consents against currently active published versions (if available)
          try {
            const docsBundle =
              active_legal_docs || (await fetchActiveLegalDocuments());
            const docsToRecord = [
              docsBundle?.privacy_policy,
              docsBundle?.terms_of_use,
            ].filter(Boolean) as any[];
            if (docsToRecord.length > 0) {
              await recordBatchUserConsents(created_user.id, docsToRecord, {
                userName: trimmed_name,
                userMobile: normalized_mobile,
                userRole: is_admin_signup_email ? "admin" : "user",
              });
            }
          } catch (consentErr) {
            console.warn(
              "Could not persist legal consents immediately during signup (will be re-verified on login):",
              consentErr,
            );
          }

          if (is_assistant_signup && target_lawyer?.id) {
            // Platform account is activated immediately; office access stays pending manager acceptance.
            // Keep assistant signed in so they land directly on the awaiting-office-approval page and can verify their mobile via WhatsApp OTP.
            const finalSession =
              active_signup_session ||
              (await supabase.auth.getSession()).data?.session ||
              null;

            if (finalSession?.user) {
              const { data: fetchedProfile } = await supabase
                .from("profiles")
                .select("*")
                .eq("id", finalSession.user.id)
                .maybeSingle();

              const effectiveProfile = fetchedProfile || {
                id: finalSession.user.id,
                full_name: trimmed_name,
                mobile_number: normalized_mobile,
                role: "user",
                lawyer_id: target_lawyer.id,
                is_approved: true,
                is_active: true,
                mobile_verified: false,
                trial_used: false,
                permissions: { ...EMPTY_ASSISTANT_PERMISSIONS, office_approved: false },
                subscription_start_date: to_input_date_string(now),
                subscription_end_date:
                  target_lawyer?.trial_ends_at ||
                  target_lawyer?.subscription_end_date ||
                  trialEndDateStr,
                subscription_status: "active",
              };

              await saveOfflineCredential({
                user: finalSession.user,
                profile: effectiveProfile,
                mobile: form.mobile,
                password: form.password,
              });
              localStorage.removeItem("lawyerAppManualLogout");
              sessionStorage.setItem(
                `just_logged_in_user_${finalSession.user.id}`,
                "true",
              );
              set_message(
                `تم تفعيل حسابك من المنصة فوراً للانضمام إلى مكتب (${target_lawyer.full_name || "المحامي الرئيسي"}). يرجى تأكيد رقم جوالك عبر رمز واتساب، وانتظار قبول مدير المكتب ومنحك الصلاحيات.`,
              );
              on_login_success(finalSession.user, false, finalSession);
            } else {
              set_message(
                `تم تفعيل حسابك من المنصة فوراً للانضمام إلى مكتب (${target_lawyer.full_name || "المحامي الرئيسي"}). يمكنك تسجيل الدخول الآن لتأكيد رقم جوالك وانتظار موافقة مدير المكتب ومنحك الصلاحيات.`,
              );
              set_auth_step("login");
            }
          } else {
            // Instant 2-month (60-day) FREE TRIAL — no OTP required before entering the app!
            const finalSession =
              active_signup_session ||
              (await supabase.auth.getSession()).data?.session ||
              null;

            if (finalSession?.user) {
              const { data: fetchedProfile } = await supabase
                .from("profiles")
                .select("*")
                .eq("id", finalSession.user.id)
                .maybeSingle();

              const effectiveProfile = fetchedProfile || {
                id: finalSession.user.id,
                full_name: trimmed_name,
                mobile_number: normalized_mobile,
                role: is_admin_signup_email ? "admin" : "user",
                is_approved: true,
                is_active: true,
                mobile_verified: is_admin_signup_email ? true : false,
                trial_used: !is_admin_signup_email,
                trial_started_at: nowIso,
                trial_ends_at: trialEndsIso,
                subscription_start_date: to_input_date_string(now),
                subscription_end_date: trialEndDateStr,
                subscription_package_id: selected_package_id,
                requested_subscription_package_id: selected_package_id,
                subscription_phase: is_admin_signup_email ? "paid" : "trial",
                subscription_status: is_admin_signup_email ? "paid" : "trial",
                subscription_account_limit: is_admin_signup_email ? 999 : trialAccountLimit,
              };

              await saveOfflineCredential({
                user: finalSession.user,
                profile: effectiveProfile,
                mobile: form.mobile,
                password: form.password,
              });
              localStorage.removeItem("lawyerAppManualLogout");
              sessionStorage.setItem(
                `just_logged_in_user_${finalSession.user.id}`,
                "true",
              );
              set_message(
                `تم إنشاء حسابك وتفعيل الفترة التجريبية المجانية لمدة شهرين (حتى ${trialEndDateStr}) ضمن ${getPackageLabelArabic(selected_package_id)}. يمكنك توثيق رقم هاتفك لاحقاً من داخل التطبيق قبل الانتقال إلى الاشتراك المدفوع.`,
              );
              on_login_success(finalSession.user, false, finalSession);
            } else {
              set_message(
                `تم إنشاء حسابك وتفعيل الفترة التجريبية المجانية لمدة شهرين ضمن ${getPackageLabelArabic(selected_package_id)} دون الحاجة لتوثيق رقم الهاتف الآن. يمكنك تسجيل الدخول مباشرة، مع تذكيرك بتوثيق رقم هاتفك خلال التجربة قبل الانتقال إلى الاشتراك المدفوع.`,
              );
              set_auth_step("login");
            }
          }
        }
      } catch (err: any) {
        let error_message = err.message || "حدث خطأ أثناء إنشاء الحساب.";
        if (error_message.toLowerCase().includes("failed to fetch")) {
          error_message =
            "تعذر الاتصال بالخادم. يرجى التحقق من اتصالك بالإنترنت، أو التأكد من أن مشروع Supabase الخاص بك يعمل (غير متوقف).";
        }
        set_error(error_message);
      } finally {
        set_loading(false);
      }
    }
  };

  const handle_hard_refresh = async () => {
    if (!is_online) {
      set_error(
        "لا يمكن مسح الذاكرة المؤقتة أثناء عدم الاتصال بالإنترنت حفاظاً على إمكانية تشغيل التطبيق محلياً.",
      );
      return;
    }
    set_message("جاري مسح الذاكرة المؤقتة وتحديث التطبيق...");
    try {
      if ("serviceWorker" in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (let registration of registrations) {
          await registration.unregister();
        }
      }
      if ("caches" in window) {
        const cacheNames = await caches.keys();
        for (let name of cacheNames) {
          await caches.delete(name);
        }
      }
      setTimeout(() => {
        localStorage.setItem("app_version", APP_VERSION);
        window.location.reload();
      }, 1000);
    } catch (error) {
      console.error("Error clearing cache:", error);
      window.location.reload();
    }
  };

  const handle_retry = () => {
    set_error(null);
    set_message(null);
    set_loading(false);
    // Re-trigger the check_supabase_schema to see if we're back online
    set_db_status("checking");
    check_supabase_schema().then((res) => {
      set_db_status(res.success ? "connected" : "failed");
    });
  };

  const ErrorDisplay = ({ error }: { error: React.ReactNode }) => {
    const is_fetch_error =
      typeof error === "string" &&
      (error.includes("تعذر الاتصال بالخادم") ||
        error.toLowerCase().includes("failed to fetch") ||
        error.toLowerCase().includes("network error"));

    return (
      <div className="mb-4 p-4 text-sm text-red-800 bg-red-100 rounded-lg flex flex-col gap-3 border border-red-200 shadow-sm animate-in fade-in slide-in-from-top-2">
        <div className="flex items-start gap-3">
          <ExclamationCircleIcon className="w-5 h-5 flex-shrink-0 mt-0.5 text-red-600" />
          <div className="font-medium leading-relaxed">{error}</div>
        </div>
        {is_fetch_error && (
          <div className="flex items-center justify-end gap-2">
            <button
              onClick={handle_retry}
              className="px-4 py-1.5 bg-red-600 text-white rounded-lg text-xs font-bold hover:bg-red-700 transition-all flex items-center gap-2 shadow-sm active:scale-95"
            >
              <ArrowPathIcon
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              إعادة المحاولة الآن
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="flex items-center justify-center min-h-screen bg-gray-100 p-4"
      dir="rtl"
    >
      <div
        className={`w-full transition-all ${
          auth_step === "signup" && signup_step === "plan" && !is_assistant_signup
            ? "max-w-3xl"
            : "max-w-md"
        }`}
      >
        {on_back_to_landing && auth_step !== "otp" && (
          <div className="mb-4 flex justify-start">
            <button
              type="button"
              onClick={on_back_to_landing}
              className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0B192C] hover:text-[#9E7B2F] transition-colors bg-white px-3.5 py-1.5 rounded-lg border border-slate-200 shadow-sm"
            >
              <span>→</span>
              <span>العودة إلى الصفحة الرئيسية</span>
            </button>
          </div>
        )}
        <div className="text-center mb-6 flex flex-col items-center">
          <Logo size="xl" className="h-28 w-28 mb-3" />
          <h1 className="text-3xl font-bold text-gray-800">مكتب المحامي</h1>
          <p className="text-gray-500">إدارة أعمال المحاماة بكفاءة</p>
          <div className="flex flex-col items-center gap-2 mt-2">
            {!is_online ? (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold bg-sky-50 text-sky-900 border border-sky-200">
                <span className="w-2 h-2 rounded-full bg-sky-500"></span>
                <span>
                  {has_saved_offline_account
                    ? "وضع عدم الاتصال — يمكنك الدخول بالحساب المحفوظ محلياً"
                    : "وضع عدم الاتصال — سجل الدخول مرة واحدة بالإنترنت لتفعيل الدخول المحلي"}
                </span>
              </div>
            ) : (
              <div
                className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium ${db_status === "connected" ? "bg-green-100 text-green-800" : db_status === "failed" ? "bg-amber-100 text-amber-800" : "bg-yellow-100 text-yellow-800"}`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${db_status === "connected" ? "bg-green-500" : db_status === "failed" ? "bg-amber-500" : "bg-yellow-500"}`}
                ></span>
                {db_status === "connected"
                  ? "متصل بقاعدة البيانات"
                  : db_status === "failed"
                    ? "الخادم غير متاح حالياً — الدخول المحلي متاح للحسابات المحفوظة"
                    : "جاري فحص الاتصال..."}
              </div>
            )}

            {is_online && is_update_available && (
              <button
                onClick={handle_hard_refresh}
                className="flex items-center gap-2 px-4 py-2 text-xs font-black text-white bg-blue-600 hover:bg-blue-700 rounded-full shadow-md transition-all active:scale-95 animate-pulse mt-1"
                title="تحديث التطبيق لآخر إصدار"
              >
                <ArrowPathIcon className="w-4 h-4" />
                يوجد تحديث جديد، اضغط هنا للتحديث
              </button>
            )}

            {is_online && !is_update_available && (
              <div className="flex flex-col items-center gap-1.5 mt-1">
                <div className="flex items-center gap-2 px-4 py-1.5 text-xs font-bold text-green-700 bg-green-50 border border-green-200 rounded-full shadow-sm">
                  <CheckCircleIcon className="w-4 h-4" />
                  التطبيق محدث لآخر إصدار
                </div>
                <button
                  onClick={handle_hard_refresh}
                  className="flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-full transition-all active:scale-95 cursor-pointer"
                  title="مسح الكاش وتحديث الملفات فورياً دون حذف البيانات"
                >
                  <ArrowPathIcon className="w-3.5 h-3.5 animate-spin-reverse hover:animate-spin" />
                  تحديث إجباري (مسح الذاكرة المؤقتة فقط)
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="bg-white p-8 rounded-lg shadow-md">
          <h2 className="text-2xl font-bold text-center text-gray-700 mb-6">
            {auth_step === "login"
              ? "تسجيل الدخول"
              : auth_step === "signup"
                ? "إنشاء حساب جديد"
                : auth_step === "forgot-password"
                  ? "استعادة كلمة المرور"
                  : "تفعيل الحساب"}
          </h2>

          {error && <ErrorDisplay error={error} />}
          {message && (
            <div className="mb-4 p-4 text-sm text-green-800 bg-green-100 rounded-lg flex items-center gap-2">
              <CheckCircleIcon className="w-5 h-5" />
              {message}
            </div>
          )}
          {info && (
            <div className="mb-4 p-4 text-sm text-blue-800 bg-blue-100 rounded-lg">
              {info}
            </div>
          )}

          {auth_step === "otp" ? (
            <div className="space-y-6">
              {!waiting_approval ? (
                <>
                  <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
                    <div className="flex items-center gap-2 mb-2">
                      <ExclamationCircleIcon className="w-5 h-5" />
                      <p className="font-bold">توثيق رقم الهاتف (شرط للانتقال إلى الاشتراك المدفوع):</p>
                    </div>
                    <p className="mb-2">
                      لا تحتاج لتوثيق رقم الهاتف لبدء الفترة التجريبية المجانية، لكنه شرط للانتقال إلى الاشتراك المدفوع لاحقاً.
                    </p>
                    <ol className="list-decimal list-inside space-y-1 font-medium text-xs">
                      <li>اضغط على الزر أدناه لطلب رمز توثيق رقم الهاتف من إدارة المنصة عبر واتساب.</li>
                      <li>بعد استلام الرمز، أدخله في المربع أدناه لإتمام التوثيق.</li>
                      <li>بعد التوثيق يصبح حسابك جاهزاً للانتقال إلى الاشتراك المدفوع عند انتهاء التجربة.</li>
                    </ol>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const manager_wa_number = "963958932922";
                      const message_text = `طلب رمز توثيق رقم الهاتف:\nالمحامي: ${form.full_name || "مستخدم جديد"}\nرقم الهاتف: ${form.mobile}\nأرغب بتوثيق رقم هاتفي تمهيداً للاشتراك المدفوع.`;
                      const url = `https://wa.me/${manager_wa_number}?text=${encodeURIComponent(message_text)}`;
                      window.open(url, "_blank", "noopener,noreferrer");
                    }}
                    className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 text-white p-3 rounded-lg font-bold transition-all shadow-md hover:shadow-lg active:scale-95"
                  >
                    <ShareIcon className="w-5 h-5" />
                    طلب رمز توثيق رقم الهاتف (واتساب)
                  </button>

                  <div className="relative py-4">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-gray-200"></div>
                    </div>
                    <div className="relative flex justify-center text-xs uppercase">
                      <span className="bg-white px-2 text-gray-500 font-bold">
                        أدخل الكود المستلم
                      </span>
                    </div>
                  </div>

                  <form onSubmit={handle_otp_submit} className="space-y-4">
                    <input
                      type="text"
                      value={otp_code || ""}
                      onChange={(e) =>
                        set_otp_code(
                          e.target.value.replace(/\D/g, "").slice(0, 6),
                        )
                      }
                      className="mt-2 block w-full text-center text-3xl font-black tracking-[0.5em] px-3 py-4 border-2 border-blue-100 rounded-xl focus:ring-4 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all bg-slate-50"
                      placeholder="000000"
                      required
                      autoFocus
                    />
                    <button
                      type="submit"
                      disabled={loading || otp_code.length < 4}
                      className="w-full bg-blue-600 hover:bg-blue-700 text-white p-4 rounded-xl font-bold transition-all shadow-lg shadow-blue-200 disabled:opacity-50 disabled:shadow-none"
                    >
                      {loading ? (
                        <ArrowPathIcon className="w-6 h-6 animate-spin mx-auto" />
                      ) : (
                        "تفعيل الحساب الآن"
                      )}
                    </button>
                  </form>
                </>
              ) : (
                <div className="text-center space-y-4 py-6">
                  <div className="w-16 h-16 bg-amber-100 text-amber-600 rounded-full flex items-center justify-center mx-auto">
                    <ClockIcon className="w-10 h-10" />
                  </div>
                  <h3 className="text-xl font-bold text-gray-800">
                    {is_assistant_signup
                      ? "بانتظار تفعيل الحساب من إدارة المنصة"
                      : "بانتظار تفعيل الحساب"}
                  </h3>
                  <p className="text-gray-600">
                    {is_assistant_signup
                      ? "تم إرسال طلب تسجيلك إلى إدارة المنصة. بعد تفعيل حسابك من الإدارة، سيتم إعلام المحامي المدير لقبول دخولك ومنحك الصلاحيات وإضافتك إلى مكتبه."
                      : "تم التحقق من رقم جوالك. يرجى الانتظار حتى يقوم المدير بمراجعة وتفعيل حسابك بشكل نهائي."}
                  </p>
                  <p className="text-sm text-gray-500">
                    {is_assistant_signup
                      ? "ستتمكن من الدخول للمكتب فور إتمام المرحلتين (تفعيل المنصة ثم موافقة المحامي المدير)."
                      : "ستتمكن من تسجيل الدخول فور تفعيل الحساب."}
                  </p>
                </div>
              )}
              <div className="text-center">
                {on_logout ? (
                  <button
                    onClick={on_logout}
                    className="text-sm text-gray-600 hover:underline"
                  >
                    تسجيل الخروج
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      set_auth_step("login");
                      set_waiting_approval(false);
                    }}
                    className="text-sm text-blue-600 hover:underline"
                  >
                    العودة
                  </button>
                )}
              </div>
            </div>
          ) : auth_step === "forgot-password" ? (
            <div className="space-y-6">
              {forgot_password_step === "request" ? (
                <form
                  onSubmit={handle_forgot_password_request}
                  className="space-y-4"
                >
                  <div>
                    <label className="block text-sm font-medium text-gray-700">
                      رقم الجوال المرتبط بالحساب
                    </label>
                    <input
                      name="mobile"
                      type="tel"
                      value={form.mobile || ""}
                      onChange={handle_input_change}
                      required
                      className="mt-1 block w-full px-3 py-2 border rounded-md"
                      placeholder="09xxxxxxxx"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-blue-600 text-white p-2 rounded"
                  >
                    {loading ? "جاري الإرسال..." : "إرسال طلب استعادة للمدير"}
                  </button>
                </form>
              ) : (
                <form
                  onSubmit={handle_forgot_password_reset}
                  className="space-y-4"
                >
                  <div>
                    <label className="block text-sm font-medium text-gray-700">
                      رمز التحقق (الذي يزودك به المدير)
                    </label>
                    <input
                      type="text"
                      value={otp_code || ""}
                      onChange={(e) =>
                        set_otp_code(
                          e.target.value.replace(/\D/g, "").slice(0, 6),
                        )
                      }
                      className="mt-1 block w-full text-center text-xl tracking-widest px-3 py-2 border rounded-md"
                      placeholder="------"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700">
                      كلمة المرور الجديدة
                    </label>
                    <div className="relative mt-1">
                      <input
                        type={show_password ? "text" : "password"}
                        value={new_password || ""}
                        onChange={(e) => set_new_password(e.target.value)}
                        required
                        className="block w-full px-3 py-2 border rounded-md"
                      />
                      <button
                        type="button"
                        onClick={() => set_show_password(!show_password)}
                        className="absolute inset-y-0 left-0 px-3 flex items-center text-gray-400"
                      >
                        {show_password ? (
                          <EyeSlashIcon className="w-5 h-5" />
                        ) : (
                          <EyeIcon className="w-5 h-5" />
                        )}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-green-600 text-white p-2 rounded"
                  >
                    {loading ? "جاري التحديث..." : "تغيير كلمة المرور"}
                  </button>
                </form>
              )}
              <div className="text-center">
                <button
                  onClick={() => {
                    set_auth_step("login");
                    set_forgot_password_step("request");
                    set_error(null);
                    set_message(null);
                  }}
                  className="text-sm text-blue-600"
                >
                  العودة لتسجيل الدخول
                </button>
              </div>
            </div>
          ) : auth_step === "signup" && signup_step === "plan" && !is_assistant_signup ? (
            <div className="space-y-6">
              <div className="text-center space-y-1.5">
                <h3 className="text-lg font-extrabold text-slate-900">
                  الخطوة 1: اختر نوع الاشتراك المناسب لمكتبك
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  اختر <strong>اشتراك فردي</strong> أو <strong>اشتراك جماعي</strong> لبدء <strong>فترة تجريبية مجانية</strong> لمدة شهرين فوراً مع كامل مزايا باقتك ودون الحاجة لتوثيق رقم الهاتف قبل الدخول.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[SOLO_PACKAGE_ID, GROUP_PACKAGE_ID].map((pkgId) => {
                  const pkg =
                    available_packages.find((p) => p.id === pkgId) ||
                    DEFAULT_SUBSCRIPTION_PACKAGES.find((p) => p.id === pkgId)!;
                  const isSelected = selected_package_id === pkgId;
                  const isGroup = pkgId === GROUP_PACKAGE_ID;

                  return (
                    <button
                      key={pkgId}
                      type="button"
                      onClick={() => set_selected_package_id(pkgId)}
                      className={`text-right p-5 rounded-2xl border-2 transition-all flex flex-col gap-3 ${
                        isSelected
                          ? "border-blue-600 bg-blue-50/60 shadow-md ring-2 ring-blue-100"
                          : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 w-full">
                        <div>
                          <span
                            className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full mb-2 ${
                              isGroup
                                ? "bg-indigo-100 text-indigo-800"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {isGroup ? "حساب رئيسي + مساعدين" : "حساب مستقل لمحامٍ واحد"}
                          </span>
                          <h4 className="text-base font-extrabold text-slate-900">
                            {pkg.name}
                          </h4>
                          <p className="text-xs text-slate-600 mt-0.5">
                            {pkg.tagline}
                          </p>
                        </div>
                        <span
                          className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${
                            isSelected
                              ? "border-blue-600 bg-blue-600 text-white"
                              : "border-slate-300 bg-white"
                          }`}
                        >
                          {isSelected && <CheckCircleIcon className="w-4 h-4" />}
                        </span>
                      </div>

                      <div className="border-t border-slate-200/80 pt-3 space-y-2 w-full">
                        <p className="text-[11px] font-bold text-slate-500">
                          أبرز المزايا والقيود:
                        </p>
                        <ul className="space-y-1.5 text-xs text-slate-700">
                          {(pkg.features || []).map((feat, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <CheckCircleIcon className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                              <span>{feat}</span>
                            </li>
                          ))}
                          {!isGroup && (
                            <li className="flex items-start gap-2 text-amber-800 font-semibold">
                              <ExclamationCircleIcon className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                              <span>لا يتيح إنشاء حسابات مساعدين أو ربط محامين آخرين بالمكتب.</span>
                            </li>
                          )}
                          {isGroup && (
                            <li className="flex items-start gap-2 text-indigo-800 font-semibold">
                              <UserGroupIcon className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                              <span>عدد الحسابات المسموح بها يحدده مدير المنصة عند التفعيل (الافتراضي: {pkg.default_account_limit || 5} حسابات).</span>
                            </li>
                          )}
                        </ul>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 leading-relaxed space-y-1">
                <p>
                  <strong>تفعيل فوري لفترة تجريبية مجانية (شهران / 60 يوماً):</strong> بمجرد إتمام التسجيل ستحصل مباشرة على كامل مزايا الاشتراك الذي اخترته (بما فيها إضافة المساعدين وإدارة صلاحياتهم في الاشتراك الجماعي) دون التحقق من رقم الهاتف.
                </p>
                <p>
                  تُحفظ حالة الرقم كـ <strong>رقم هاتف غير موثّق</strong>، ويمكنك توثيقه خلال الفترة التجريبية لأن <strong>توثيق رقم الهاتف شرط للانتقال إلى الاشتراك المدفوع</strong>.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => {
                    set_error(null);
                    set_is_assistant_signup(false);
                    set_signup_step("details");
                  }}
                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-3 px-4 rounded-xl font-bold text-sm transition-colors shadow-sm"
                >
                  المتابعة بالتسجيل ({getPackageLabelArabic(selected_package_id)})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    set_error(null);
                    set_is_assistant_signup(true);
                    set_signup_step("details");
                  }}
                  className="px-4 py-3 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-900 font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <UserGroupIcon className="w-4 h-4 shrink-0" />
                  <span>التسجيل كمساعد لمحامٍ</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handle_auth} className="space-y-6">
              {auth_step === "signup" && (
                <>
                  {!is_assistant_signup && (
                    <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                      <div className="text-xs sm:text-sm">
                        <span className="text-slate-500">نوع الاشتراك المختار: </span>
                        <strong className="text-slate-900">
                          {getPackageLabelArabic(selected_package_id)}
                        </strong>
                        <p className="text-[11px] text-emerald-700 mt-0.5 font-semibold">
                          تفعيل فوري لفترة تجريبية مجانية (شهران) بكامل مزايا الباقة
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => set_signup_step("plan")}
                        className="text-xs font-bold text-blue-700 hover:text-blue-900 bg-white border border-blue-200 px-3 py-1.5 rounded-lg shrink-0"
                      >
                        تغيير الباقة
                      </button>
                    </div>
                  )}
                  <div>
                    <label className="block text-sm font-medium text-gray-700">
                      الاسم الكامل
                    </label>
                    <input
                      name="full_name"
                      value={form.full_name || ""}
                      onChange={handle_input_change}
                      required
                      className="mt-1 block w-full px-3 py-2 border rounded-md"
                    />
                  </div>
                  {!is_assistant_signup &&
                    selected_package_id === SOLO_PACKAGE_ID ? (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 leading-relaxed flex items-start gap-2">
                      <ExclamationCircleIcon className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        <strong>باقة المحامي الفردي</strong> مخصصة لمحامٍ واحد فقط ولا تتيح تسجيل أو ربط محامٍ مساعد.
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 p-3 bg-blue-50 border border-blue-200 rounded-md">
                      <input
                        type="checkbox"
                        id="is_assistant_signup"
                        checked={is_assistant_signup}
                        onChange={(e) =>
                          set_is_assistant_signup(e.target.checked)
                        }
                        className="w-4 h-4 text-blue-600 rounded"
                      />
                      <label
                        htmlFor="is_assistant_signup"
                        className="text-sm font-medium text-blue-900 cursor-pointer flex items-center gap-2"
                      >
                        <UserGroupIcon className="w-4 h-4" />
                        التسجيل كمساعد لمحامي
                      </label>
                    </div>
                  )}
                  {is_assistant_signup && (
                    <div className="animate-fade-in">
                      <label className="block text-sm font-medium text-gray-700">
                        رقم جوال المحامي الرئيسي
                      </label>
                      <input
                        name="lawyer_mobile"
                        type="tel"
                        value={form.lawyer_mobile || ""}
                        onChange={handle_input_change}
                        required={is_assistant_signup}
                        placeholder="09xxxxxxxx"
                        className="mt-1 block w-full px-3 py-2 border border-blue-300 rounded-md bg-blue-50"
                      />
                      <p className="text-xs text-gray-500 mt-1">
                        سيتم ربط حسابك بمكتب المحامي صاحب هذا الرقم.
                      </p>
                    </div>
                  )}
                </>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  رقم الجوال
                </label>
                <input
                  name="mobile"
                  type="tel"
                  value={form.mobile || ""}
                  onChange={handle_input_change}
                  required
                  className="mt-1 block w-full px-3 py-2 border rounded-md"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  كلمة المرور
                </label>
                <div className="relative mt-1">
                  <input
                    name="password"
                    type={show_password ? "text" : "password"}
                    value={form.password || ""}
                    onChange={handle_input_change}
                    required
                    className="block w-full px-3 py-2 border rounded-md"
                  />
                  <button
                    type="button"
                    onClick={() => set_show_password(!show_password)}
                    className="absolute inset-y-0 left-0 px-3 flex items-center text-gray-400"
                  >
                    {show_password ? (
                      <EyeSlashIcon className="w-5 h-5" />
                    ) : (
                      <EyeIcon className="w-5 h-5" />
                    )}
                  </button>
                </div>
                {auth_step === "login" && (
                  <div className="mt-2 text-left">
                    <button
                      type="button"
                      onClick={() => {
                        set_auth_step("forgot-password");
                        set_error(null);
                        set_message(null);
                      }}
                      className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1"
                    >
                      <KeyIcon className="w-4 h-4" />
                      نسيت كلمة المرور؟
                    </button>
                  </div>
                )}
              </div>
              {auth_step === "signup" && (
                <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-xs font-bold text-slate-700">
                    الموافقة الإلزامية قبل إنشاء الحساب:
                  </p>
                  <label className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={agree_privacy}
                      onChange={(e) => set_agree_privacy(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
                    />
                    <span className="leading-snug">
                      أوافق على{" "}
                      <button
                        type="button"
                        onClick={() => set_viewing_legal_doc("privacy_policy")}
                        className="font-bold text-blue-700 hover:text-blue-900 underline underline-offset-2"
                      >
                        سياسة الخصوصية وحماية البيانات
                      </button>
                      .
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={agree_terms}
                      onChange={(e) => set_agree_terms(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
                    />
                    <span className="leading-snug">
                      أوافق على{" "}
                      <button
                        type="button"
                        onClick={() => set_viewing_legal_doc("terms_of_use")}
                        className="font-bold text-blue-700 hover:text-blue-900 underline underline-offset-2"
                      >
                        شروط الاستخدام وإخلاء المسؤولية القانونية
                      </button>
                      .
                    </span>
                  </label>
                </div>
              )}
              <button
                type="submit"
                disabled={
                  loading ||
                  (auth_step === "signup" && (!agree_privacy || !agree_terms))
                }
                className="w-full bg-blue-600 hover:bg-blue-700 text-white p-2.5 rounded-lg font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading
                  ? "جاري التحميل..."
                  : auth_step === "login"
                    ? !is_online || !supabase
                      ? "الدخول دون إنترنت"
                      : "تسجيل الدخول"
                    : "إنشاء الحساب"}
              </button>
            </form>
          )}
          {auth_step !== "otp" && auth_step !== "forgot-password" && (
            <p className="mt-6 text-center text-sm text-gray-600">
              {auth_step === "login" ? "ليس لديك حساب؟" : "لديك حساب بالفعل؟"}
              <a
                href="#"
                onClick={toggle_view}
                className="font-medium text-blue-600 ms-1"
              >
                {auth_step === "login" ? "أنشئ حساباً جديداً" : "سجل الدخول"}
              </a>
            </p>
          )}
        </div>

        <div className="mt-8 text-center space-y-2.5">
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs font-semibold text-slate-600">
            <button
              type="button"
              onClick={() => set_viewing_legal_doc("privacy_policy")}
              className="hover:text-[#0B192C] underline underline-offset-4"
            >
              سياسة الخصوصية وحماية البيانات
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={() => set_viewing_legal_doc("terms_of_use")}
              className="hover:text-[#0B192C] underline underline-offset-4"
            >
              شروط الاستخدام وإخلاء المسؤولية
            </button>
          </div>
          <p className="text-xs text-gray-400">الإصدار: 28-12-2026</p>
          <p className="text-xs text-gray-400">
            جميع حقوق الملكية محفوظة لشركة الحلول التقنية ©{" "}
            {new Date().getFullYear()}
          </p>
        </div>
      </div>
      {viewing_legal_doc && (
        <LegalDocumentModal
          docType={viewing_legal_doc}
          onClose={() => set_viewing_legal_doc(null)}
        />
      )}
    </div>
  );
};

export default LoginPage;
