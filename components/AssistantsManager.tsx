import * as React from "react";
import {
  Profile,
  Permissions,
  default_permissions,
  EMPTY_ASSISTANT_PERMISSIONS,
} from "../types";
import { useData } from "../context/DataContext";
import { get_supabase_client } from "../supabaseClient";
import { useFeedback } from "../context/FeedbackContext";
import {
  UserIcon,
  CheckCircleIcon,
  NoSymbolIcon,
  PencilIcon,
  TrashIcon,
  ShieldCheckIcon,
} from "./icons";
import {
  FULL_OWNER_PERMISSIONS,
  hasAnyGrantedAssistantPermission,
  isAssistantAcceptedByLawyer,
  normalizeIdentityString,
  normalizePermissions,
} from "../utils/visibilityControl";
import {
  canAcceptOrActivateAssistant,
  canLawyerManageAssistants,
  getOfficeAccountUsage,
  getPackageLabelArabic,
} from "../utils/subscriptionUtils";

interface AssistantsManagerProps {
  onClose: () => void;
}

const PermissionsEditor: React.FC<{
  permissions: Permissions;
  onChange: (newPermissions: Permissions) => void;
}> = ({ permissions, onChange }) => {
  const handleToggle = (key: keyof Permissions) => {
    onChange({ ...permissions, [key]: !permissions[key] });
  };

  const applyPreset = (preset: "all" | "default" | "none") => {
    const keepRestriction = Boolean(permissions.only_assigned_tasks_and_sessions);
    if (preset === "all") {
      onChange({
        ...FULL_OWNER_PERMISSIONS,
        only_assigned_tasks_and_sessions: keepRestriction,
      });
    } else if (preset === "default") {
      onChange({
        ...default_permissions,
        only_assigned_tasks_and_sessions: keepRestriction,
      });
    } else {
      onChange({
        ...EMPTY_ASSISTANT_PERMISSIONS,
        only_assigned_tasks_and_sessions: keepRestriction,
      });
    }
  };

  const groups = [
    {
      title: "عام",
      items: [
        { key: "can_view_agenda", label: "عرض المفكرة والصفحة الرئيسية" },
      ],
    },
    {
      title: "الموكلين",
      items: [
        { key: "can_view_clients", label: "عرض الموكلين" },
        { key: "can_add_client", label: "إضافة موكل" },
        { key: "can_edit_client", label: "تعديل بيانات موكل" },
        { key: "can_delete_client", label: "حذف موكل" },
      ],
    },
    {
      title: "القضايا",
      items: [
        { key: "can_view_cases", label: "عرض القضايا" },
        { key: "can_add_case", label: "إضافة قضية" },
        { key: "can_edit_case", label: "تعديل قضية" },
        { key: "can_delete_case", label: "حذف قضية" },
        { key: "can_rollover_cases", label: "تدوير الدعاوى السنوي" },
      ],
    },
    {
      title: "الجلسات",
      items: [
        { key: "can_view_sessions", label: "عرض الجلسات" },
        { key: "can_add_session", label: "إضافة جلسة" },
        { key: "can_edit_session", label: "تعديل جلسة" },
        { key: "can_postpone_session", label: "ترحيل جلسة" },
        { key: "can_decide_session", label: "حسم جلسة/مرحلة" },
        { key: "can_delete_session", label: "حذف جلسة" },
      ],
    },
    {
      title: "المالية والمحاسبة",
      items: [
        {
          key: "can_view_finance",
          label: "الاطلاع على المحاسبة (موكلين/قضايا/مكتب)",
        },
        { key: "can_add_financial_entry", label: "إضافة قيود مالية" },
        { key: "can_delete_financial_entry", label: "حذف قيود مالية" },
        { key: "can_manage_invoices", label: "إدارة الفواتير" },
      ],
    },
    {
      title: "الوثائق",
      items: [
        { key: "can_view_documents", label: "عرض الوثائق" },
        { key: "can_download_documents", label: "تنزيل الملفات والوثائق" },
        { key: "can_add_document", label: "رفع وثائق" },
        { key: "can_delete_document", label: "حذف وثائق" },
        { key: "can_sync_archive", label: "مزامنة الأرشيف المحلي" },
      ],
    },
    {
      title: "المهام الإدارية",
      items: [
        { key: "can_view_admin_tasks", label: "عرض المهام" },
        { key: "can_add_admin_task", label: "إضافة مهمة" },
        { key: "can_edit_admin_task", label: "تعديل مهمة" },
        { key: "can_delete_admin_task", label: "حذف مهمة" },
      ],
    },
    {
      title: "أخرى",
      items: [{ key: "can_view_reports", label: "عرض التقارير والتحليلات" }],
    },
  ];

  return (
    <div className="mt-4 bg-gray-50 p-4 rounded-lg h-96 overflow-y-auto space-y-4">
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-3.5 shadow-xs">
        <label className="flex items-start gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(permissions.only_assigned_tasks_and_sessions)}
            onChange={() => handleToggle("only_assigned_tasks_and_sessions")}
            className="w-4 h-4 mt-0.5 text-amber-600 bg-white border-gray-300 rounded focus:ring-amber-500 shrink-0"
          />
          <div>
            <span className="block text-sm font-bold text-gray-900">
              عرض المهام والجلسات الموكلة لهذا المساعد فقط
            </span>
            <span className="block text-xs text-gray-600 mt-0.5">
              عند تفعيل هذا الخيار يقتصر عرض المهام والجلسات (القادمة والمؤجلة وسجل الجلسات) على ما هو مسند لهذا المساعد شخصياً فقط، ولا يمكنه اختيار عرض الجميع.
            </span>
          </div>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <h4 className="font-bold text-gray-800">
          تحديد الصلاحيات الدقيقة:
        </h4>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => applyPreset("all")}
            className="px-2.5 py-1 text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 rounded hover:bg-blue-100"
          >
            تحديد الكل
          </button>
          <button
            type="button"
            onClick={() => applyPreset("default")}
            className="px-2.5 py-1 text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded hover:bg-emerald-100"
          >
            الصلاحيات الأساسية
          </button>
          <button
            type="button"
            onClick={() => applyPreset("none")}
            className="px-2.5 py-1 text-xs font-medium bg-gray-100 text-gray-700 border border-gray-200 rounded hover:bg-gray-200"
          >
            إلغاء الكل
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {groups.map((group, idx) => (
          <div key={idx} className="bg-white p-3 rounded shadow-sm border">
            <h5 className="font-semibold text-blue-600 mb-2">{group.title}</h5>
            <div className="space-y-2">
              {group.items.map((item) => (
                <label
                  key={item.key}
                  className="flex items-center gap-2 cursor-pointer p-1 hover:bg-gray-50 rounded"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(permissions[item.key as keyof Permissions])}
                    onChange={() => handleToggle(item.key as keyof Permissions)}
                    className="w-4 h-4 text-blue-600 bg-white border-gray-300 rounded focus:ring-blue-500"
                  />
                  <span className="text-sm text-gray-700">{item.label}</span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const AssistantsManager: React.FC<AssistantsManagerProps> = ({ onClose }) => {
  const {
    profiles,
    set_profiles,
    user_id,
    effective_user_id,
    assistants: dropdownAssistants,
    set_assistants,
    delete_assistant,
  } = useData();
  const { showFeedback, confirm } = useFeedback();
  const [assistants, setAssistants] = React.useState<Profile[]>([]);
  const [editingAssistant, setEditingAssistant] =
    React.useState<Profile | null>(null);
  const [tempPermissions, setTempPermissions] = React.useState<Permissions>(
    EMPTY_ASSISTANT_PERMISSIONS,
  );
  const supabase = get_supabase_client();
  const officeOwnerId = effective_user_id || user_id;
  const ownerProfile = React.useMemo(
    () => profiles.find((p) => p.id === officeOwnerId) || null,
    [profiles, officeOwnerId],
  );
  const manageCheck = React.useMemo(
    () => canLawyerManageAssistants(ownerProfile, profiles),
    [ownerProfile, profiles],
  );
  const usage = React.useMemo(
    () => getOfficeAccountUsage(ownerProfile, profiles),
    [ownerProfile, profiles],
  );
  const usagePercent = Math.min(
    100,
    Math.round((usage.usedAccounts / Math.max(1, usage.accountLimit)) * 100),
  );

  React.useEffect(() => {
    // Filter profiles to find users where lawyer_id == current office owner's ID
    if (officeOwnerId) {
      setAssistants(profiles.filter((p) => p.lawyer_id === officeOwnerId));
    }
  }, [profiles, officeOwnerId]);

  const ensureAssistantInDropdown = React.useCallback(
    async (fullName?: string | null) => {
      const trimmed = String(fullName || "").trim();
      if (!trimmed || trimmed === "بدون تخصيص" || !officeOwnerId) return;

      const normTarget = normalizeIdentityString(trimmed);
      const alreadyExists = (dropdownAssistants || []).some((a) => {
        const name = typeof a === "string" ? a : a?.name;
        return normalizeIdentityString(name) === normTarget;
      });

      if (!alreadyExists) {
        set_assistants((prev) => [
          ...prev,
          { name: trimmed, user_id: officeOwnerId },
        ]);
      }

      if (supabase) {
        try {
          await supabase.from("assistants").upsert(
            [
              {
                name: trimmed,
                user_id: officeOwnerId,
                updated_at: new Date().toISOString(),
              },
            ],
            { onConflict: "name,user_id" },
          );
        } catch (err) {
          console.warn("Notice: ensureAssistantInDropdown:", err);
        }
      }
    },
    [dropdownAssistants, officeOwnerId, set_assistants, supabase],
  );

  const handleUpdateAssistant = async (
    assistant: Profile,
    updates: Partial<Profile>,
    successMessage?: string,
  ) => {
    if (!supabase) return;

    try {
      const payload = {
        ...updates,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from("profiles")
        .update(payload)
        .eq("id", assistant.id);
      if (error) throw error;

      set_profiles((prev) =>
        prev.map((p) => (p.id === assistant.id ? { ...p, ...payload } : p)),
      );
      if (updates.permissions && (updates.permissions as Permissions).office_approved) {
        await ensureAssistantInDropdown(assistant.full_name);
      }
      if (editingAssistant?.id === assistant.id) setEditingAssistant(null);
      showFeedback(
        successMessage || "تم تحديث صلاحيات المساعد بنجاح.",
        "success",
      );
    } catch (err: any) {
      showFeedback("فشل تحديث بيانات المساعد: " + err.message, "error");
    }
  };

  const handleEditPermissions = (assistant: Profile) => {
    if (!manageCheck.allowed) {
      showFeedback(
        manageCheck.reason || "لا يمكنك إدارة المساعدين ضمن باقة اشتراكك الحالية.",
        "warning",
      );
      return;
    }
    if (!assistant.is_approved) {
      showFeedback(
        "يجب تفعيل حساب المساعد من إدارة المنصة أولاً قبل قبوله في المكتب أو منحه الصلاحيات.",
        "warning",
      );
      return;
    }
    const isAlreadyAcceptedActive =
      isAssistantAcceptedByLawyer(assistant, assistant.permissions) &&
      assistant.is_active !== false;
    if (!isAlreadyAcceptedActive) {
      const seatCheck = canAcceptOrActivateAssistant(
        ownerProfile,
        profiles,
        assistant.id,
      );
      if (!seatCheck.allowed) {
        showFeedback(
          seatCheck.reason || "تم الوصول إلى الحد الأقصى للحسابات المسموح بها.",
          "warning",
        );
        return;
      }
    }
    setEditingAssistant(assistant);
    setTempPermissions(normalizePermissions(assistant.permissions, assistant));
  };

  const handleToggleOfficeActive = (assistant: Profile) => {
    if (!manageCheck.allowed) {
      showFeedback(
        manageCheck.reason || "لا يمكنك إدارة المساعدين ضمن باقة اشتراكك الحالية.",
        "warning",
      );
      return;
    }
    if (!assistant.is_approved) {
      showFeedback(
        "حساب المساعد لم يُفعّل من إدارة المنصة بعد.",
        "warning",
      );
      return;
    }

    const currentNormalized = normalizePermissions(
      assistant.permissions,
      assistant,
    );
    const isAccepted = isAssistantAcceptedByLawyer(assistant, currentNormalized);

    if (!isAccepted) {
      handleEditPermissions(assistant);
      showFeedback(
        "يرجى تحديد الصلاحيات والضغط على «قبول، منح الصلاحيات، وإضافة للمكتب».",
        "info",
      );
      return;
    }

    const nextActive = assistant.is_active === false;
    if (nextActive) {
      const seatCheck = canAcceptOrActivateAssistant(
        ownerProfile,
        profiles,
        assistant.id,
      );
      if (!seatCheck.allowed) {
        showFeedback(
          seatCheck.reason || "تم الوصول إلى الحد الأقصى للحسابات المسموح بها.",
          "error",
        );
        return;
      }
    }

    handleUpdateAssistant(
      assistant,
      { is_active: nextActive },
      nextActive
        ? "تم تفعيل دخول المساعد إلى المكتب."
        : "تم إيقاف دخول المساعد إلى المكتب.",
    );
  };

  const savePermissions = (acceptIntoOffice = false) => {
    if (!editingAssistant) return;
    if (!manageCheck.allowed) {
      showFeedback(
        manageCheck.reason || "لا يمكنك إدارة المساعدين ضمن باقة اشتراكك الحالية.",
        "error",
      );
      return;
    }
    if (!editingAssistant.is_approved) {
      showFeedback(
        "لا يمكن قبول المساعد قبل تفعيل حسابه من إدارة المنصة.",
        "error",
      );
      return;
    }

    if (acceptIntoOffice) {
      const seatCheck = canAcceptOrActivateAssistant(
        ownerProfile,
        profiles,
        editingAssistant.id,
      );
      if (!seatCheck.allowed) {
        showFeedback(
          seatCheck.reason || "تم الوصول إلى الحد الأقصى للحسابات المسموح بها.",
          "error",
        );
        return;
      }
    }

    const normalizedPayload: Permissions = {
      ...EMPTY_ASSISTANT_PERMISSIONS,
      ...tempPermissions,
      only_assigned_tasks_and_sessions: Boolean(
        tempPermissions.only_assigned_tasks_and_sessions,
      ),
      office_approved: true,
    };

    const hasGranted = hasAnyGrantedAssistantPermission(normalizedPayload);
    const wasAccepted = isAssistantAcceptedByLawyer(
      editingAssistant,
      editingAssistant.permissions,
    );

    if ((acceptIntoOffice || wasAccepted) && !hasGranted) {
      showFeedback(
        "يجب منح صلاحية واحدة على الأقل ليتمكن المساعد من الدخول إلى المكتب.",
        "error",
      );
      return;
    }

    const updates: Partial<Profile> = {
      permissions: normalizedPayload,
    };

    if (acceptIntoOffice) {
      updates.is_active = true;
    }

    handleUpdateAssistant(
      editingAssistant,
      updates,
      acceptIntoOffice
        ? "تم قبول المساعد ومنحه الصلاحيات وإضافته إلى مكتبك بنجاح."
        : "تم تحديث صلاحيات المساعد بنجاح.",
    );
  };

  const handle_delete = async (assistant: Profile) => {
    confirm({
      title: "إزالة مساعد من المكتب",
      message:
        "هل أنت متأكد من إزالة هذا المساعد؟ سيتم إلغاء ارتباطه بمكتبك ولن يتمكن من الوصول إلى بيانات المكتب.",
      confirmText: "نعم، إزالة",
      cancelText: "إلغاء",
      variant: "danger",
      onConfirm: async () => {
        if (!supabase) return;
        try {
          const { error } = await supabase
            .from("profiles")
            .update({
              lawyer_id: null,
              permissions: null,
              is_active: false,
              updated_at: new Date().toISOString(),
            })
            .eq("id", assistant.id);
          if (error) throw error;
          set_profiles((prev) => prev.filter((p) => p.id !== assistant.id));
          if (assistant.full_name && assistant.full_name !== "بدون تخصيص") {
            delete_assistant(assistant.full_name);
          }
          showFeedback("تمت إزالة المساعد من المكتب بنجاح.", "success");
        } catch (err: any) {
          showFeedback("فشل إزالة المساعد: " + err.message, "error");
        }
      },
    });
  };

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white p-6 rounded-lg shadow-xl w-full max-w-4xl max-h-[95vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center mb-4 border-b pb-4">
          <div>
            <h2 className="text-xl font-bold text-gray-800">
              إدارة المساعدين وصلاحياتهم
            </h2>
            {ownerProfile && (
              <p className="text-xs text-gray-500 mt-0.5">
                الباقة المعتمدة: {getPackageLabelArabic(ownerProfile.subscription_package_id, ownerProfile.role === "admin" ? "صلاحيات مدير المنصة" : "اشتراك المكتب الجماعي")}
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-700 font-bold text-xl"
          >
            &times;
          </button>
        </div>

        {!manageCheck.allowed ? (
          <div className="mb-4 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900">
            {manageCheck.reason}
          </div>
        ) : (
          <div className="mb-4 p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-bold text-slate-800">
                المستخدم {usage.usedAccounts} من أصل {usage.accountLimit} حساب
              </span>
              <span className="text-xs text-slate-600">
                (محامٍ رئيسي + {usage.activeAssistants} مساعد نشط
                {usage.remainingSeats > 0
                  ? ` • متاح ${usage.remainingSeats}`
                  : " • اكتمل الحد"}
                )
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  usage.remainingSeats === 0 ? "bg-red-500" : "bg-blue-600"
                }`}
                style={{ width: `${usagePercent}%` }}
              />
            </div>
            {usage.remainingSeats === 0 && (
              <p className="text-xs font-semibold text-red-700">
                تم بلوغ الحد الأقصى للحسابات المسموح بها في باقة مكتبك. لقبول أو تفعيل مساعدين إضافيين يرجى التواصل مع إدارة المنصة لرفع العدد المسموح.
              </p>
            )}
          </div>
        )}

        <div className="flex-grow overflow-y-auto p-1">
          {assistants.length === 0 ? (
            <div className="text-center py-8 text-gray-500 bg-gray-50 rounded-lg border border-dashed border-gray-300">
              <UserIcon className="w-12 h-12 mx-auto text-gray-400 mb-2" />
              <p>لا يوجد مساعدين مرتبطين بحسابك حالياً.</p>
              <p className="text-sm mt-2">
                يمكن للمساعدين الانضمام إليك عن طريق إدخال رقم هاتفك أثناء تسجيل
                حساب جديد.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {assistants.map((assistant) => {
                const normalizedPerms = normalizePermissions(
                  assistant.permissions,
                  assistant,
                );
                const isPlatformActivated = Boolean(assistant.is_approved);
                const isOfficeAccepted = isAssistantAcceptedByLawyer(
                  assistant,
                  normalizedPerms,
                );
                const isOfficeActive = assistant.is_active !== false;

                return (
                  <div
                    key={assistant.id}
                    className={`border rounded-lg p-4 shadow-sm hover:shadow-md transition-shadow ${
                      !isPlatformActivated
                        ? "bg-slate-50 border-slate-200"
                        : !isOfficeAccepted
                          ? "bg-amber-50/50 border-amber-300"
                          : "bg-white"
                    }`}
                  >
                    <div className="flex flex-wrap justify-between items-start gap-3">
                      <div className="flex items-center gap-3">
                        <div className="bg-blue-100 p-2 rounded-full">
                          <UserIcon className="w-6 h-6 text-blue-600" />
                        </div>
                        <div>
                          <h3 className="font-bold text-gray-800">
                            {assistant.full_name}
                          </h3>
                          <p className="text-sm text-gray-500" dir="ltr">
                            {assistant.mobile_number}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {!isPlatformActivated ? (
                              <span className="inline-block px-2 py-0.5 bg-slate-200 text-slate-700 text-xs rounded-full font-semibold">
                                بانتظار تفعيل الحساب من إدارة المنصة
                              </span>
                            ) : !isOfficeAccepted ? (
                              <span className="inline-block px-2 py-0.5 bg-amber-100 text-amber-800 text-xs rounded-full font-semibold">
                                مفعّل من المنصة — يرغب بالدخول إلى مكتبك
                              </span>
                            ) : !isOfficeActive ? (
                              <span className="inline-block px-2 py-0.5 bg-red-100 text-red-700 text-xs rounded-full font-semibold">
                                موقوف عن دخول المكتب
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 bg-green-100 text-green-800 text-xs rounded-full font-semibold">
                                مفعّل داخل المكتب
                              </span>
                            )}
                            <span
                              className={`inline-block px-2 py-0.5 text-xs rounded-full font-semibold ${
                                assistant.mobile_verified
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : "bg-amber-50 text-amber-800 border border-amber-200"
                              }`}
                            >
                              {assistant.mobile_verified
                                ? "رقم هاتف موثّق"
                                : "رقم هاتف غير موثّق"}
                            </span>
                            {Boolean(
                              normalizedPerms.only_assigned_tasks_and_sessions,
                            ) && (
                              <span className="inline-block px-2 py-0.5 bg-amber-100 text-amber-800 text-xs rounded-full font-medium">
                                المهام والجلسات الموكلة إليه فقط
                              </span>
                            )}
                          </div>
                          {!isPlatformActivated && (
                            <p className="text-xs text-slate-500 mt-1.5">
                              لا يمكن قبوله أو منحه الصلاحيات قبل تفعيل الحساب من إدارة المنصة.
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {isPlatformActivated && !isOfficeAccepted && (
                          <button
                            onClick={() => handleEditPermissions(assistant)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                          >
                            <ShieldCheckIcon className="w-4 h-4" />
                            <span>قبول الانضمام ومنح الصلاحيات</span>
                          </button>
                        )}
                        {isPlatformActivated && isOfficeAccepted && (
                          <>
                            <button
                              onClick={() => handleToggleOfficeActive(assistant)}
                              className={`p-2 rounded-full transition-colors ${isOfficeActive ? "bg-green-100 text-green-600 hover:bg-green-200" : "bg-red-100 text-red-500 hover:bg-red-200"}`}
                              title={
                                isOfficeActive
                                  ? "إيقاف دخول المكتب"
                                  : "تفعيل دخول المكتب"
                              }
                            >
                              {isOfficeActive ? (
                                <CheckCircleIcon className="w-5 h-5" />
                              ) : (
                                <NoSymbolIcon className="w-5 h-5" />
                              )}
                            </button>
                            <button
                              onClick={() => handleEditPermissions(assistant)}
                              className={`p-2 rounded-full hover:bg-blue-200 transition-colors ${editingAssistant?.id === assistant.id ? "bg-blue-200 text-blue-800" : "bg-blue-100 text-blue-600"}`}
                              title="تعديل الصلاحيات"
                            >
                              <PencilIcon className="w-5 h-5" />
                            </button>
                          </>
                        )}
                        <button
                          onClick={() => handle_delete(assistant)}
                          className="p-2 bg-red-100 text-red-600 rounded-full hover:bg-red-200 transition-colors"
                          title={!isOfficeAccepted ? "رفض وإزالة الطلب" : "إزالة من المكتب"}
                        >
                          <TrashIcon className="w-5 h-5" />
                        </button>
                      </div>
                    </div>

                    {editingAssistant?.id === assistant.id && isPlatformActivated && (
                      <div className="mt-4 border-t pt-4 animate-fade-in">
                        {!isOfficeAccepted && (
                          <div className="mb-3 p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 font-medium">
                            تم تفعيل حساب هذا المساعد من إدارة المنصة ويرغب الدخول إلى مكتبك. حدد الصلاحيات التي تريد منحها له ثم اضغط على «قبول، منح الصلاحيات، وإضافة للمكتب».
                          </div>
                        )}
                        <PermissionsEditor
                          permissions={tempPermissions}
                          onChange={setTempPermissions}
                        />
                        <div className="mt-4 flex flex-wrap justify-end gap-2">
                          <button
                            onClick={() => setEditingAssistant(null)}
                            className="px-4 py-2 text-sm bg-gray-200 rounded hover:bg-gray-300"
                          >
                            إلغاء
                          </button>
                          {!isOfficeAccepted ? (
                            <button
                              onClick={() => savePermissions(true)}
                              className="px-4 py-2 text-sm font-bold bg-green-600 text-white rounded hover:bg-green-700"
                            >
                              قبول، منح الصلاحيات، وإضافة للمكتب
                            </button>
                          ) : (
                            <button
                              onClick={() => savePermissions(false)}
                              className="px-4 py-2 text-sm font-bold bg-blue-600 text-white rounded hover:bg-blue-700"
                            >
                              حفظ الصلاحيات
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AssistantsManager;
