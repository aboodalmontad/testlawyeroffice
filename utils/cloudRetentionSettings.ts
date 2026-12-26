import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";
import { safe_revive_date } from "./dateUtils";

export const CLOUD_RETENTION_SETTING_KEY = "cloud_document_retention_settings";
export const CLOUD_RETENTION_CACHE_KEY = "cloud_document_retention_settings_cache";

export const DEFAULT_CLOUD_DOCUMENT_RETENTION_DAYS = 30;
export const MIN_CLOUD_DOCUMENT_RETENTION_DAYS = 1;
export const MAX_CLOUD_DOCUMENT_RETENTION_DAYS = 365;

export interface CloudDocumentRetentionSettings {
  retention_days: number;
  delete_after_all_delivered: boolean;
  updated_at: string | null;
  updated_by_id?: string | null;
  updated_by_name?: string | null;
  is_default?: boolean;
}

export interface CloudRetentionCleanupStats {
  activeCloudDocsCount: number;
  activeCloudBytes: number;
  expiredDocsCount: number;
  expiredBytes: number;
  sampleExpiredDocs: Array<{
    id: string;
    name: string;
    added_at: string;
    size: number;
    user_id: string;
  }>;
}

let inMemorySettings: CloudDocumentRetentionSettings | null = null;
let lastFetchTimestamp = 0;
const FETCH_CACHE_TTL_MS = 60 * 1000;

export function sanitizeRetentionDays(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_CLOUD_DOCUMENT_RETENTION_DAYS;
  const rounded = Math.round(num);
  if (rounded < MIN_CLOUD_DOCUMENT_RETENTION_DAYS) {
    return MIN_CLOUD_DOCUMENT_RETENTION_DAYS;
  }
  if (rounded > MAX_CLOUD_DOCUMENT_RETENTION_DAYS) {
    return MAX_CLOUD_DOCUMENT_RETENTION_DAYS;
  }
  return rounded;
}

export function formatRetentionDaysArabic(days: number): string {
  const n = sanitizeRetentionDays(days);
  if (n === 1) return "يوم واحد";
  if (n === 2) return "يومين";
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يوماً`;
}

function readSettingsFromStorage(): CloudDocumentRetentionSettings | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(CLOUD_RETENTION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      retention_days: sanitizeRetentionDays(parsed.retention_days),
      delete_after_all_delivered: Boolean(parsed.delete_after_all_delivered),
      updated_at: typeof parsed.updated_at === "string" ? parsed.updated_at : null,
      updated_by_id:
        typeof parsed.updated_by_id === "string" ? parsed.updated_by_id : null,
      updated_by_name:
        typeof parsed.updated_by_name === "string" ? parsed.updated_by_name : null,
      is_default: Boolean(parsed.is_default),
    };
  } catch {
    return null;
  }
}

export function cacheCloudDocumentRetentionSettings(
  settings: CloudDocumentRetentionSettings,
): CloudDocumentRetentionSettings {
  const normalized: CloudDocumentRetentionSettings = {
    retention_days: sanitizeRetentionDays(settings.retention_days),
    delete_after_all_delivered: Boolean(settings.delete_after_all_delivered),
    updated_at: settings.updated_at || null,
    updated_by_id: settings.updated_by_id || null,
    updated_by_name: settings.updated_by_name || null,
    is_default: Boolean(settings.is_default),
  };
  inMemorySettings = normalized;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(
        CLOUD_RETENTION_CACHE_KEY,
        JSON.stringify(normalized),
      );
    }
  } catch {
    // Ignore storage quota errors
  }
  return normalized;
}

export function getCachedCloudDocumentRetentionSettings(): CloudDocumentRetentionSettings {
  if (inMemorySettings) return inMemorySettings;
  const fromStorage = readSettingsFromStorage();
  if (fromStorage) {
    inMemorySettings = fromStorage;
    return fromStorage;
  }
  return {
    retention_days: DEFAULT_CLOUD_DOCUMENT_RETENTION_DAYS,
    delete_after_all_delivered: false,
    updated_at: null,
    updated_by_id: null,
    updated_by_name: null,
    is_default: true,
  };
}

export function getCachedCloudDocumentRetentionDays(): number {
  return getCachedCloudDocumentRetentionSettings().retention_days;
}

export function getCloudDocumentRetentionMs(days?: number): number {
  const resolvedDays =
    typeof days === "number" && Number.isFinite(days)
      ? sanitizeRetentionDays(days)
      : getCachedCloudDocumentRetentionDays();
  return resolvedDays * 24 * 60 * 60 * 1000;
}

export function parseCloudRetentionSettingValue(
  rawValue: unknown,
  rowUpdatedAt?: string | null,
): CloudDocumentRetentionSettings {
  if (!rawValue) {
    return {
      retention_days: DEFAULT_CLOUD_DOCUMENT_RETENTION_DAYS,
      delete_after_all_delivered: false,
      updated_at: rowUpdatedAt || null,
      is_default: true,
    };
  }
  try {
    const parsed =
      typeof rawValue === "string" ? JSON.parse(rawValue) : rawValue;
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, any>;
      return {
        retention_days: sanitizeRetentionDays(obj.retention_days),
        delete_after_all_delivered: Boolean(obj.delete_after_all_delivered),
        updated_at:
          typeof obj.updated_at === "string"
            ? obj.updated_at
            : rowUpdatedAt || null,
        updated_by_id:
          typeof obj.updated_by_id === "string" ? obj.updated_by_id : null,
        updated_by_name:
          typeof obj.updated_by_name === "string" ? obj.updated_by_name : null,
        is_default: false,
      };
    }
  } catch {
    // Fallback if stored as plain numeric string
    const numeric = Number(rawValue);
    if (Number.isFinite(numeric)) {
      return {
        retention_days: sanitizeRetentionDays(numeric),
        delete_after_all_delivered: false,
        updated_at: rowUpdatedAt || null,
        is_default: false,
      };
    }
  }
  return {
    retention_days: DEFAULT_CLOUD_DOCUMENT_RETENTION_DAYS,
    delete_after_all_delivered: false,
    updated_at: rowUpdatedAt || null,
    is_default: true,
  };
}

export async function fetchCloudDocumentRetentionSettings(
  supabaseClient?: any,
  options?: { force?: boolean },
): Promise<CloudDocumentRetentionSettings> {
  const force = Boolean(options?.force);
  if (
    !force &&
    inMemorySettings &&
    Date.now() - lastFetchTimestamp < FETCH_CACHE_TTL_MS
  ) {
    return inMemorySettings;
  }

  const supabase =
    supabaseClient || get_service_supabase_client() || get_supabase_client();
  if (!supabase) {
    return getCachedCloudDocumentRetentionSettings();
  }

  try {
    const { data, error } = await supabase
      .from("system_settings")
      .select("key, value, updated_at")
      .eq("key", CLOUD_RETENTION_SETTING_KEY)
      .maybeSingle();

    if (error || !data) {
      return getCachedCloudDocumentRetentionSettings();
    }

    const parsed = parseCloudRetentionSettingValue(data.value, data.updated_at);
    lastFetchTimestamp = Date.now();
    return cacheCloudDocumentRetentionSettings(parsed);
  } catch {
    return getCachedCloudDocumentRetentionSettings();
  }
}

export async function saveCloudDocumentRetentionSettings(params: {
  supabaseClient?: any;
  retentionDays: number;
  deleteAfterAllDelivered?: boolean;
  updatedById?: string | null;
  updatedByName?: string | null;
}): Promise<{
  success: boolean;
  settings?: CloudDocumentRetentionSettings;
  error?: string;
}> {
  const supabase =
    params.supabaseClient ||
    get_service_supabase_client() ||
    get_supabase_client();
  if (!supabase) {
    return {
      success: false,
      error: "تعذر الاتصال بقاعدة البيانات السحابية.",
    };
  }

  const rawDays = Number(params.retentionDays);
  if (
    !Number.isFinite(rawDays) ||
    !Number.isInteger(rawDays) ||
    rawDays < MIN_CLOUD_DOCUMENT_RETENTION_DAYS ||
    rawDays > MAX_CLOUD_DOCUMENT_RETENTION_DAYS
  ) {
    return {
      success: false,
      error: `يرجى إدخال عدد أيام صحيح بين ${MIN_CLOUD_DOCUMENT_RETENTION_DAYS} و ${MAX_CLOUD_DOCUMENT_RETENTION_DAYS}.`,
    };
  }

  const nowIso = new Date().toISOString();
  const payload: CloudDocumentRetentionSettings = {
    retention_days: rawDays,
    delete_after_all_delivered: Boolean(params.deleteAfterAllDelivered),
    updated_at: nowIso,
    updated_by_id: params.updatedById || null,
    updated_by_name: params.updatedByName || "المدير",
    is_default: false,
  };

  try {
    const { error } = await supabase.from("system_settings").upsert(
      {
        key: CLOUD_RETENTION_SETTING_KEY,
        value: JSON.stringify(payload),
        updated_at: nowIso,
      },
      { onConflict: "key" },
    );

    if (error) {
      return { success: false, error: error.message };
    }

    lastFetchTimestamp = Date.now();
    const cached = cacheCloudDocumentRetentionSettings(payload);

    // Best-effort audit log entry
    try {
      await supabase.from("audit_logs").insert([
        {
          user_id: params.updatedById || null,
          user_name: params.updatedByName || "المدير",
          action: "UPDATE_CLOUD_RETENTION_SETTINGS",
          entity_type: "system_settings",
          entity_id: CLOUD_RETENTION_SETTING_KEY,
          details: `تعديل مدة حذف الوثائق من السحابة إلى ${formatRetentionDaysArabic(rawDays)}${payload.delete_after_all_delivered ? " (مع تفعيل الحذف الفوري بعد التسليم لجميع مستخدمي المكتب)" : ""}`,
        },
      ]);
    } catch {
      // Non-blocking audit log
    }

    return { success: true, settings: cached };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "حدث خطأ غير متوقع أثناء حفظ الإعدادات.",
    };
  }
}

export async function fetchCloudDocumentsCleanupStats(
  retentionDays: number,
  supabaseClient?: any,
): Promise<{
  success: boolean;
  stats?: CloudRetentionCleanupStats;
  error?: string;
}> {
  const supabase =
    supabaseClient || get_service_supabase_client() || get_supabase_client();
  if (!supabase) {
    return { success: false, error: "تعذر الاتصال بقاعدة البيانات السحابية." };
  }

  try {
    const thresholdMs = getCloudDocumentRetentionMs(retentionDays);
    const nowMs = Date.now();

    const { data, error } = await supabase
      .from("case_documents")
      .select("id, user_id, name, size, added_at, storage_path")
      .neq("storage_path", "")
      .limit(5000);

    if (error) {
      return { success: false, error: error.message };
    }

    const active = (data || []).filter(
      (doc: any) =>
        typeof doc?.storage_path === "string" &&
        doc.storage_path.trim().length > 0,
    );

    let activeCloudBytes = 0;
    let expiredBytes = 0;
    const expiredDocs: CloudRetentionCleanupStats["sampleExpiredDocs"] = [];

    for (const doc of active) {
      const size = Number(doc.size) || 0;
      activeCloudBytes += size;
      if (doc.added_at) {
        const addedMs = safe_revive_date(doc.added_at).getTime();
        if (Number.isFinite(addedMs) && addedMs > 0 && nowMs - addedMs >= thresholdMs) {
          expiredBytes += size;
          expiredDocs.push({
            id: doc.id,
            name: doc.name || "وثيقة",
            added_at: doc.added_at,
            size,
            user_id: doc.user_id,
          });
        }
      }
    }

    expiredDocs.sort(
      (a, b) =>
        safe_revive_date(a.added_at).getTime() -
        safe_revive_date(b.added_at).getTime(),
    );

    return {
      success: true,
      stats: {
        activeCloudDocsCount: active.length,
        activeCloudBytes,
        expiredDocsCount: expiredDocs.length,
        expiredBytes,
        sampleExpiredDocs: expiredDocs.slice(0, 5),
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "تعذر قراءة إحصائيات الوثائق السحابية.",
    };
  }
}

export async function runGlobalExpiredCloudDocumentsCleanup(params: {
  retentionDays: number;
  supabaseClient?: any;
  updatedById?: string | null;
  updatedByName?: string | null;
}): Promise<{
  success: boolean;
  deletedCount: number;
  failedCount: number;
  freedBytes: number;
  error?: string;
}> {
  const supabase =
    params.supabaseClient ||
    get_service_supabase_client() ||
    get_supabase_client();
  if (!supabase) {
    return {
      success: false,
      deletedCount: 0,
      failedCount: 0,
      freedBytes: 0,
      error: "تعذر الاتصال بقاعدة البيانات السحابية.",
    };
  }

  try {
    const thresholdMs = getCloudDocumentRetentionMs(params.retentionDays);
    const nowMs = Date.now();
    const nowIso = new Date().toISOString();

    const { data, error } = await supabase
      .from("case_documents")
      .select("id, user_id, name, size, added_at, storage_path")
      .neq("storage_path", "")
      .limit(5000);

    if (error) {
      return {
        success: false,
        deletedCount: 0,
        failedCount: 0,
        freedBytes: 0,
        error: error.message,
      };
    }

    const candidates = (data || []).filter((doc: any) => {
      if (
        typeof doc?.storage_path !== "string" ||
        doc.storage_path.trim().length === 0
      ) {
        return false;
      }
      if (!doc.added_at) return false;
      const addedMs = safe_revive_date(doc.added_at).getTime();
      return (
        Number.isFinite(addedMs) &&
        addedMs > 0 &&
        nowMs - addedMs >= thresholdMs
      );
    });

    if (candidates.length === 0) {
      return {
        success: true,
        deletedCount: 0,
        failedCount: 0,
        freedBytes: 0,
      };
    }

    let deletedCount = 0;
    let failedCount = 0;
    let freedBytes = 0;
    const batchSize = 50;

    for (let i = 0; i < candidates.length; i += batchSize) {
      const batch = candidates.slice(i, i + batchSize);
      const batchPaths: string[] = Array.from(
        new Set<string>(batch.map((d: any) => d.storage_path.trim())),
      );
      const batchIds: string[] = batch.map((d: any) => d.id);

      const { error: storageError } = await supabase.storage
        .from("documents")
        .remove(batchPaths);

      if (storageError) {
        failedCount += batch.length;
        continue;
      }

      const { error: updateError } = await supabase
        .from("case_documents")
        .update({ storage_path: "", updated_at: nowIso })
        .in("id", batchIds);

      if (updateError) {
        failedCount += batch.length;
        continue;
      }

      deletedCount += batch.length;
      freedBytes += batch.reduce(
        (sum: number, d: any) => sum + (Number(d.size) || 0),
        0,
      );
    }

    if (deletedCount > 0) {
      try {
        await supabase.from("audit_logs").insert([
          {
            user_id: params.updatedById || null,
            user_name: params.updatedByName || "المدير",
            action: "CLEANUP_EXPIRED_CLOUD_DOCUMENTS",
            entity_type: "case_documents",
            entity_id: "global_cleanup",
            details: `تنظيف يدوي للوثائق المنتهية من السحابة (أقدم من ${formatRetentionDaysArabic(params.retentionDays)}): تم حذف ${deletedCount} ملف سحابي مع بقاء النسخ المحلية وسجلات الوثائق محفوظة.`,
          },
        ]);
      } catch {
        // Non-blocking audit log
      }
    }

    return {
      success: true,
      deletedCount,
      failedCount,
      freedBytes,
    };
  } catch (err: any) {
    return {
      success: false,
      deletedCount: 0,
      failedCount: 0,
      freedBytes: 0,
      error: err?.message || "حدث خطأ أثناء حذف الوثائق المنتهية من السحابة.",
    };
  }
}
