import {
  Profile,
  SubscriptionDisplayState,
  SubscriptionPackageId,
  SubscriptionPhase,
  SubscriptionStatus,
} from "../types";
import { is_before_today } from "./dateUtils";
import { isAssistantAcceptedByLawyer } from "./visibilityControl";

export const SOLO_PACKAGE_ID: SubscriptionPackageId = "solo-lawyer";
export const GROUP_PACKAGE_ID: SubscriptionPackageId = "law-office-team";
export const DEFAULT_GROUP_ACCOUNT_LIMIT = 5;
export const SOLO_ACCOUNT_LIMIT = 1;
export const TRIAL_DURATION_DAYS = 60;

export type EffectiveAccessState =
  | "active"
  | "pending"
  | "expired"
  | "suspended"
  | "rejected"
  | "office_plan_downgraded";

export interface SubscriptionStatusMeta {
  key: EffectiveAccessState | SubscriptionDisplayState;
  label: string;
  shortLabel: string;
  badgeClass: string;
}

export interface SubscriptionDisplayMeta {
  state: SubscriptionDisplayState;
  phase: SubscriptionPhase;
  packageId: SubscriptionPackageId;
  label: string;
  shortLabel: string;
  badgeClass: string;
  isTrial: boolean;
  isExpired: boolean;
  isSuspended: boolean;
}

export interface TrialCountdownInfo {
  isTrial: boolean;
  startedAt: string | null;
  endsAt: string | null;
  daysRemaining: number | null;
  hoursRemaining: number | null;
  elapsedDays: number;
  progressPercent: number;
  isExpired: boolean;
}

export interface OfficeAccountUsage {
  /** Total accounts currently occupying a seat (1 main lawyer + accepted & active assistants). */
  usedAccounts: number;
  /** Maximum total accounts allowed for this office (main lawyer + assistants). */
  accountLimit: number;
  /** Active, platform-approved, lawyer-accepted assistants. */
  activeAssistants: number;
  /** Assistants waiting for lawyer acceptance (already platform-approved). */
  awaitingLawyerAcceptance: number;
  /** Assistants waiting for platform activation. */
  awaitingPlatformApproval: number;
  /** Accepted assistants temporarily paused by the lawyer. */
  pausedAssistants: number;
  /** Total assistants linked via lawyer_id (preserved even after Group -> Solo downgrade). */
  totalLinkedAssistants: number;
  /** Remaining seats available for new/reactivated assistants. */
  remainingSeats: number;
  /** Whether a new/reactivated assistant can occupy a seat right now. */
  canAddSeat: boolean;
}

export const normalizePackageId = (
  rawId?: string | null,
): SubscriptionPackageId | null => {
  if (!rawId) return null;
  const val = String(rawId).trim().toLowerCase();
  if (val === GROUP_PACKAGE_ID || val === "team" || val === "group" || val === "office") {
    return GROUP_PACKAGE_ID;
  }
  if (val === SOLO_PACKAGE_ID || val === "solo" || val === "individual" || val === "trial") {
    return SOLO_PACKAGE_ID;
  }
  return null;
};

export const getPackageLabelArabic = (
  rawId?: string | null,
  fallback = "غير محددة",
): string => {
  const normalized = normalizePackageId(rawId);
  if (normalized === GROUP_PACKAGE_ID) return "اشتراك جماعي";
  if (normalized === SOLO_PACKAGE_ID) return "اشتراك فردي";
  return fallback;
};

export const getPackageFullLabelArabic = (
  rawId?: string | null,
  fallback = "غير محددة",
): string => {
  const normalized = normalizePackageId(rawId);
  if (normalized === GROUP_PACKAGE_ID) return "اشتراك المكتب الجماعي";
  if (normalized === SOLO_PACKAGE_ID) return "اشتراك المحامي الفردي";
  return fallback;
};

export const getPackageShortLabelArabic = (
  rawId?: string | null,
  fallback = "—",
): string => {
  const normalized = normalizePackageId(rawId);
  if (normalized === GROUP_PACKAGE_ID) return "مكتب جماعي";
  if (normalized === SOLO_PACKAGE_ID) return "محامي فردي";
  return fallback;
};

export const getSubscriptionStatusMeta = (
  status?: EffectiveAccessState | SubscriptionDisplayState | string | null,
): SubscriptionStatusMeta => {
  switch (status) {
    case "solo_trial":
      return {
        key: "solo_trial",
        label: "اشتراك فردي تجريبي",
        shortLabel: "فردي تجريبي",
        badgeClass: "bg-sky-100 text-sky-800 border-sky-200",
      };
    case "group_trial":
      return {
        key: "group_trial",
        label: "اشتراك جماعي تجريبي",
        shortLabel: "جماعي تجريبي",
        badgeClass: "bg-indigo-100 text-indigo-800 border-indigo-200",
      };
    case "solo_paid":
      return {
        key: "solo_paid",
        label: "اشتراك فردي مدفوع",
        shortLabel: "فردي مدفوع",
        badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
      };
    case "group_paid":
      return {
        key: "group_paid",
        label: "اشتراك جماعي مدفوع",
        shortLabel: "جماعي مدفوع",
        badgeClass: "bg-teal-100 text-teal-800 border-teal-200",
      };
    case "trial":
      return {
        key: "active",
        label: "فترة تجريبية مجانية",
        shortLabel: "تجريبي",
        badgeClass: "bg-sky-100 text-sky-800 border-sky-200",
      };
    case "paid":
    case "active":
      return {
        key: "active",
        label: "الاشتراك المدفوع",
        shortLabel: "مدفوع",
        badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
      };
    case "pending":
      return {
        key: "pending",
        label: "بانتظار مراجعة الإدارة",
        shortLabel: "قيد المراجعة",
        badgeClass: "bg-amber-100 text-amber-800 border-amber-200",
      };
    case "expired":
      return {
        key: "expired",
        label: "اشتراك منتهي",
        shortLabel: "منتهي",
        badgeClass: "bg-red-100 text-red-800 border-red-200",
      };
    case "suspended":
      return {
        key: "suspended",
        label: "اشتراك موقوف",
        shortLabel: "موقوف",
        badgeClass: "bg-orange-100 text-orange-800 border-orange-200",
      };
    case "rejected":
      return {
        key: "rejected",
        label: "طلب اشتراك مرفوض",
        shortLabel: "مرفوض",
        badgeClass: "bg-rose-100 text-rose-800 border-rose-200",
      };
    case "office_plan_downgraded":
      return {
        key: "office_plan_downgraded",
        label: "الوصول الجماعي متوقف (باقة المكتب فردية)",
        shortLabel: "موقوف - باقة فردية",
        badgeClass: "bg-slate-200 text-slate-800 border-slate-300",
      };
    default:
      return {
        key: "pending",
        label: "غير محدد",
        shortLabel: "غير محدد",
        badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
      };
  }
};

/**
 * Determines whether a lawyer account is currently in the free trial phase or paid phase.
 * Backward compatible: legacy approved accounts without `subscription_phase` stay `'paid'`
 * unless they explicitly have `subscription_status === 'trial'` or `trial_ends_at` set without approval timestamp as paid.
 */
export const resolveSubscriptionPhase = (
  lawyerProfile?: Partial<Profile> | null,
): SubscriptionPhase => {
  if (!lawyerProfile) return "trial";
  if (lawyerProfile.role === "admin") return "paid";

  if (lawyerProfile.subscription_phase === "paid") return "paid";
  if (lawyerProfile.subscription_phase === "trial") return "trial";

  if (lawyerProfile.subscription_status === "paid") return "paid";
  if (lawyerProfile.subscription_status === "trial") return "trial";

  // Explicit trial metadata without paid approval
  if (lawyerProfile.trial_ends_at && !lawyerProfile.subscription_approved_at) {
    return "trial";
  }

  // Backward compatibility: legacy accounts already approved/active without explicit trial markers stay 'paid'
  if (lawyerProfile.subscription_approved_at || lawyerProfile.is_approved) {
    if (
      lawyerProfile.mobile_verified === false &&
      lawyerProfile.trial_used &&
      lawyerProfile.trial_started_at
    ) {
      return "trial";
    }
    return "paid";
  }

  return "trial";
};

export const getEffectiveEndDateString = (
  lawyerProfile?: Partial<Profile> | null,
): string | null => {
  if (!lawyerProfile) return null;
  const phase = resolveSubscriptionPhase(lawyerProfile);
  if (phase === "trial" && lawyerProfile.trial_ends_at) {
    return lawyerProfile.trial_ends_at;
  }
  return lawyerProfile.subscription_end_date || lawyerProfile.trial_ends_at || null;
};

export const isEndDatePast = (dateValue?: string | null): boolean => {
  if (!dateValue) return false;
  return is_before_today(dateValue);
};

export const getTrialCountdownInfo = (
  lawyerProfile?: Partial<Profile> | null,
  nowMs: number = Date.now(),
): TrialCountdownInfo => {
  if (!lawyerProfile || lawyerProfile.role === "admin") {
    return {
      isTrial: false,
      startedAt: null,
      endsAt: null,
      daysRemaining: null,
      hoursRemaining: null,
      elapsedDays: 0,
      progressPercent: 0,
      isExpired: false,
    };
  }

  const phase = resolveSubscriptionPhase(lawyerProfile);
  if (phase !== "trial") {
    return {
      isTrial: false,
      startedAt: lawyerProfile.trial_started_at || null,
      endsAt: lawyerProfile.trial_ends_at || null,
      daysRemaining: null,
      hoursRemaining: null,
      elapsedDays: 0,
      progressPercent: 100,
      isExpired: false,
    };
  }

  const endsAt = lawyerProfile.trial_ends_at || lawyerProfile.subscription_end_date || null;
  const startedAt =
    lawyerProfile.trial_started_at ||
    lawyerProfile.subscription_start_date ||
    lawyerProfile.created_at ||
    null;

  if (!endsAt) {
    return {
      isTrial: true,
      startedAt,
      endsAt: null,
      daysRemaining: null,
      hoursRemaining: null,
      elapsedDays: 0,
      progressPercent: 0,
      isExpired: false,
    };
  }

  // Interpret date-only values as end of that local day
  let endMs: number;
  if (/^\d{4}-\d{2}-\d{2}$/.test(endsAt.trim())) {
    const [y, m, d] = endsAt.trim().split("-").map(Number);
    endMs = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
  } else {
    endMs = new Date(endsAt).getTime();
  }

  const startMs = startedAt
    ? /^\d{4}-\d{2}-\d{2}$/.test(startedAt.trim())
      ? new Date(
          Number(startedAt.slice(0, 4)),
          Number(startedAt.slice(5, 7)) - 1,
          Number(startedAt.slice(8, 10)),
          0,
          0,
          0,
        ).getTime()
      : new Date(startedAt).getTime()
    : endMs - TRIAL_DURATION_DAYS * 86400000;

  if (!Number.isFinite(endMs)) {
    return {
      isTrial: true,
      startedAt,
      endsAt,
      daysRemaining: null,
      hoursRemaining: null,
      elapsedDays: 0,
      progressPercent: 0,
      isExpired: false,
    };
  }

  const diffMs = endMs - nowMs;
  const expiredByDate = is_before_today(endsAt) || diffMs <= 0;
  const daysRemaining = expiredByDate ? 0 : Math.ceil(diffMs / 86400000);
  const hoursRemaining = expiredByDate ? 0 : Math.ceil(diffMs / 3600000);
  const totalSpanMs = Math.max(86400000, endMs - (Number.isFinite(startMs) ? startMs : endMs - TRIAL_DURATION_DAYS * 86400000));
  const elapsedMs = Math.min(totalSpanMs, Math.max(0, nowMs - (endMs - totalSpanMs)));
  const elapsedDays = Math.min(
    TRIAL_DURATION_DAYS,
    Math.max(0, Math.floor(elapsedMs / 86400000)),
  );
  const progressPercent = Math.min(100, Math.max(0, Math.round((elapsedMs / totalSpanMs) * 100)));

  return {
    isTrial: true,
    startedAt,
    endsAt,
    daysRemaining,
    hoursRemaining,
    elapsedDays,
    progressPercent,
    isExpired: expiredByDate,
  };
};

export const isTrialActive = (
  lawyerProfile?: Partial<Profile> | null,
): boolean => {
  if (!lawyerProfile || lawyerProfile.role === "admin" || lawyerProfile.lawyer_id) {
    return false;
  }
  const phase = resolveSubscriptionPhase(lawyerProfile);
  if (phase !== "trial") return false;
  return getLawyerSubscriptionState(lawyerProfile) === "active";
};

/**
 * Paid subscription activation strictly requires owner's phone number to be verified (`mobile_verified === true`).
 */
export const canActivatePaidSubscription = (
  lawyerProfile?: Partial<Profile> | null,
): { allowed: boolean; reason?: string } => {
  if (!lawyerProfile) {
    return { allowed: false, reason: "لم يتم العثور على بيانات المستخدم." };
  }
  if (lawyerProfile.role === "admin" || lawyerProfile.lawyer_id) {
    return { allowed: true };
  }
  if (!lawyerProfile.mobile_verified) {
    return {
      allowed: false,
      reason:
        "لا يمكن تفعيل الاشتراك المدفوع قبل توثيق رقم هاتف المحامي صاحب الاشتراك. يجب على المستخدم توثيق رقمه أولاً.",
    };
  }
  return { allowed: true };
};

export const getPhoneVerificationMeta = (
  profile?: Partial<Profile> | null,
): { verified: boolean; label: string; shortLabel: string; badgeClass: string } => {
  const verified = Boolean(profile?.mobile_verified);
  if (verified) {
    return {
      verified: true,
      label: "رقم هاتف موثّق",
      shortLabel: "موثّق",
      badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
    };
  }
  return {
    verified: false,
    label: "رقم هاتف غير موثّق",
    shortLabel: "غير موثّق",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-200",
  };
};

/**
 * Counts assistants linked to a given lawyer_id in the profiles array.
 */
export const getLinkedAssistants = (
  lawyerId: string | null | undefined,
  allProfiles: Partial<Profile>[] = [],
): Partial<Profile>[] => {
  if (!lawyerId || !Array.isArray(allProfiles)) return [];
  return allProfiles.filter(
    (p) => p && p.lawyer_id === lawyerId && p.role !== "admin",
  );
};

/**
 * Resolves the authoritative effective subscription package for a lawyer/office owner.
 * - Uses approved `subscription_package_id` first (NEVER `requested_subscription_package_id` for granting access).
 * - Preserves backward compatibility for legacy accounts without `subscription_package_id`:
 *   - If the lawyer already has linked assistants, treats them as a legacy group office so nothing breaks.
 *   - Otherwise treats them as solo-lawyer.
 */
export const resolveEffectivePackageId = (
  lawyerProfile?: Partial<Profile> | null,
  allProfiles: Partial<Profile>[] = [],
): SubscriptionPackageId => {
  if (!lawyerProfile) return SOLO_PACKAGE_ID;
  if (lawyerProfile.role === "admin") return GROUP_PACKAGE_ID;

  const approvedPkg = normalizePackageId(lawyerProfile.subscription_package_id);
  if (approvedPkg) return approvedPkg;

  // Legacy compatibility: if no explicit approved package exists yet,
  // check if this office already has linked assistants.
  if (lawyerProfile.id && getLinkedAssistants(lawyerProfile.id, allProfiles).length > 0) {
    return GROUP_PACKAGE_ID;
  }

  return SOLO_PACKAGE_ID;
};

/**
 * Resolves the displayed package requested by the user during signup (for admin review).
 */
export const getRequestedPackageId = (
  profile?: Partial<Profile> | null,
): SubscriptionPackageId | null => {
  if (!profile) return null;
  return normalizePackageId(profile.requested_subscription_package_id);
};

/**
 * Whether this lawyer profile has NOT been assigned an explicit subscription_package_id yet (legacy record).
 */
export const isLegacyProfileWithoutPackage = (
  profile?: Partial<Profile> | null,
): boolean => {
  if (!profile || profile.role === "admin" || profile.lawyer_id) return false;
  return !normalizePackageId(profile.subscription_package_id);
};

/**
 * Resolves the effective maximum total accounts (main lawyer + assistants) for an office.
 */
export const getEffectiveAccountLimit = (
  lawyerProfile?: Partial<Profile> | null,
  allProfiles: Partial<Profile>[] = [],
  defaultGroupLimit = DEFAULT_GROUP_ACCOUNT_LIMIT,
): number => {
  if (!lawyerProfile) return SOLO_ACCOUNT_LIMIT;
  if (lawyerProfile.role === "admin") return 999;

  const effectivePkg = resolveEffectivePackageId(lawyerProfile, allProfiles);
  if (effectivePkg !== GROUP_PACKAGE_ID) {
    return SOLO_ACCOUNT_LIMIT;
  }

  const rawLimit = Number(lawyerProfile.subscription_account_limit);
  if (Number.isFinite(rawLimit) && rawLimit >= 2) {
    return Math.floor(rawLimit);
  }

  // Legacy shared office fallback: never shrink below existing linked assistants + main lawyer
  const linkedCount = lawyerProfile.id
    ? getLinkedAssistants(lawyerProfile.id, allProfiles).length
    : 0;
  return Math.max(defaultGroupLimit, linkedCount + 1);
};

/**
 * Computes live office account usage for a main lawyer account.
 * Convention: `accountLimit` includes the main lawyer (e.g., 5 = 1 main lawyer + 4 assistants).
 */
export const getOfficeAccountUsage = (
  lawyerProfile?: Partial<Profile> | null,
  allProfiles: Partial<Profile>[] = [],
  defaultGroupLimit = DEFAULT_GROUP_ACCOUNT_LIMIT,
): OfficeAccountUsage => {
  const limit = getEffectiveAccountLimit(lawyerProfile, allProfiles, defaultGroupLimit);
  const linked = lawyerProfile?.id
    ? getLinkedAssistants(lawyerProfile.id, allProfiles)
    : [];

  let activeAssistants = 0;
  let awaitingLawyerAcceptance = 0;
  let awaitingPlatformApproval = 0;
  let pausedAssistants = 0;

  for (const ast of linked) {
    const isPlatformApproved = Boolean(ast.is_approved);
    const isAccepted = isAssistantAcceptedByLawyer(ast, ast.permissions);
    const isActive = ast.is_active !== false;

    if (!isPlatformApproved) {
      awaitingPlatformApproval += 1;
    } else if (!isAccepted) {
      awaitingLawyerAcceptance += 1;
    } else if (!isActive) {
      pausedAssistants += 1;
    } else {
      activeAssistants += 1;
    }
  }

  const usedAccounts = 1 + activeAssistants;
  const remainingSeats = Math.max(0, limit - usedAccounts);
  const effectivePkg = resolveEffectivePackageId(lawyerProfile, allProfiles);

  return {
    usedAccounts,
    accountLimit: limit,
    activeAssistants,
    awaitingLawyerAcceptance,
    awaitingPlatformApproval,
    pausedAssistants,
    totalLinkedAssistants: linked.length,
    remainingSeats,
    canAddSeat: effectivePkg === GROUP_PACKAGE_ID && usedAccounts < limit,
  };
};

/**
 * Evaluates the effective subscription state of a main lawyer account.
 * Combines explicit `subscription_status` (`trial`, `paid`, `active`, etc.)
 * with legacy flags (`is_approved`, `is_active`, `trial_ends_at`, `subscription_end_date`).
 * Unverified phone during an active trial NEVER blocks access.
 */
export const getLawyerSubscriptionState = (
  lawyerProfile?: Partial<Profile> | null,
): EffectiveAccessState => {
  if (!lawyerProfile) return "pending";
  if (lawyerProfile.role === "admin") return "active";

  const explicitStatus = lawyerProfile.subscription_status as
    | SubscriptionStatus
    | null
    | undefined;

  if (explicitStatus === "rejected") return "rejected";
  if (explicitStatus === "suspended") return "suspended";
  if (explicitStatus === "pending") return "pending";
  if (!lawyerProfile.is_approved) return "pending";
  if (lawyerProfile.is_active === false) return "suspended";
  if (explicitStatus === "expired") return "expired";

  const effectiveEndDate = getEffectiveEndDateString(lawyerProfile);
  if (effectiveEndDate && is_before_today(effectiveEndDate)) {
    return "expired";
  }

  return "active";
};

/**
 * Returns the exact unified Arabic display state for UI, admin tables, and reports:
 * - اشتراك فردي تجريبي (solo_trial)
 * - اشتراك جماعي تجريبي (group_trial)
 * - اشتراك فردي مدفوع (solo_paid)
 * - اشتراك جماعي مدفوع (group_paid)
 * - اشتراك منتهي (expired)
 * - اشتراك موقوف (suspended)
 * - بانتظار المراجعة / مرفوض (pending / rejected)
 */
export const getSubscriptionDisplayState = (
  profile?: Partial<Profile> | null,
  parentLawyer?: Partial<Profile> | null,
  allProfiles: Partial<Profile>[] = [],
): SubscriptionDisplayMeta => {
  const owner =
    profile?.lawyer_id
      ? parentLawyer || allProfiles.find((p) => p && p.id === profile.lawyer_id) || profile
      : profile;

  const packageId = resolveEffectivePackageId(owner, allProfiles);
  const phase = resolveSubscriptionPhase(owner);
  const accessState = owner?.lawyer_id
    ? getEffectiveSubscriptionStatus(owner, parentLawyer, allProfiles).state
    : getLawyerSubscriptionState(owner);

  let state: SubscriptionDisplayState;
  if (accessState === "expired") {
    state = "expired";
  } else if (accessState === "suspended" || accessState === "office_plan_downgraded") {
    state = "suspended";
  } else if (accessState === "rejected") {
    state = "rejected";
  } else if (accessState === "pending") {
    state = "pending";
  } else if (packageId === GROUP_PACKAGE_ID) {
    state = phase === "trial" ? "group_trial" : "group_paid";
  } else {
    state = phase === "trial" ? "solo_trial" : "solo_paid";
  }

  const meta = getSubscriptionStatusMeta(state);
  return {
    state,
    phase,
    packageId,
    label: meta.label,
    shortLabel: meta.shortLabel,
    badgeClass: meta.badgeClass,
    isTrial: phase === "trial",
    isExpired: state === "expired",
    isSuspended: state === "suspended",
  };
};

/**
 * Evaluates the effective access state of any profile (lawyer OR assistant).
 * Assistants ALWAYS inherit their parent office's subscription status & plan type.
 */
export const getEffectiveSubscriptionStatus = (
  profile?: Partial<Profile> | null,
  parentLawyer?: Partial<Profile> | null,
  allProfiles: Partial<Profile>[] = [],
): {
  state: EffectiveAccessState;
  packageId: SubscriptionPackageId;
  accountLimit: number;
  isInheritedFromOffice: boolean;
  reason?: string;
} => {
  if (!profile) {
    return {
      state: "pending",
      packageId: SOLO_PACKAGE_ID,
      accountLimit: SOLO_ACCOUNT_LIMIT,
      isInheritedFromOffice: false,
    };
  }

  if (profile.role === "admin") {
    return {
      state: "active",
      packageId: GROUP_PACKAGE_ID,
      accountLimit: 999,
      isInheritedFromOffice: false,
    };
  }

  // Main lawyer (office owner)
  if (!profile.lawyer_id) {
    const state = getLawyerSubscriptionState(profile);
    const packageId = resolveEffectivePackageId(profile, allProfiles);
    const accountLimit = getEffectiveAccountLimit(profile, allProfiles);
    return {
      state,
      packageId,
      accountLimit,
      isInheritedFromOffice: false,
    };
  }

  // Assistant account — inherits parent office's subscription state & package
  const resolvedParent =
    parentLawyer ||
    allProfiles.find((p) => p && p.id === profile.lawyer_id) ||
    null;

  if (!resolvedParent) {
    // If parent profile isn't loaded yet (e.g., offline before full sync),
    // fall back safely to assistant's own end date without granting extra privilege.
    if (
      profile.subscription_end_date &&
      is_before_today(profile.subscription_end_date)
    ) {
      return {
        state: "expired",
        packageId: SOLO_PACKAGE_ID,
        accountLimit: SOLO_ACCOUNT_LIMIT,
        isInheritedFromOffice: true,
        reason: "انتهت صلاحية اشتراك المكتب الرئيسي.",
      };
    }
    return {
      state: profile.is_active === false ? "suspended" : !profile.is_approved ? "pending" : "active",
      packageId: GROUP_PACKAGE_ID,
      accountLimit: DEFAULT_GROUP_ACCOUNT_LIMIT,
      isInheritedFromOffice: true,
    };
  }

  const parentState = getLawyerSubscriptionState(resolvedParent);
  const parentPkg = resolveEffectivePackageId(resolvedParent, allProfiles);
  const parentLimit = getEffectiveAccountLimit(resolvedParent, allProfiles);

  if (parentState === "expired") {
    return {
      state: "expired",
      packageId: parentPkg,
      accountLimit: parentLimit,
      isInheritedFromOffice: true,
      reason: "انتهت صلاحية اشتراك المكتب الرئيسي.",
    };
  }
  if (parentState === "suspended" || parentState === "rejected" || parentState === "pending") {
    return {
      state: parentState === "pending" ? "suspended" : parentState,
      packageId: parentPkg,
      accountLimit: parentLimit,
      isInheritedFromOffice: true,
      reason:
        parentState === "suspended"
          ? "تم إيقاف أو تعليق اشتراك المكتب الرئيسي مؤقتاً."
          : "حساب المكتب الرئيسي غير مفعّل حالياً.",
    };
  }

  // If the parent office was converted from Group -> Solo, block group access while keeping data intact!
  if (parentPkg !== GROUP_PACKAGE_ID) {
    return {
      state: "office_plan_downgraded",
      packageId: parentPkg,
      accountLimit: SOLO_ACCOUNT_LIMIT,
      isInheritedFromOffice: true,
      reason:
        "تم تحويل اشتراك المكتب الرئيسي إلى «اشتراك المحامي الفردي»، لذلك تم إيقاف الوصول الجماعي مؤقتاً مع الاحتفاظ بكافة البيانات والعلاقات لإمكانية استعادتها عند إعادة تفعيل الباقة الجماعية.",
    };
  }

  return {
    state: "active",
    packageId: parentPkg,
    accountLimit: parentLimit,
    isInheritedFromOffice: true,
  };
};

/**
 * Whether a main lawyer is allowed to manage/add/accept assistants right now.
 */
export const canLawyerManageAssistants = (
  lawyerProfile?: Partial<Profile> | null,
  allProfiles: Partial<Profile>[] = [],
): { allowed: boolean; reason?: string } => {
  if (!lawyerProfile) {
    return { allowed: false, reason: "لم يتم العثور على بيانات الحساب." };
  }
  if (lawyerProfile.role === "admin") {
    return { allowed: true };
  }
  if (lawyerProfile.lawyer_id) {
    return { allowed: false, reason: "إدارة المساعدين متاحة للمحامي المدير للمكتب فقط." };
  }

  const state = getLawyerSubscriptionState(lawyerProfile);
  if (state !== "active") {
    return {
      allowed: false,
      reason: "لا يمكن إدارة المساعدين لأن اشتراك المكتب غير نشط حالياً.",
    };
  }

  const effectivePkg = resolveEffectivePackageId(lawyerProfile, allProfiles);
  if (effectivePkg !== GROUP_PACKAGE_ID) {
    return {
      allowed: false,
      reason:
        "اشتراكك الحالي هو «اشتراك المحامي الفردي» ولا يتيح إضافة مساعدين. للترقية إلى «اشتراك المكتب الجماعي» يرجى التواصل مع إدارة المنصة.",
    };
  }

  return { allowed: true };
};

/**
 * Checks whether a lawyer can accept or reactivate a specific assistant without exceeding `subscription_account_limit`.
 */
export const canAcceptOrActivateAssistant = (
  lawyerProfile: Partial<Profile> | null | undefined,
  allProfiles: Partial<Profile>[] = [],
  targetAssistantId?: string | null,
): { allowed: boolean; reason?: string; usage: OfficeAccountUsage } => {
  const usage = getOfficeAccountUsage(lawyerProfile, allProfiles);
  const manageCheck = canLawyerManageAssistants(lawyerProfile, allProfiles);
  if (!manageCheck.allowed) {
    return { allowed: false, reason: manageCheck.reason, usage };
  }

  // If the assistant is already occupying an active accepted seat, updating their permissions is allowed
  if (targetAssistantId) {
    const existing = allProfiles.find((p) => p.id === targetAssistantId);
    if (
      existing &&
      existing.lawyer_id === lawyerProfile?.id &&
      existing.is_approved &&
      existing.is_active !== false &&
      isAssistantAcceptedByLawyer(existing, existing.permissions)
    ) {
      return { allowed: true, usage };
    }
  }

  if (usage.usedAccounts >= usage.accountLimit) {
    return {
      allowed: false,
      reason: `تم الوصول إلى الحد الأقصى للحسابات المسموح بها في باقة مكتبك (${usage.usedAccounts} من أصل ${usage.accountLimit} حساب، بما يشمل حساب المحامي الرئيسي). لإضافة مساعدين إضافيين يرجى التواصل مع إدارة المنصة لرفع الحد المسموح.`,
      usage,
    };
  }

  return { allowed: true, usage };
};

/**
 * Checks whether a new assistant signup request can join the target lawyer office.
 */
export const canJoinOfficeAsAssistant = (
  targetLawyer: Partial<Profile> | null | undefined,
  allProfiles: Partial<Profile>[] = [],
): { allowed: boolean; reason?: string } => {
  if (!targetLawyer?.id) {
    return {
      allowed: false,
      reason: "لم يتم العثور على مكتب محامٍ مسجل بهذا الرقم. يرجى التأكد من رقم جوال المحامي الرئيسي.",
    };
  }

  if (targetLawyer.lawyer_id) {
    return {
      allowed: false,
      reason: "لا يمكن الانضمام إلى حساب مساعد. يرجى إدخال رقم جوال المحامي الرئيسي للمكتب.",
    };
  }

  const state = getLawyerSubscriptionState(targetLawyer);
  if (state === "pending") {
    return {
      allowed: false,
      reason: "حساب هذا المكتب لا يزال بانتظار التفعيل من إدارة المنصة.",
    };
  }
  if (state === "expired") {
    return {
      allowed: false,
      reason: "انتهى اشتراك هذا المكتب ولا يمكن استقبال طلبات انضمام جديدة حالياً.",
    };
  }
  if (state === "suspended" || state === "rejected") {
    return {
      allowed: false,
      reason: "اشتراك هذا المكتب موقوف حالياً ولا يمكن الانضمام إليه.",
    };
  }

  const effectivePkg = resolveEffectivePackageId(targetLawyer, allProfiles);
  if (effectivePkg !== GROUP_PACKAGE_ID) {
    return {
      allowed: false,
      reason:
        "هذا المكتب مشترك في «اشتراك المحامي الفردي» ولا يتيح ربط حسابات مساعدين. يرجى من المحامي الرئيسي ترقية الاشتراك إلى «اشتراك المكتب الجماعي» عبر إدارة المنصة.",
    };
  }

  const usage = getOfficeAccountUsage(targetLawyer, allProfiles);
  if (usage.usedAccounts >= usage.accountLimit) {
    return {
      allowed: false,
      reason: `وصل هذا المكتب إلى الحد الأقصى للحسابات المسموح بها (${usage.accountLimit} حساب). يرجى من المحامي الرئيسي التواصل مع إدارة المنصة لزيادة عدد الحسابات.`,
    };
  }

  return { allowed: true };
};

/**
 * Full runtime guard for assistant access: combines existing assistant checks
 * (approved + active + accepted by lawyer + granted permission)
 * WITH parent office subscription status & group-plan check.
 */
export const canAssistantAccessOfficeWithSubscription = (
  profile?: Partial<Profile> | null,
  parentLawyer?: Partial<Profile> | null,
  allProfiles: Partial<Profile>[] = [],
): { allowed: boolean; reason?: EffectiveAccessState; message?: string } => {
  if (!profile) return { allowed: false };
  if (profile.role === "admin") return { allowed: true };
  if (!profile.lawyer_id) {
    const sub = getLawyerSubscriptionState(profile);
    return {
      allowed: sub === "active",
      reason: sub === "active" ? undefined : sub,
    };
  }

  const sub = getEffectiveSubscriptionStatus(profile, parentLawyer, allProfiles);
  if (sub.state !== "active") {
    return {
      allowed: false,
      reason: sub.state,
      message: sub.reason,
    };
  }

  return { allowed: true };
};
