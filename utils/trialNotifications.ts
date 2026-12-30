import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Profile,
  SubscriptionNotificationRecord,
  TrialMilestoneKey,
} from "../types";
import { getTrialCountdownInfo } from "./subscriptionUtils";

const LOCAL_NOTIFS_PREFIX = "lawyerAppTrialNotifications_v1_";

export interface MilestoneDefinition {
  key: TrialMilestoneKey;
  triggerAtDaysOrLess: number;
  title: string;
  buildMessage: (daysRemaining: number, isVerified: boolean) => string;
  severity: "info" | "warning" | "urgent" | "expired";
}

export const TRIAL_MILESTONES: MilestoneDefinition[] = [
  {
    key: "trial_expired",
    triggerAtDaysOrLess: 0,
    title: "انتهت الفترة التجريبية المجانية",
    buildMessage: (_d, isVerified) =>
      isVerified
        ? "انتهت مدتك التجريبية المجانية (شهران). بياناتك وحساباتك محفوظة بالكامل ولن يُحذف أي شيء. انتقل إلى الاشتراك المدفوع لاستعادة الوصول فوراً."
        : "انتهت مدتك التجريبية المجانية (شهران). بياناتك وحساباتك محفوظة بالكامل. يرجى توثيق رقم هاتفك والانتقال إلى الاشتراك المدفوع لاستعادة الوصول فوراً.",
    severity: "expired",
  },
  {
    key: "trial_1d",
    triggerAtDaysOrLess: 1,
    title: "بقي يوم واحد على انتهاء الفترة التجريبية المجانية",
    buildMessage: (_d, isVerified) =>
      isVerified
        ? "تنتهي فترتك التجريبية المجانية خلال 24 ساعة. اطلب الانتقال إلى الاشتراك المدفوع الآن لضمان استمرار عمل مكتبك دون انقطاع."
        : "تنتهي فترتك التجريبية المجانية خلال 24 ساعة. وثّق رقم هاتفك واطلب الانتقال إلى الاشتراك المدفوع لضمان عدم توقف حسابك.",
    severity: "urgent",
  },
  {
    key: "trial_3d",
    triggerAtDaysOrLess: 3,
    title: "بقيت 3 أيام على انتهاء الفترة التجريبية المجانية",
    buildMessage: (d, isVerified) =>
      isVerified
        ? `بقي ${d} أيام على تاريخ انتهاء التجربة. رقم هاتفك موثّق وجاهز — يمكنك الآن طلب الانتقال إلى الاشتراك المدفوع.`
        : `بقي ${d} أيام على تاريخ انتهاء التجربة. يرجى توثيق رقم هاتفك والانتقال إلى الاشتراك المدفوع لتفادي إيقاف الوصول مؤقتاً.`,
    severity: "urgent",
  },
  {
    key: "trial_7d",
    triggerAtDaysOrLess: 7,
    title: "بقي أسبوع واحد على انتهاء الفترة التجريبية المجانية",
    buildMessage: (d, isVerified) =>
      isVerified
        ? `بقي ${d} أيام على تاريخ انتهاء التجربة. يمكنك التواصل مع إدارة المنصة للانتقال إلى الاشتراك المدفوع متى رغبت.`
        : `بقي ${d} أيام على تاريخ انتهاء التجربة. نذكّرك بتوثيق رقم هاتفك الآن لأن التوثيق شرط للانتقال إلى الاشتراك المدفوع.`,
    severity: "warning",
  },
  {
    key: "trial_14d",
    triggerAtDaysOrLess: 14,
    title: "بقي 14 يوماً على انتهاء الفترة التجريبية المجانية",
    buildMessage: (d, isVerified) =>
      isVerified
        ? `بقي ${d} يوماً على انتهاء الفترة التجريبية المجانية. رقم هاتفك موثّق بنجاح، ويمكنك ترتيب الانتقال إلى الاشتراك المدفوع في أي وقت.`
        : `بقي ${d} يوماً على انتهاء الفترة التجريبية المجانية. يرجى توثيق رقم هاتفك خلال التجربة استعداداً للانتقال إلى الاشتراك المدفوع.`,
    severity: "info",
  },
];

const readLocalNotifications = (
  userId: string,
): SubscriptionNotificationRecord[] => {
  if (typeof localStorage === "undefined" || !userId) return [];
  try {
    const raw = localStorage.getItem(`${LOCAL_NOTIFS_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeLocalNotifications = (
  userId: string,
  records: SubscriptionNotificationRecord[],
): void => {
  if (typeof localStorage === "undefined" || !userId) return;
  try {
    localStorage.setItem(
      `${LOCAL_NOTIFS_PREFIX}${userId}`,
      JSON.stringify(records.slice(0, 50)),
    );
  } catch {
    // ignore storage quota errors
  }
};

/**
 * Resolves the highest-urgency milestone currently reached for a trial lawyer.
 * Returns null if more than 14 days remain or account is not on trial.
 */
export const getActiveTrialMilestone = (
  profile?: Partial<Profile> | null,
  nowMs: number = Date.now(),
): { milestone: MilestoneDefinition; daysRemaining: number } | null => {
  if (!profile || profile.role === "admin" || profile.lawyer_id) return null;
  const countdown = getTrialCountdownInfo(profile, nowMs);
  if (!countdown.isTrial || countdown.daysRemaining === null) return null;

  if (countdown.isExpired || countdown.daysRemaining <= 0) {
    return { milestone: TRIAL_MILESTONES[0], daysRemaining: 0 };
  }
  if (countdown.daysRemaining <= 1) {
    return { milestone: TRIAL_MILESTONES[1], daysRemaining: countdown.daysRemaining };
  }
  if (countdown.daysRemaining <= 3) {
    return { milestone: TRIAL_MILESTONES[2], daysRemaining: countdown.daysRemaining };
  }
  if (countdown.daysRemaining <= 7) {
    return { milestone: TRIAL_MILESTONES[3], daysRemaining: countdown.daysRemaining };
  }
  if (countdown.daysRemaining <= 14) {
    return { milestone: TRIAL_MILESTONES[4], daysRemaining: countdown.daysRemaining };
  }

  return null;
};

/**
 * Loads notification history for a user from Supabase (with seamless localStorage fallback).
 */
export const fetchTrialNotificationLog = async (
  supabase: SupabaseClient | null,
  userId: string,
): Promise<SubscriptionNotificationRecord[]> => {
  const localList = readLocalNotifications(userId);
  if (!supabase || !userId) return localList;

  try {
    const { data, error } = await supabase
      .from("subscription_notifications")
      .select("id, user_id, milestone_key, title, message, channel, status, sent_at, read_at")
      .eq("user_id", userId)
      .order("sent_at", { ascending: false })
      .limit(30);

    if (error || !Array.isArray(data)) {
      return localList;
    }

    const mergedByKey = new Map<string, SubscriptionNotificationRecord>();
    for (const item of localList) {
      mergedByKey.set(item.milestone_key, item);
    }
    for (const row of data as SubscriptionNotificationRecord[]) {
      mergedByKey.set(row.milestone_key, row);
    }

    const merged = Array.from(mergedByKey.values()).sort((a, b) =>
      String(b.sent_at || "").localeCompare(String(a.sent_at || "")),
    );
    writeLocalNotifications(userId, merged);
    return merged;
  } catch {
    return localList;
  }
};

/**
 * Evaluates current trial countdown and records the milestone alert ONCE if it hasn't been sent yet.
 * Never repeats on subsequent logins for the same `(user_id, milestone_key)`.
 */
export const ensureTrialMilestoneLogged = async (
  supabase: SupabaseClient | null,
  profile: Partial<Profile> | null | undefined,
  options?: { isOffline?: boolean },
): Promise<{
  activeMilestone: { milestone: MilestoneDefinition; daysRemaining: number } | null;
  activeRecord: SubscriptionNotificationRecord | null;
  history: SubscriptionNotificationRecord[];
  isNewlyCreated: boolean;
}> => {
  if (!profile?.id || profile.role === "admin" || profile.lawyer_id) {
    return { activeMilestone: null, activeRecord: null, history: [], isNewlyCreated: false };
  }

  const activeMilestone = getActiveTrialMilestone(profile);
  const existingHistory = await fetchTrialNotificationLog(
    options?.isOffline ? null : supabase,
    profile.id,
  );

  if (!activeMilestone) {
    return {
      activeMilestone: null,
      activeRecord: null,
      history: existingHistory,
      isNewlyCreated: false,
    };
  }

  const alreadySent = existingHistory.find(
    (n) => n.milestone_key === activeMilestone.milestone.key,
  );

  if (alreadySent) {
    return {
      activeMilestone,
      activeRecord: alreadySent,
      history: existingHistory,
      isNewlyCreated: false,
    };
  }

  const nowIso = new Date().toISOString();
  const newRecord: SubscriptionNotificationRecord = {
    id: `local-${profile.id}-${activeMilestone.milestone.key}`,
    user_id: profile.id,
    milestone_key: activeMilestone.milestone.key,
    title: activeMilestone.milestone.title,
    message: activeMilestone.milestone.buildMessage(
      activeMilestone.daysRemaining,
      Boolean(profile.mobile_verified),
    ),
    channel: "in_app",
    status: "sent",
    sent_at: nowIso,
    read_at: null,
  };

  let persistedRecord = newRecord;

  if (supabase && !options?.isOffline) {
    try {
      const { data, error } = await supabase
        .from("subscription_notifications")
        .upsert(
          {
            user_id: profile.id,
            milestone_key: newRecord.milestone_key,
            title: newRecord.title,
            message: newRecord.message,
            channel: "in_app",
            status: "sent",
            sent_at: nowIso,
          },
          { onConflict: "user_id,milestone_key", ignoreDuplicates: true },
        )
        .select("id, user_id, milestone_key, title, message, channel, status, sent_at, read_at")
        .maybeSingle();

      if (!error && data) {
        persistedRecord = data as SubscriptionNotificationRecord;
      }
    } catch {
      // Fall back silently to localStorage log if migration hasn't run yet
    }
  }

  const updatedHistory = [persistedRecord, ...existingHistory].sort((a, b) =>
    String(b.sent_at || "").localeCompare(String(a.sent_at || "")),
  );
  writeLocalNotifications(profile.id, updatedHistory);

  return {
    activeMilestone,
    activeRecord: persistedRecord,
    history: updatedHistory,
    isNewlyCreated: true,
  };
};

/**
 * Marks a milestone notification as read/acknowledged so the banner does not repeatedly pop up on every login.
 */
export const acknowledgeTrialNotification = async (
  supabase: SupabaseClient | null,
  userId: string,
  milestoneKey: TrialMilestoneKey,
  options?: { isOffline?: boolean },
): Promise<SubscriptionNotificationRecord[]> => {
  const nowIso = new Date().toISOString();
  const list = readLocalNotifications(userId).map((item) =>
    item.milestone_key === milestoneKey
      ? { ...item, status: "read" as const, read_at: nowIso }
      : item,
  );
  writeLocalNotifications(userId, list);

  if (supabase && !options?.isOffline) {
    try {
      await supabase
        .from("subscription_notifications")
        .update({ status: "read", read_at: nowIso })
        .eq("user_id", userId)
        .eq("milestone_key", milestoneKey);
    } catch {
      // ignore if table not deployed yet
    }
  }

  return list;
};

/**
 * Records a user request to move from Free Trial -> Paid Subscription or to Renew an existing subscription.
 */
export const submitPaidSubscriptionRequest = async (
  supabase: SupabaseClient,
  kind: "upgrade" | "renewal" = "upgrade",
): Promise<{ ok: boolean; message: string }> => {
  try {
    const { data, error } = await supabase.rpc("request_paid_subscription", {
      p_kind: kind,
    });
    if (!error && data?.success) {
      return {
        ok: true,
        message:
          data.message ||
          "تم تسجيل طلبك بنجاح. يمكنك متابعة التفعيل مع إدارة المنصة عبر واتساب.",
      };
    }
    if (error && !String(error.message || "").toLowerCase().includes("does not exist")) {
      return {
        ok: false,
        message: error.message || "تعذر تسجيل الطلب حالياً.",
      };
    }
  } catch {
    // Fallback below if migration RPC is not yet deployed
  }

  return {
    ok: true,
    message:
      "يمكنك إتمام الطلب مباشرة عبر مراسلة إدارة المنصة على واتساب لتفعيل الاشتراك المدفوع.",
  };
};
