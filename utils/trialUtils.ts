import { Profile } from "../types";
import { safe_revive_date } from "./dateUtils";

export const TRIAL_MAX_DURATION_DAYS = 65; // Covers both 45-day automatic trials and 2-month (60-day) trials
const MS_PER_DAY = 1000 * 60 * 60 * 24;

export interface TrialExpiryStatus {
  isStandaloneUser: boolean;
  isTrialExpired: boolean;
  isSubscriptionExpired: boolean;
  daysRemaining: number | null;
  daysSinceExpiry: number;
  durationDays: number | null;
  badgeText: string;
}

function toLocalDayStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function formatDaysSinceExpiryArabic(days: number): string {
  const safeDays = Math.max(1, Math.floor(days));
  if (safeDays === 1) return "منذ يوم واحد";
  if (safeDays === 2) return "منذ يومين";
  if (safeDays <= 10) return `منذ ${safeDays} أيام`;
  return `منذ ${safeDays} يوماً`;
}

export function formatExpiredUsersCountArabic(count: number): string {
  if (count === 1) return "مستخدم واحد";
  if (count === 2) return "مستخدمين اثنين";
  if (count <= 10) return `${count} مستخدمين`;
  return `${count} مستخدماً`;
}

export function getTrialExpiryStatus(
  user: Partial<Profile> | null | undefined,
  now: Date = new Date(),
): TrialExpiryStatus {
  const isStandaloneUser = Boolean(user && user.role !== "admin" && !user.lawyer_id);

  if (!isStandaloneUser || !user?.subscription_end_date) {
    return {
      isStandaloneUser,
      isTrialExpired: false,
      isSubscriptionExpired: false,
      daysRemaining: null,
      daysSinceExpiry: 0,
      durationDays: null,
      badgeText: user?.trial_used ? "مستهلك للتجربة" : "فترة 45 يوم متاحة",
    };
  }

  const endDate = safe_revive_date(user.subscription_end_date);
  if (Number.isNaN(endDate.getTime())) {
    return {
      isStandaloneUser,
      isTrialExpired: false,
      isSubscriptionExpired: false,
      daysRemaining: null,
      daysSinceExpiry: 0,
      durationDays: null,
      badgeText: user.trial_used ? "مستهلك للتجربة" : "فترة 45 يوم متاحة",
    };
  }

  const todayStart = toLocalDayStart(now);
  const endStart = toLocalDayStart(endDate);
  const daysRemaining = Math.round(
    (endStart.getTime() - todayStart.getTime()) / MS_PER_DAY,
  );

  let durationDays: number | null = null;
  if (user.subscription_start_date) {
    const startDate = safe_revive_date(user.subscription_start_date);
    if (!Number.isNaN(startDate.getTime())) {
      const startStart = toLocalDayStart(startDate);
      durationDays = Math.round(
        (endStart.getTime() - startStart.getTime()) / MS_PER_DAY,
      );
    }
  }

  if (daysRemaining >= 0) {
    return {
      isStandaloneUser,
      isTrialExpired: false,
      isSubscriptionExpired: false,
      daysRemaining,
      daysSinceExpiry: 0,
      durationDays,
      badgeText: user.trial_used ? "مستهلك للتجربة" : "فترة 45 يوم متاحة",
    };
  }

  const daysSinceExpiry = Math.abs(daysRemaining);
  const isTrialDuration =
    durationDays !== null
      ? durationDays >= 1 && durationDays <= TRIAL_MAX_DURATION_DAYS
      : Boolean(user.trial_used);
  const isTrialExpired = isTrialDuration;

  return {
    isStandaloneUser,
    isTrialExpired,
    isSubscriptionExpired: true,
    daysRemaining,
    daysSinceExpiry,
    durationDays,
    badgeText: isTrialExpired
      ? "انتهت الفترة التجريبية"
      : "انتهى الاشتراك",
  };
}
