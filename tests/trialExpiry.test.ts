import test from "node:test";
import assert from "node:assert/strict";
import {
  formatDaysSinceExpiryArabic,
  formatExpiredUsersCountArabic,
  getTrialExpiryStatus,
} from "../utils/trialUtils.ts";

const NOW = new Date(2026, 11, 22, 12, 0, 0); // 2026-12-22

test("detects expired 45-day automatic trial for new lawyer user", () => {
  const status = getTrialExpiryStatus(
    {
      role: "user",
      lawyer_id: null,
      trial_used: true,
      subscription_start_date: "2026-11-01",
      subscription_end_date: "2026-12-16",
    },
    NOW,
  );
  assert.equal(status.isTrialExpired, true);
  assert.equal(status.isSubscriptionExpired, true);
  assert.equal(status.daysSinceExpiry, 6);
  assert.equal(status.durationDays, 45);
  assert.equal(status.badgeText, "انتهت الفترة التجريبية");
});

test("detects expired 60-day (two-month) trial period", () => {
  const status = getTrialExpiryStatus(
    {
      role: "user",
      lawyer_id: null,
      trial_used: false,
      subscription_start_date: "2026-10-20",
      subscription_end_date: "2026-12-19",
    },
    NOW,
  );
  assert.equal(status.isTrialExpired, true);
  assert.equal(status.isSubscriptionExpired, true);
  assert.equal(status.daysSinceExpiry, 3);
  assert.equal(status.durationDays, 60);
});

test("distinguishes expired paid long-term subscription from trial expiry", () => {
  const status = getTrialExpiryStatus(
    {
      role: "user",
      lawyer_id: null,
      trial_used: true,
      subscription_start_date: "2025-12-01",
      subscription_end_date: "2026-12-01",
    },
    NOW,
  );
  assert.equal(status.isTrialExpired, false);
  assert.equal(status.isSubscriptionExpired, true);
  assert.equal(status.badgeText, "انتهى الاشتراك");
});

test("active trial (ending today or future) is not marked expired", () => {
  const endingToday = getTrialExpiryStatus(
    {
      role: "user",
      lawyer_id: null,
      trial_used: true,
      subscription_start_date: "2026-11-07",
      subscription_end_date: "2026-12-22",
    },
    NOW,
  );
  assert.equal(endingToday.isTrialExpired, false);
  assert.equal(endingToday.isSubscriptionExpired, false);
  assert.equal(endingToday.daysRemaining, 0);

  const endingLater = getTrialExpiryStatus(
    {
      role: "user",
      lawyer_id: null,
      trial_used: true,
      subscription_start_date: "2026-12-01",
      subscription_end_date: "2027-01-15",
    },
    NOW,
  );
  assert.equal(endingLater.isTrialExpired, false);
  assert.equal(endingLater.isSubscriptionExpired, false);
});

test("excludes admins and assistants from standalone trial expiry", () => {
  const admin = getTrialExpiryStatus(
    {
      role: "admin",
      subscription_start_date: "2026-10-01",
      subscription_end_date: "2026-11-15",
    },
    NOW,
  );
  assert.equal(admin.isTrialExpired, false);
  assert.equal(admin.isSubscriptionExpired, false);

  const assistant = getTrialExpiryStatus(
    {
      role: "user",
      lawyer_id: "lawyer-1",
      trial_used: true,
      subscription_start_date: "2026-10-01",
      subscription_end_date: "2026-11-15",
    },
    NOW,
  );
  assert.equal(assistant.isTrialExpired, false);
  assert.equal(assistant.isSubscriptionExpired, false);
});

test("detects expired legacy trial with trial_used=true and missing start date", () => {
  const status = getTrialExpiryStatus(
    {
      role: "user",
      lawyer_id: null,
      trial_used: true,
      subscription_start_date: null,
      subscription_end_date: "2026-12-20",
    },
    NOW,
  );
  assert.equal(status.isTrialExpired, true);
  assert.equal(status.daysSinceExpiry, 2);
});

test("Arabic pluralization helpers format elapsed days and user counts cleanly", () => {
  assert.equal(formatDaysSinceExpiryArabic(1), "منذ يوم واحد");
  assert.equal(formatDaysSinceExpiryArabic(2), "منذ يومين");
  assert.equal(formatDaysSinceExpiryArabic(5), "منذ 5 أيام");
  assert.equal(formatDaysSinceExpiryArabic(15), "منذ 15 يوماً");

  assert.equal(formatExpiredUsersCountArabic(1), "مستخدم واحد");
  assert.equal(formatExpiredUsersCountArabic(2), "مستخدمين اثنين");
  assert.equal(formatExpiredUsersCountArabic(4), "4 مستخدمين");
  assert.equal(formatExpiredUsersCountArabic(12), "12 مستخدماً");
});
