import type { User } from "@supabase/supabase-js";
import type {
  PaidRequestStatus,
  SubscriptionPackageId,
  SubscriptionPhase,
  SubscriptionStatus,
} from "../types";
import { normalize_mobile_for_db } from "./mobileUtils";
import { DATA_STORE_NAME, get_db } from "./db";

/**
 * Secure offline authentication verifier store.
 * - NEVER stores plaintext passwords or Supabase secret keys.
 * - Uses PBKDF2 (SHA-256) with a unique per-user random 16-byte salt (100,000 iterations).
 * - Preserves exact user identity & permissions snapshot so offline mode never escalates privileges.
 * - Distinguishes offline work sessions explicitly from Supabase-authenticated sessions.
 */

const OFFLINE_CREDENTIALS_MAP_KEY = "lawyerAppOfflineAuthVerifiers_v2";
const ACTIVE_OFFLINE_SESSION_KEY = "lawyerAppActiveOfflineSession_v2";
const LOCAL_SNAPSHOT_META_PREFIX = "lawyerAppLocalSnapshotAt_";
const LEGACY_PLAINTEXT_KEY = "lawyerAppLastUserCredentials";
const LOCAL_APP_DATA_KEY_PREFIX = "lawyerBusinessManagementData";
const PBKDF2_ITERATIONS = 100000;

export interface OfflineUserProfileSnapshot {
  id: string;
  email: string;
  full_name: string;
  mobile_number: string;
  role: "admin" | "user";
  is_approved: boolean;
  is_active: boolean;
  mobile_verified: boolean;
  phone_verified_at?: string | null;
  trial_used?: boolean;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  lawyer_id: string | null;
  permissions: any;
  subscription_start_date?: string | null;
  subscription_end_date?: string | null;
  subscription_package_id?: SubscriptionPackageId | null;
  requested_subscription_package_id?: SubscriptionPackageId | null;
  subscription_phase?: SubscriptionPhase | null;
  subscription_status?: SubscriptionStatus | null;
  subscription_account_limit?: number | null;
  subscription_approved_at?: string | null;
  subscription_rejection_reason?: string | null;
  paid_subscription_requested_at?: string | null;
  paid_subscription_request_status?: PaidRequestStatus | null;
  renewal_requested_at?: string | null;
}

export interface OfflineCredentialRecord {
  userId: string;
  normalizedMobile: string;
  email: string;
  saltBase64: string;
  hashBase64: string;
  iterations: number;
  profile: OfflineUserProfileSnapshot;
  userMetadata: Record<string, any>;
  savedAt: string;
  lastVerifiedAt: string;
}

export interface ActiveOfflineSession {
  userId: string;
  normalizedMobile: string;
  startedAt: string;
  isOffline: true;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getMobileKey(mobile: string): string {
  const normalized = normalize_mobile_for_db(mobile);
  if (normalized) return normalized;
  return String(mobile || "").replace(/\D/g, "");
}

function readCredentialMap(): Record<string, OfflineCredentialRecord> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(OFFLINE_CREDENTIALS_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeCredentialMap(
  map: Record<string, OfflineCredentialRecord>,
): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(OFFLINE_CREDENTIALS_MAP_KEY, JSON.stringify(map));
  } catch (err) {
    console.warn("Could not save offline credential verifier:", err);
  }
}

/**
 * Removes any legacy plaintext password cache created by older app versions.
 */
export function migrateAndPurgeLegacyPlaintextCredentials(): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (localStorage.getItem(LEGACY_PLAINTEXT_KEY) !== null) {
      localStorage.removeItem(LEGACY_PLAINTEXT_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function derivePasswordHashBase64(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<string> {
  if (
    typeof crypto === "undefined" ||
    !crypto.subtle ||
    typeof TextEncoder === "undefined"
  ) {
    throw new Error("المتصفح الحالي لا يدعم التشفير المحلي الآمن (Web Crypto API).");
  }

  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltCopy,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );

  return bytesToBase64(new Uint8Array(derivedBits));
}

/**
 * Stores a salted PBKDF2-SHA256 verifier (never the plaintext password) after a verified online login.
 */
export async function saveOfflineCredential(input: {
  user: User;
  profile: any | null;
  mobile: string;
  password: string;
}): Promise<void> {
  migrateAndPurgeLegacyPlaintextCredentials();
  if (!input.user?.id || !input.mobile || !input.password) return;

  try {
    const mobileKey = getMobileKey(input.mobile);
    if (!mobileKey) return;

    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);

    const hashBase64 = await derivePasswordHashBase64(
      input.password,
      salt,
      PBKDF2_ITERATIONS,
    );

    const nowIso = new Date().toISOString();
    const p = input.profile || {};
    const snapshot: OfflineUserProfileSnapshot = {
      id: input.user.id,
      email: String(input.user.email || ""),
      full_name: String(
        p.full_name ||
          input.user.user_metadata?.full_name ||
          input.user.email ||
          "مستخدم",
      ),
      mobile_number: String(p.mobile_number || mobileKey),
      role: String(p.role || "user").toLowerCase() === "admin" ? "admin" : "user",
      is_approved: Boolean(p.is_approved ?? true),
      is_active: p.is_active !== false,
      mobile_verified: Boolean(p.mobile_verified ?? false),
      phone_verified_at: p.phone_verified_at || null,
      trial_used: Boolean(p.trial_used ?? false),
      trial_started_at: p.trial_started_at || null,
      trial_ends_at: p.trial_ends_at || null,
      lawyer_id: p.lawyer_id || input.user.user_metadata?.lawyer_id || null,
      permissions: p.permissions ?? null,
      subscription_start_date: p.subscription_start_date || null,
      subscription_end_date: p.subscription_end_date || null,
      subscription_package_id: p.subscription_package_id || null,
      requested_subscription_package_id: p.requested_subscription_package_id || null,
      subscription_phase: p.subscription_phase || null,
      subscription_status: p.subscription_status || null,
      subscription_account_limit:
        p.subscription_account_limit !== undefined && p.subscription_account_limit !== null
          ? Number(p.subscription_account_limit)
          : null,
      subscription_approved_at: p.subscription_approved_at || null,
      subscription_rejection_reason: p.subscription_rejection_reason || null,
      paid_subscription_requested_at: p.paid_subscription_requested_at || null,
      paid_subscription_request_status: p.paid_subscription_request_status || null,
      renewal_requested_at: p.renewal_requested_at || null,
    };

    const record: OfflineCredentialRecord = {
      userId: input.user.id,
      normalizedMobile: mobileKey,
      email: snapshot.email,
      saltBase64: bytesToBase64(salt),
      hashBase64,
      iterations: PBKDF2_ITERATIONS,
      profile: snapshot,
      userMetadata: {
        ...(input.user.user_metadata || {}),
        full_name: snapshot.full_name,
        mobile_number: snapshot.mobile_number,
        lawyer_id: snapshot.lawyer_id,
        role: snapshot.role,
      },
      savedAt: nowIso,
      lastVerifiedAt: nowIso,
    };

    const map = readCredentialMap();
    map[mobileKey] = record;
    writeCredentialMap(map);
  } catch (err) {
    console.warn("Could not store offline credential verifier:", err);
  }
}

/**
 * Updates cached profile/permissions snapshot for an existing offline user without altering their password verifier.
 */
export function updateOfflineProfileSnapshot(profile: any): void {
  if (!profile?.id) return;
  try {
    const map = readCredentialMap();
    let changed = false;
    for (const key of Object.keys(map)) {
      if (map[key].userId === profile.id) {
        map[key] = {
          ...map[key],
          profile: {
            ...map[key].profile,
            full_name: String(profile.full_name || map[key].profile.full_name),
            mobile_number: String(
              profile.mobile_number || map[key].profile.mobile_number,
            ),
            role:
              String(profile.role || map[key].profile.role).toLowerCase() ===
              "admin"
                ? "admin"
                : "user",
            is_approved: Boolean(
              profile.is_approved ?? map[key].profile.is_approved,
            ),
            is_active: profile.is_active !== false,
            mobile_verified: Boolean(
              profile.mobile_verified ?? map[key].profile.mobile_verified,
            ),
            phone_verified_at:
              profile.phone_verified_at !== undefined
                ? profile.phone_verified_at
                : map[key].profile.phone_verified_at,
            trial_used:
              profile.trial_used !== undefined
                ? Boolean(profile.trial_used)
                : map[key].profile.trial_used,
            trial_started_at:
              profile.trial_started_at !== undefined
                ? profile.trial_started_at
                : map[key].profile.trial_started_at,
            trial_ends_at:
              profile.trial_ends_at !== undefined
                ? profile.trial_ends_at
                : map[key].profile.trial_ends_at,
            lawyer_id:
              profile.lawyer_id !== undefined
                ? profile.lawyer_id
                : map[key].profile.lawyer_id,
            permissions:
              profile.permissions !== undefined
                ? profile.permissions
                : map[key].profile.permissions,
            subscription_start_date:
              profile.subscription_start_date ??
              map[key].profile.subscription_start_date,
            subscription_end_date:
              profile.subscription_end_date ??
              map[key].profile.subscription_end_date,
            subscription_package_id:
              profile.subscription_package_id !== undefined
                ? profile.subscription_package_id
                : map[key].profile.subscription_package_id,
            requested_subscription_package_id:
              profile.requested_subscription_package_id !== undefined
                ? profile.requested_subscription_package_id
                : map[key].profile.requested_subscription_package_id,
            subscription_phase:
              profile.subscription_phase !== undefined
                ? profile.subscription_phase
                : map[key].profile.subscription_phase,
            subscription_status:
              profile.subscription_status !== undefined
                ? profile.subscription_status
                : map[key].profile.subscription_status,
            subscription_account_limit:
              profile.subscription_account_limit !== undefined
                ? profile.subscription_account_limit
                : map[key].profile.subscription_account_limit,
            subscription_approved_at:
              profile.subscription_approved_at !== undefined
                ? profile.subscription_approved_at
                : map[key].profile.subscription_approved_at,
            subscription_rejection_reason:
              profile.subscription_rejection_reason !== undefined
                ? profile.subscription_rejection_reason
                : map[key].profile.subscription_rejection_reason,
            paid_subscription_requested_at:
              profile.paid_subscription_requested_at !== undefined
                ? profile.paid_subscription_requested_at
                : map[key].profile.paid_subscription_requested_at,
            paid_subscription_request_status:
              profile.paid_subscription_request_status !== undefined
                ? profile.paid_subscription_request_status
                : map[key].profile.paid_subscription_request_status,
            renewal_requested_at:
              profile.renewal_requested_at !== undefined
                ? profile.renewal_requested_at
                : map[key].profile.renewal_requested_at,
          },
        };
        changed = true;
      }
    }
    if (changed) writeCredentialMap(map);
  } catch {
    // ignore
  }
}

export type OfflineVerifyResult =
  | { status: "ok"; record: OfflineCredentialRecord }
  | { status: "wrong_password" }
  | { status: "not_found" }
  | { status: "unsupported"; message: string };

/**
 * Verifies mobile + password against the locally stored salted PBKDF2-SHA256 verifier.
 */
export async function verifyOfflineCredential(input: {
  mobile: string;
  password: string;
}): Promise<OfflineVerifyResult> {
  migrateAndPurgeLegacyPlaintextCredentials();

  const mobileKey = getMobileKey(input.mobile);
  const map = readCredentialMap();
  const record = mobileKey ? map[mobileKey] : undefined;

  if (!record || !record.saltBase64 || !record.hashBase64) {
    return { status: "not_found" };
  }

  try {
    const salt = base64ToBytes(record.saltBase64);
    const derived = await derivePasswordHashBase64(
      input.password,
      salt,
      record.iterations || PBKDF2_ITERATIONS,
    );

    if (!constantTimeEqual(derived, record.hashBase64)) {
      return { status: "wrong_password" };
    }

    const updatedRecord: OfflineCredentialRecord = {
      ...record,
      lastVerifiedAt: new Date().toISOString(),
    };
    map[mobileKey] = updatedRecord;
    writeCredentialMap(map);

    return { status: "ok", record: updatedRecord };
  } catch (err: any) {
    return {
      status: "unsupported",
      message: err?.message || "تعذر التحقق المحلي من بيانات الدخول.",
    };
  }
}

export function getOfflineCredentialByUserId(
  userId: string,
): OfflineCredentialRecord | null {
  if (!userId) return null;
  const map = readCredentialMap();
  for (const key of Object.keys(map)) {
    if (map[key].userId === userId) return map[key];
  }
  return null;
}

export function setActiveOfflineSession(record: OfflineCredentialRecord): void {
  if (typeof localStorage === "undefined") return;
  try {
    const session: ActiveOfflineSession = {
      userId: record.userId,
      normalizedMobile: record.normalizedMobile,
      startedAt: new Date().toISOString(),
      isOffline: true,
    };
    localStorage.setItem(ACTIVE_OFFLINE_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function getActiveOfflineSession(): ActiveOfflineSession | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(ACTIVE_OFFLINE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.userId) return null;
    return parsed as ActiveOfflineSession;
  } catch {
    return null;
  }
}

export function clearActiveOfflineSession(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(ACTIVE_OFFLINE_SESSION_KEY);
  } catch {
    // ignore
  }
}

/**
 * Builds a minimal User object for local/offline mode without claiming a Supabase JWT.
 */
export function createOfflineAuthUser(record: OfflineCredentialRecord): User {
  return {
    id: record.userId,
    app_metadata: { provider: "offline_local", is_offline_session: true },
    user_metadata: {
      ...record.userMetadata,
      full_name: record.profile.full_name,
      mobile_number: record.profile.mobile_number,
      lawyer_id: record.profile.lawyer_id,
      role: record.profile.role,
    },
    aud: "offline-local",
    created_at: record.savedAt,
    email: record.email,
  } as User;
}

export function listOfflineCredentials(): OfflineCredentialRecord[] {
  const map = readCredentialMap();
  return Object.values(map)
    .filter((rec) => rec && rec.userId && rec.saltBase64 && rec.hashBase64)
    .sort((a, b) =>
      String(b.lastVerifiedAt || b.savedAt || "").localeCompare(
        String(a.lastVerifiedAt || a.savedAt || ""),
      ),
    );
}

export function saveLocalSnapshotTimestamp(
  userId: string | null | undefined,
  iso?: string,
): string {
  const ts = iso || new Date().toISOString();
  if (typeof localStorage === "undefined" || !userId) return ts;
  try {
    localStorage.setItem(`${LOCAL_SNAPSHOT_META_PREFIX}${userId}`, ts);
  } catch {
    // ignore storage errors
  }
  return ts;
}

export function getLocalSnapshotTimestamp(
  userId: string | null | undefined,
): string | null {
  if (typeof localStorage === "undefined" || !userId) return null;
  try {
    return localStorage.getItem(`${LOCAL_SNAPSHOT_META_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

export interface LocalDataSummary {
  userId: string;
  hasLocalCopy: boolean;
  clientsCount: number;
  casesCount: number;
  sessionsCount: number;
  adminTasksCount: number;
  appointmentsCount: number;
  accountingEntriesCount: number;
  documentsCount: number;
  lastSavedAt: string | null;
}

export async function getLocalDataSummaryForUser(
  userId: string | null | undefined,
): Promise<LocalDataSummary> {
  const empty: LocalDataSummary = {
    userId: userId || "",
    hasLocalCopy: false,
    clientsCount: 0,
    casesCount: 0,
    sessionsCount: 0,
    adminTasksCount: 0,
    appointmentsCount: 0,
    accountingEntriesCount: 0,
    documentsCount: 0,
    lastSavedAt: getLocalSnapshotTimestamp(userId),
  };
  if (!userId) return empty;

  try {
    const db = await get_db();
    const key = `${LOCAL_APP_DATA_KEY_PREFIX}_${userId}`;
    const raw: any = await db.get(DATA_STORE_NAME, key);
    if (!raw || typeof raw !== "object") return empty;

    const clients: any[] = Array.isArray(raw.clients) ? raw.clients : [];
    let casesCount = 0;
    let sessionsCount = 0;
    for (const c of clients) {
      const cases: any[] = Array.isArray(c?.cases) ? c.cases : [];
      casesCount += cases.length;
      for (const cs of cases) {
        const stages: any[] = Array.isArray(cs?.stages) ? cs.stages : [];
        for (const st of stages) {
          if (Array.isArray(st?.sessions)) {
            sessionsCount += st.sessions.length;
          }
        }
      }
    }
    if (Array.isArray(raw.standalone_sessions)) {
      sessionsCount += raw.standalone_sessions.length;
    }

    const adminTasksCount = Array.isArray(raw.admin_tasks)
      ? raw.admin_tasks.length
      : 0;
    const appointmentsCount = Array.isArray(raw.appointments)
      ? raw.appointments.length
      : 0;
    const accountingEntriesCount = Array.isArray(raw.accounting_entries)
      ? raw.accounting_entries.length
      : 0;
    const documentsCount = Array.isArray(raw.documents)
      ? raw.documents.length
      : 0;

    return {
      userId,
      hasLocalCopy:
        clients.length > 0 ||
        casesCount > 0 ||
        sessionsCount > 0 ||
        adminTasksCount > 0 ||
        appointmentsCount > 0 ||
        accountingEntriesCount > 0 ||
        documentsCount > 0 ||
        (Array.isArray(raw.profiles) && raw.profiles.length > 0),
      clientsCount: clients.length,
      casesCount,
      sessionsCount,
      adminTasksCount,
      appointmentsCount,
      accountingEntriesCount,
      documentsCount,
      lastSavedAt: getLocalSnapshotTimestamp(userId),
    };
  } catch {
    return empty;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (
    typeof navigator === "undefined" ||
    !navigator.storage ||
    typeof navigator.storage.persist !== "function"
  ) {
    return false;
  }
  try {
    if (typeof navigator.storage.persisted === "function") {
      const already = await navigator.storage.persisted();
      if (already) return true;
    }
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export interface OfflineStorageStatus {
  isPersisted: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  swReady: boolean;
  cacheReady: boolean;
  cacheName: string | null;
}

export async function getOfflineStorageStatus(): Promise<OfflineStorageStatus> {
  let isPersisted = false;
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  let swReady = false;
  let cacheReady = false;
  let cacheName: string | null = null;

  try {
    if (typeof navigator !== "undefined" && navigator.storage) {
      if (typeof navigator.storage.persisted === "function") {
        isPersisted = await navigator.storage.persisted();
      }
      if (typeof navigator.storage.estimate === "function") {
        const est = await navigator.storage.estimate();
        usageBytes = typeof est.usage === "number" ? est.usage : null;
        quotaBytes = typeof est.quota === "number" ? est.quota : null;
      }
    }
  } catch {
    // ignore
  }

  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      swReady = Boolean(reg && (reg.active || reg.waiting || reg.installing));
    }
  } catch {
    // ignore
  }

  try {
    if (typeof window !== "undefined" && "caches" in window) {
      const names = await caches.keys();
      const activeCache =
        names.find((n) => n.startsWith("lawyer-app-cache-")) || names[0] || null;
      if (activeCache) {
        const cache = await caches.open(activeCache);
        const indexMatch =
          (await cache.match("/index.html", { ignoreVary: true })) ||
          (await cache.match("/", { ignoreVary: true }));
        cacheName = activeCache;
        cacheReady = Boolean(indexMatch);
      }
    }
  } catch {
    // ignore
  }

  return {
    isPersisted,
    usageBytes,
    quotaBytes,
    swReady,
    cacheReady,
    cacheName,
  };
}

export async function warmAppShellCache(timeoutMs = 6000): Promise<{
  ok: boolean;
  cachedCount: number;
}> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return { ok: false, cachedCount: 0 };
  }

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const targetWorker =
      navigator.serviceWorker.controller || registration?.active || null;
    if (!targetWorker) {
      return { ok: false, cachedCount: 0 };
    }

    return await new Promise((resolve) => {
      let settled = false;
      const done = (res: { ok: boolean; cachedCount: number }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        navigator.serviceWorker.removeEventListener("message", handleMsg);
        resolve(res);
      };

      const handleMsg = (event: MessageEvent) => {
        if (event.data?.type === "APP_SHELL_CACHED") {
          done({
            ok: Boolean(event.data.ok),
            cachedCount: Number(event.data.cachedCount || 0),
          });
        }
      };

      const timer = setTimeout(() => done({ ok: false, cachedCount: 0 }), timeoutMs);
      navigator.serviceWorker.addEventListener("message", handleMsg);
      targetWorker.postMessage({ type: "CACHE_APP_SHELL_NOW" });
    });
  } catch {
    return { ok: false, cachedCount: 0 };
  }
}
