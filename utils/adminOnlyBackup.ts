import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";
import { logActivity } from "./auditLogger";
import { SITE_LOGO_CACHE_KEY, SITE_LOGO_EVENT } from "./landingConfig";

export const ADMIN_BACKUP_FORMAT = "lawyer-admin-control-panel-backup/v1";
export const LEGAL_DOCS_STORAGE_KEY = "lawyer_office_legal_documents_v1";
export const LEGAL_CONSENTS_STORAGE_KEY = "lawyer_office_legal_consents_v1";
export const USER_APPROVAL_SOUND_KEY = "customUserApprovalSound";

export type AdminBackupSectionKey =
  | "profiles"
  | "assistants"
  | "site_finances"
  | "system_settings"
  | "audit_logs"
  | "sync_deletions"
  | "legal_documents"
  | "legal_consents"
  | "admin_local_settings";

export interface AdminSectionMeta {
  key: AdminBackupSectionKey;
  label: string;
  description: string;
  source: "supabase" | "local";
}

export const ADMIN_BACKUP_SECTIONS: AdminSectionMeta[] = [
  {
    key: "profiles",
    label: "حسابات المستخدمين والمكاتب",
    description: "الملفات الشخصية، الاشتراكات، حالات التفعيل، والصلاحيات (profiles)",
    source: "supabase",
  },
  {
    key: "assistants",
    label: "المساعدون وربطهم بالمكاتب",
    description: "سجلات المساعدين المربوطين بالمكاتب (assistants)",
    source: "supabase",
  },
  {
    key: "site_finances",
    label: "المالية العامة للموقع",
    description: "إيرادات الاشتراكات والمصروفات الإدارية (site_finances)",
    source: "supabase",
  },
  {
    key: "system_settings",
    label: "إعدادات الموقع والمنصة",
    description: "الشعار، باقات الاشتراك، صفحة الهبوط، ودليل الاستخدام (system_settings)",
    source: "supabase",
  },
  {
    key: "legal_documents",
    label: "السياسات والاتفاقيات القانونية",
    description: "سياسة الخصوصية وشروط الاستخدام والإصدارات والمسودات",
    source: "local",
  },
  {
    key: "legal_consents",
    label: "موافقات السياسات القانونية",
    description: "سجلات موافقة المستخدمين على الإصدارات القانونية",
    source: "local",
  },
  {
    key: "audit_logs",
    label: "سجل نشاطات الإدارة والنظام",
    description: "سجل العمليات الإدارية وسجل النسخ الاحتياطي (audit_logs)",
    source: "supabase",
  },
  {
    key: "sync_deletions",
    label: "سجلات الحذف المتزامنة",
    description: "طوابع الحذف الإدارية للمزامنة (sync_deletions)",
    source: "supabase",
  },
  {
    key: "admin_local_settings",
    label: "تفضيلات لوحة التحكم المحلية",
    description: "نغمة تنبيه تسجيل مستخدم جديد وروابط الشعار المحلية",
    source: "local",
  },
];

export interface AdminLocalSettingsPayload {
  customUserApprovalSound: string | null;
  siteLogoCacheUrl: string | null;
}

export interface AdminOnlyBackupPayload {
  format: typeof ADMIN_BACKUP_FORMAT;
  backup_id: string;
  file_name: string;
  created_at: string;
  created_at_local: string;
  created_by: {
    admin_id: string;
    admin_name: string;
    admin_email: string;
  };
  data: {
    profiles: any[];
    assistants: any[];
    site_finances: any[];
    system_settings: any[];
    audit_logs: any[];
    sync_deletions: any[];
    legal_documents: any[];
    legal_consents: any[];
    admin_local_settings: AdminLocalSettingsPayload;
  };
  summary: {
    total_records: number;
    counts: Record<AdminBackupSectionKey, number>;
    warnings: string[];
  };
}

export interface AdminBackupProgress {
  phase: "fetching" | "packaging" | "logging" | "done";
  phaseLabel: string;
  percent: number;
  detail?: string;
}

export interface AdminBackupExecutionResult {
  payload: AdminOnlyBackupPayload;
  blob: Blob;
  fileName: string;
  sizeBytes: number;
}

export interface InspectedAdminBackup {
  fileName: string;
  fileSizeBytes: number;
  isLegacyFormat: boolean;
  createdAt: string | null;
  createdByName: string;
  payload: AdminOnlyBackupPayload;
  counts: Record<AdminBackupSectionKey, number>;
  totalRecords: number;
  warnings: string[];
  errors: string[];
}

export type AdminRestoreMode = "skip_existing" | "overwrite_upsert";

export interface AdminRestoreSectionResult {
  key: AdminBackupSectionKey;
  label: string;
  attempted: number;
  restored: number;
  skipped: number;
  failed: number;
  status: "success" | "partial" | "failed" | "skipped_empty";
  error?: string;
}

export interface AdminRestoreProgress {
  phaseLabel: string;
  percent: number;
  currentSection?: string;
  recordsProcessed: number;
}

export interface AdminRestoreReport {
  restoreId: string;
  fileName: string;
  mode: AdminRestoreMode;
  adminName: string;
  completedAt: string;
  totalRestored: number;
  totalSkipped: number;
  totalFailed: number;
  finalStatus: "success" | "partial" | "failed";
  sectionResults: AdminRestoreSectionResult[];
}

function getAdminSupabase() {
  return get_service_supabase_client() || get_supabase_client();
}

function resolveAdminIdentity(): {
  adminId: string;
  adminName: string;
  adminEmail: string;
} {
  let adminId = "00000000-0000-0000-0000-000000000000";
  let adminName = "مدير المنصة";
  let adminEmail = "";

  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem("lawyerAppLastUser");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.id) adminId = String(parsed.id);
        if (parsed?.email) adminEmail = String(parsed.email);
        if (parsed?.user_metadata?.full_name) {
          adminName = String(parsed.user_metadata.full_name);
        } else if (adminEmail) {
          adminName = adminEmail;
        }
      }
    }
  } catch {
    // ignore
  }
  return { adminId, adminName, adminEmail };
}

function formatAdminBackupFileName(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `LawyerAdmin_Backup_${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}.json`;
}

function isMissingRelationErr(err: any): boolean {
  const msg = String(err?.message || err?.details || "").toLowerCase();
  return (
    err?.code === "42P01" ||
    err?.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

async function fetchFullAdminTable(
  supabase: any,
  tableName: string,
  optional = false,
): Promise<{ rows: any[]; warning?: string }> {
  const pageSize = 500;
  const maxPages = 100;
  const allRows: any[] = [];

  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await Promise.race([
      supabase.from(tableName).select("*").range(from, to),
      new Promise<{ data: any; error: any }>((_, reject) =>
        setTimeout(() => reject(new Error(`انتهت مهلة جلب جدول ${tableName}`)), 12000),
      ),
    ]);

    if (error) {
      if (optional && isMissingRelationErr(error)) {
        return {
          rows: [],
          warning: `الجدول الاختياري (${tableName}) غير موجود في قاعدة البيانات وتم تجاوزه.`,
        };
      }
      if (allRows.length > 0) {
        return {
          rows: allRows,
          warning: `تم جلب جزء من جدول (${tableName}) بسبب خطأ: ${error.message || String(error)}`,
        };
      }
      throw new Error(`تعذر جلب جدول ${tableName}: ${error.message || String(error)}`);
    }

    const batch = Array.isArray(data) ? data : [];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
  }

  return { rows: allRows };
}

function readLocalJsonArray(key: string): any[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readAdminLocalSettings(): AdminLocalSettingsPayload {
  if (typeof localStorage === "undefined") {
    return { customUserApprovalSound: null, siteLogoCacheUrl: null };
  }
  let customUserApprovalSound: string | null = null;
  let siteLogoCacheUrl: string | null = null;
  try {
    const rawSound = localStorage.getItem(USER_APPROVAL_SOUND_KEY);
    if (rawSound) {
      try {
        const parsed = JSON.parse(rawSound);
        customUserApprovalSound = typeof parsed === "string" ? parsed : rawSound;
      } catch {
        customUserApprovalSound = rawSound;
      }
    }
  } catch {
    // ignore
  }
  try {
    siteLogoCacheUrl = localStorage.getItem(SITE_LOGO_CACHE_KEY);
  } catch {
    // ignore
  }
  return { customUserApprovalSound, siteLogoCacheUrl };
}

/**
 * Creates a complete Admin & Control Panel ONLY backup (no private office client/case data).
 */
export async function createAdminOnlyBackup(
  onProgress?: (progress: AdminBackupProgress) => void,
): Promise<AdminBackupExecutionResult> {
  const supabase = getAdminSupabase();
  if (!supabase) {
    throw new Error("اتصال Supabase غير مهيأ حالياً.");
  }

  const now = new Date();
  const createdAtIso = now.toISOString();
  const createdAtLocal = now.toLocaleString("ar-SY", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const backupId = `admin_backup_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
  const fileName = formatAdminBackupFileName(now);
  const adminInfo = resolveAdminIdentity();
  const warnings: string[] = [];

  try {
    const tableConfigs: Array<{
      key: "profiles" | "assistants" | "site_finances" | "system_settings" | "audit_logs" | "sync_deletions";
      label: string;
      optional: boolean;
    }> = [
      { key: "profiles", label: "حسابات المستخدمين والمكاتب", optional: false },
      { key: "assistants", label: "المساعدون", optional: true },
      { key: "site_finances", label: "المالية العامة للموقع", optional: true },
      { key: "system_settings", label: "إعدادات الموقع والمنصة", optional: true },
      { key: "audit_logs", label: "سجل النشاطات والعمليات", optional: true },
      { key: "sync_deletions", label: "سجلات الحذف المتزامنة", optional: true },
    ];

    const tableData: Record<string, any[]> = {};
    for (let i = 0; i < tableConfigs.length; i++) {
      const cfg = tableConfigs[i];
      onProgress?.({
        phase: "fetching",
        phaseLabel: `جاري سحب ${cfg.label}...`,
        percent: Math.round(10 + (i / tableConfigs.length) * 65),
        detail: cfg.key,
      });
      const res = await fetchFullAdminTable(supabase, cfg.key, cfg.optional);
      tableData[cfg.key] = res.rows;
      if (res.warning) warnings.push(res.warning);
    }

    onProgress?.({
      phase: "packaging",
      phaseLabel: "تجميع إعدادات الإدارة والسياسات القانونية وتجهيز الملف...",
      percent: 82,
    });

    const legalDocuments = readLocalJsonArray(LEGAL_DOCS_STORAGE_KEY);
    const legalConsents = readLocalJsonArray(LEGAL_CONSENTS_STORAGE_KEY);
    const adminLocalSettings = readAdminLocalSettings();

    const localSettingsCount =
      (adminLocalSettings.customUserApprovalSound ? 1 : 0) +
      (adminLocalSettings.siteLogoCacheUrl ? 1 : 0);

    const counts: Record<AdminBackupSectionKey, number> = {
      profiles: (tableData.profiles || []).length,
      assistants: (tableData.assistants || []).length,
      site_finances: (tableData.site_finances || []).length,
      system_settings: (tableData.system_settings || []).length,
      audit_logs: (tableData.audit_logs || []).length,
      sync_deletions: (tableData.sync_deletions || []).length,
      legal_documents: legalDocuments.length,
      legal_consents: legalConsents.length,
      admin_local_settings: localSettingsCount,
    };

    const totalRecords = Object.values(counts).reduce((sum, n) => sum + n, 0);

    const payload: AdminOnlyBackupPayload = {
      format: ADMIN_BACKUP_FORMAT,
      backup_id: backupId,
      file_name: fileName,
      created_at: createdAtIso,
      created_at_local: createdAtLocal,
      created_by: {
        admin_id: adminInfo.adminId,
        admin_name: adminInfo.adminName,
        admin_email: adminInfo.adminEmail,
      },
      data: {
        profiles: tableData.profiles || [],
        assistants: tableData.assistants || [],
        site_finances: tableData.site_finances || [],
        system_settings: tableData.system_settings || [],
        audit_logs: tableData.audit_logs || [],
        sync_deletions: tableData.sync_deletions || [],
        legal_documents: legalDocuments,
        legal_consents: legalConsents,
        admin_local_settings: adminLocalSettings,
      },
      summary: {
        total_records: totalRecords,
        counts,
        warnings,
      },
    };

    const jsonString = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonString], { type: "application/json;charset=utf-8" });

    onProgress?.({
      phase: "logging",
      phaseLabel: "تسجيل النسخة الإدارية في سجل العمليات...",
      percent: 93,
    });

    await logActivity(
      adminInfo.adminId,
      "ADMIN_BACKUP_SUCCESS",
      "backup",
      backupId,
      `نسخة احتياطية لبيانات الإدارة فقط بواسطة المدير: ${adminInfo.adminName} | التاريخ: ${createdAtLocal} | الملف: ${fileName} | السجلات: ${totalRecords} (المستخدمين: ${counts.profiles}، المالية: ${counts.site_finances}، إعدادات النظام: ${counts.system_settings}، السياسات القانونية: ${counts.legal_documents})`,
      adminInfo.adminName,
      adminInfo.adminId,
    );

    onProgress?.({
      phase: "done",
      phaseLabel: "اكتملت النسخة الاحتياطية لبيانات الإدارة بنجاح.",
      percent: 100,
    });

    return {
      payload,
      blob,
      fileName,
      sizeBytes: blob.size,
    };
  } catch (err: any) {
    const msg = String(err?.message || err || "حدث خطأ أثناء نسخ بيانات الإدارة.");
    try {
      await logActivity(
        adminInfo.adminId,
        "ADMIN_BACKUP_FAILED",
        "backup",
        backupId,
        `فشل إنشاء النسخة الاحتياطية لبيانات الإدارة فقط بواسطة المدير: ${adminInfo.adminName} | السبب: ${msg}`,
        adminInfo.adminName,
        adminInfo.adminId,
      );
    } catch {
      // ignore
    }
    throw err;
  }
}

export function triggerAdminBackupDownload(result: AdminBackupExecutionResult): void {
  const url = URL.createObjectURL(result.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = result.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Inspects a local Admin Backup JSON file (supports both new ADMIN_BACKUP_FORMAT
 * and legacy { profiles, site_finances, assistants, sync_deletions } admin backups).
 */
export async function inspectAdminBackupFile(
  file: File,
): Promise<InspectedAdminBackup> {
  const text = await file.text();
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("تعذر قراءة الملف: تأكد من اختيار ملف نسخة احتياطية بصيغة JSON صالحة.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("بنية ملف النسخة الاحتياطية غير صالحة.");
  }

  const warnings: string[] = [];
  const errors: string[] = [];
  const isNewFormat = parsed.format === ADMIN_BACKUP_FORMAT && parsed.data;
  const isLegacyFormat =
    !isNewFormat &&
    ("profiles" in parsed || "site_finances" in parsed || "system_settings" in parsed);

  if (!isNewFormat && !isLegacyFormat) {
    throw new Error(
      "هذا الملف ليس نسخة احتياطية خاصة ببيانات الإدارة. لاستعادة ملفات المكاتب (ZIP) استخدم تبويب «استعادة نسخة احتياطية شاملة».",
    );
  }

  const rawData = isNewFormat ? parsed.data : parsed;
  if (isLegacyFormat) {
    warnings.push(
      "تم التعرف على نسخة إدارية قديمة (تحتوي على الجداول الأساسية فقط دون إعدادات الموقع أو السياسات القانونية).",
    );
  }

  const normalizedLocalSettings: AdminLocalSettingsPayload = {
    customUserApprovalSound:
      typeof rawData?.admin_local_settings?.customUserApprovalSound === "string"
        ? rawData.admin_local_settings.customUserApprovalSound
        : null,
    siteLogoCacheUrl:
      typeof rawData?.admin_local_settings?.siteLogoCacheUrl === "string"
        ? rawData.admin_local_settings.siteLogoCacheUrl
        : null,
  };

  const normalizedData: AdminOnlyBackupPayload["data"] = {
    profiles: Array.isArray(rawData?.profiles) ? rawData.profiles : [],
    assistants: Array.isArray(rawData?.assistants) ? rawData.assistants : [],
    site_finances: Array.isArray(rawData?.site_finances) ? rawData.site_finances : [],
    system_settings: Array.isArray(rawData?.system_settings) ? rawData.system_settings : [],
    audit_logs: Array.isArray(rawData?.audit_logs) ? rawData.audit_logs : [],
    sync_deletions: Array.isArray(rawData?.sync_deletions) ? rawData.sync_deletions : [],
    legal_documents: Array.isArray(rawData?.legal_documents) ? rawData.legal_documents : [],
    legal_consents: Array.isArray(rawData?.legal_consents) ? rawData.legal_consents : [],
    admin_local_settings: normalizedLocalSettings,
  };

  const localSettingsCount =
    (normalizedLocalSettings.customUserApprovalSound ? 1 : 0) +
    (normalizedLocalSettings.siteLogoCacheUrl ? 1 : 0);

  const counts: Record<AdminBackupSectionKey, number> = {
    profiles: normalizedData.profiles.length,
    assistants: normalizedData.assistants.length,
    site_finances: normalizedData.site_finances.length,
    system_settings: normalizedData.system_settings.length,
    audit_logs: normalizedData.audit_logs.length,
    sync_deletions: normalizedData.sync_deletions.length,
    legal_documents: normalizedData.legal_documents.length,
    legal_consents: normalizedData.legal_consents.length,
    admin_local_settings: localSettingsCount,
  };

  const totalRecords = Object.values(counts).reduce((sum, n) => sum + n, 0);
  if (totalRecords === 0) {
    errors.push("ملف النسخة الاحتياطية لا يحتوي على أي سجلات قابلة للاستعادة.");
  }

  const payload: AdminOnlyBackupPayload = isNewFormat
    ? {
        ...parsed,
        data: normalizedData,
        summary: {
          total_records: totalRecords,
          counts,
          warnings: Array.isArray(parsed?.summary?.warnings)
            ? parsed.summary.warnings
            : warnings,
        },
      }
    : {
        format: ADMIN_BACKUP_FORMAT,
        backup_id: `legacy_${Date.now()}`,
        file_name: file.name,
        created_at: new Date(file.lastModified || Date.now()).toISOString(),
        created_at_local: new Date(file.lastModified || Date.now()).toLocaleString("ar-SY"),
        created_by: {
          admin_id: "00000000-0000-0000-0000-000000000000",
          admin_name: "مدير المنصة",
          admin_email: "",
        },
        data: normalizedData,
        summary: {
          total_records: totalRecords,
          counts,
          warnings,
        },
      };

  return {
    fileName: file.name,
    fileSizeBytes: file.size,
    isLegacyFormat,
    createdAt: payload.created_at || null,
    createdByName: payload.created_by?.admin_name || "مدير المنصة",
    payload,
    counts,
    totalRecords,
    warnings,
    errors,
  };
}

async function fetchExistingKeysSet(
  supabase: any,
  tableName: string,
  keyCol: string,
): Promise<Set<string> | null> {
  const keys = new Set<string>();
  const pageSize = 1000;
  try {
    for (let page = 0; page < 50; page++) {
      const { data, error } = await supabase
        .from(tableName)
        .select(keyCol)
        .range(page * pageSize, page * pageSize + pageSize - 1);
      if (error) return null;
      const rows = Array.isArray(data) ? data : [];
      for (const r of rows) {
        if (r && r[keyCol] !== undefined && r[keyCol] !== null) {
          keys.add(String(r[keyCol]));
        }
      }
      if (rows.length < pageSize) break;
    }
    return keys;
  } catch {
    return null;
  }
}

async function writeTableRecords(options: {
  supabase: any;
  tableName: string;
  rows: any[];
  conflictCol: string;
  mode: AdminRestoreMode;
  stripId?: boolean;
}): Promise<{ restored: number; skipped: number; failed: number; error?: string }> {
  const { supabase, tableName, rows, conflictCol, mode, stripId } = options;
  if (rows.length === 0) {
    return { restored: 0, skipped: 0, failed: 0 };
  }

  let workingRows = rows.map((row) => {
    const copy = { ...row };
    if (stripId) {
      delete copy.id;
    }
    return copy;
  });

  let skipped = 0;
  if (mode === "skip_existing" && !conflictCol.includes(",")) {
    const existingKeys = await fetchExistingKeysSet(supabase, tableName, conflictCol);
    if (existingKeys) {
      const filtered: any[] = [];
      for (const row of workingRows) {
        const keyVal = row?.[conflictCol];
        if (keyVal !== undefined && keyVal !== null && existingKeys.has(String(keyVal))) {
          skipped++;
        } else {
          filtered.push(row);
        }
      }
      workingRows = filtered;
    }
  }

  if (workingRows.length === 0) {
    return { restored: 0, skipped, failed: 0 };
  }

  let restored = 0;
  let failed = 0;
  let lastError: string | undefined;
  const CHUNK_SIZE = 100;

  for (let i = 0; i < workingRows.length; i += CHUNK_SIZE) {
    const chunk = workingRows.slice(i, i + CHUNK_SIZE);
    const { error } = await Promise.race([
      supabase.from(tableName).upsert(chunk, {
        onConflict: conflictCol,
        ignoreDuplicates: mode === "skip_existing",
      }),
      new Promise<{ error: any }>((_, reject) =>
        setTimeout(() => reject(new Error(`انتهت مهلة الكتابة في ${tableName}`)), 12000),
      ),
    ]);

    if (!error) {
      restored += chunk.length;
    } else {
      // Fallback row-by-row so one bad row doesn't block all remaining rows
      for (const singleRow of chunk) {
        const singleRes = await supabase.from(tableName).upsert([singleRow], {
          onConflict: conflictCol,
          ignoreDuplicates: mode === "skip_existing",
        });
        if (!singleRes.error) {
          restored += 1;
        } else {
          failed += 1;
          lastError = singleRes.error.message || String(singleRes.error);
        }
      }
    }
  }

  return { restored, skipped, failed, error: lastError };
}

function mergeLocalArray(
  storageKey: string,
  incoming: any[],
  mode: AdminRestoreMode,
): { restored: number; skipped: number } {
  if (typeof localStorage === "undefined" || incoming.length === 0) {
    return { restored: 0, skipped: 0 };
  }
  const existing = readLocalJsonArray(storageKey);
  const byId = new Map<string, any>();
  for (const item of existing) {
    const id = String(item?.id || "");
    if (id) byId.set(id, item);
  }

  let restored = 0;
  let skipped = 0;
  for (const item of incoming) {
    const id = String(item?.id || "");
    if (!id) continue;
    if (byId.has(id)) {
      if (mode === "overwrite_upsert") {
        byId.set(id, item);
        restored++;
      } else {
        skipped++;
      }
    } else {
      byId.set(id, item);
      restored++;
    }
  }

  localStorage.setItem(storageKey, JSON.stringify(Array.from(byId.values())));
  return { restored, skipped };
}

/**
 * Restores selected Admin & Control Panel sections cleanly.
 */
export async function executeAdminOnlyRestore(params: {
  inspected: InspectedAdminBackup;
  selectedSections: AdminBackupSectionKey[];
  mode: AdminRestoreMode;
  onProgress?: (progress: AdminRestoreProgress) => void;
}): Promise<AdminRestoreReport> {
  const { inspected, selectedSections, mode, onProgress } = params;
  const supabase = getAdminSupabase();
  if (!supabase) {
    throw new Error("اتصال Supabase غير مهيأ حالياً.");
  }

  const now = new Date();
  const restoreId = `admin_restore_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
  const adminInfo = resolveAdminIdentity();
  const selectedSet = new Set<AdminBackupSectionKey>(selectedSections);
  const sectionResults: AdminRestoreSectionResult[] = [];
  let recordsProcessed = 0;

  const data = inspected.payload.data;
  const orderedSections = ADMIN_BACKUP_SECTIONS.filter((s) =>
    selectedSet.has(s.key),
  );

  for (let idx = 0; idx < orderedSections.length; idx++) {
    const meta = orderedSections[idx];
    onProgress?.({
      phaseLabel: `جاري استعادة: ${meta.label}...`,
      percent: Math.round(8 + (idx / Math.max(1, orderedSections.length)) * 82),
      currentSection: meta.label,
      recordsProcessed,
    });

    try {
      if (meta.key === "profiles") {
        const owners = data.profiles.filter((p) => !p?.lawyer_id);
        const subs = data.profiles.filter((p) => Boolean(p?.lawyer_id));
        const ordered = [...owners, ...subs];
        const res = await writeTableRecords({
          supabase,
          tableName: "profiles",
          rows: ordered,
          conflictCol: "id",
          mode,
        });
        recordsProcessed += res.restored;
        sectionResults.push({
          key: meta.key,
          label: meta.label,
          attempted: ordered.length,
          ...res,
          status:
            ordered.length === 0
              ? "skipped_empty"
              : res.failed === 0
                ? "success"
                : res.restored > 0
                  ? "partial"
                  : "failed",
        });
      } else if (meta.key === "assistants") {
        const res = await writeTableRecords({
          supabase,
          tableName: "assistants",
          rows: data.assistants,
          conflictCol: "user_id,name",
          mode,
          stripId: true,
        });
        recordsProcessed += res.restored;
        sectionResults.push({
          key: meta.key,
          label: meta.label,
          attempted: data.assistants.length,
          ...res,
          status:
            data.assistants.length === 0
              ? "skipped_empty"
              : res.failed === 0
                ? "success"
                : res.restored > 0
                  ? "partial"
                  : "failed",
        });
      } else if (meta.key === "site_finances") {
        const res = await writeTableRecords({
          supabase,
          tableName: "site_finances",
          rows: data.site_finances,
          conflictCol: "id",
          mode,
        });
        recordsProcessed += res.restored;
        sectionResults.push({
          key: meta.key,
          label: meta.label,
          attempted: data.site_finances.length,
          ...res,
          status:
            data.site_finances.length === 0
              ? "skipped_empty"
              : res.failed === 0
                ? "success"
                : res.restored > 0
                  ? "partial"
                  : "failed",
        });
      } else if (meta.key === "system_settings") {
        const res = await writeTableRecords({
          supabase,
          tableName: "system_settings",
          rows: data.system_settings,
          conflictCol: "key",
          mode,
        });
        // Also refresh site logo cache in browser if present
        const logoRow = data.system_settings.find((r) => r?.key === "site_logo");
        if (logoRow?.value && typeof localStorage !== "undefined") {
          try {
            const parsedLogo = JSON.parse(logoRow.value);
            if (parsedLogo?.image_url) {
              localStorage.setItem(SITE_LOGO_CACHE_KEY, parsedLogo.image_url);
              window.dispatchEvent(new CustomEvent(SITE_LOGO_EVENT));
            }
          } catch {
            // ignore
          }
        }
        recordsProcessed += res.restored;
        sectionResults.push({
          key: meta.key,
          label: meta.label,
          attempted: data.system_settings.length,
          ...res,
          status:
            data.system_settings.length === 0
              ? "skipped_empty"
              : res.failed === 0
                ? "success"
                : res.restored > 0
                  ? "partial"
                  : "failed",
        });
      } else if (meta.key === "audit_logs") {
        const res = await writeTableRecords({
          supabase,
          tableName: "audit_logs",
          rows: data.audit_logs,
          conflictCol: "id",
          mode,
        });
        recordsProcessed += res.restored;
        sectionResults.push({
          key: meta.key,
          label: meta.label,
          attempted: data.audit_logs.length,
          ...res,
          status:
            data.audit_logs.length === 0
              ? "skipped_empty"
              : res.failed === 0
                ? "success"
                : res.restored > 0
                  ? "partial"
                  : "failed",
        });
      } else if (meta.key === "sync_deletions") {
        const res = await writeTableRecords({
          supabase,
          tableName: "sync_deletions",
          rows: data.sync_deletions,
          conflictCol: "id",
          mode,
        });
        recordsProcessed += res.restored;
        sectionResults.push({
          key: meta.key,
          label: meta.label,
          attempted: data.sync_deletions.length,
          ...res,
          status:
            data.sync_deletions.length === 0
              ? "skipped_empty"
              : res.failed === 0
                ? "success"
                : res.restored > 0
                  ? "partial"
                  : "failed",
        });
      } else if (meta.key === "legal_documents") {
        const res = mergeLocalArray(LEGAL_DOCS_STORAGE_KEY, data.legal_documents, mode);
        recordsProcessed += res.restored;
        sectionResults.push({
          key: meta.key,
          label: meta.label,
          attempted: data.legal_documents.length,
          restored: res.restored,
          skipped: res.skipped,
          failed: 0,
          status: data.legal_documents.length === 0 ? "skipped_empty" : "success",
        });
      } else if (meta.key === "legal_consents") {
        const res = mergeLocalArray(LEGAL_CONSENTS_STORAGE_KEY, data.legal_consents, mode);
        recordsProcessed += res.restored;
        sectionResults.push({
          key: meta.key,
          label: meta.label,
          attempted: data.legal_consents.length,
          restored: res.restored,
          skipped: res.skipped,
          failed: 0,
          status: data.legal_consents.length === 0 ? "skipped_empty" : "success",
        });
      } else if (meta.key === "admin_local_settings") {
        let restoredLocal = 0;
        let skippedLocal = 0;
        const prefs = data.admin_local_settings;
        if (typeof localStorage !== "undefined") {
          if (prefs.customUserApprovalSound) {
            const existingSound = localStorage.getItem(USER_APPROVAL_SOUND_KEY);
            if (!existingSound || mode === "overwrite_upsert") {
              localStorage.setItem(
                USER_APPROVAL_SOUND_KEY,
                JSON.stringify(prefs.customUserApprovalSound),
              );
              restoredLocal++;
            } else {
              skippedLocal++;
            }
          }
          if (prefs.siteLogoCacheUrl) {
            const existingLogo = localStorage.getItem(SITE_LOGO_CACHE_KEY);
            if (!existingLogo || mode === "overwrite_upsert") {
              localStorage.setItem(SITE_LOGO_CACHE_KEY, prefs.siteLogoCacheUrl);
              window.dispatchEvent(new CustomEvent(SITE_LOGO_EVENT));
              restoredLocal++;
            } else {
              skippedLocal++;
            }
          }
        }
        recordsProcessed += restoredLocal;
        const attemptedLocal =
          (prefs.customUserApprovalSound ? 1 : 0) +
          (prefs.siteLogoCacheUrl ? 1 : 0);
        sectionResults.push({
          key: meta.key,
          label: meta.label,
          attempted: attemptedLocal,
          restored: restoredLocal,
          skipped: skippedLocal,
          failed: 0,
          status: attemptedLocal === 0 ? "skipped_empty" : "success",
        });
      }
    } catch (err: any) {
      sectionResults.push({
        key: meta.key,
        label: meta.label,
        attempted: 0,
        restored: 0,
        skipped: 0,
        failed: 1,
        status: "failed",
        error: String(err?.message || err || "خطأ غير متوقع"),
      });
    }
  }

  const totalRestored = sectionResults.reduce((s, r) => s + r.restored, 0);
  const totalSkipped = sectionResults.reduce((s, r) => s + r.skipped, 0);
  const totalFailed = sectionResults.reduce((s, r) => s + r.failed, 0);

  const finalStatus: AdminRestoreReport["finalStatus"] =
    totalFailed === 0
      ? "success"
      : totalRestored > 0 || totalSkipped > 0
        ? "partial"
        : "failed";

  onProgress?.({
    phaseLabel: "تسجيل نتيجة استعادة بيانات الإدارة...",
    percent: 95,
    recordsProcessed,
  });

  const actionCode =
    finalStatus === "success"
      ? "ADMIN_RESTORE_SUCCESS"
      : finalStatus === "partial"
        ? "ADMIN_RESTORE_PARTIAL"
        : "ADMIN_RESTORE_FAILED";
  const statusAr =
    finalStatus === "success"
      ? "نجاح كامل"
      : finalStatus === "partial"
        ? "نجاح جزئي"
        : "فشل";
  const modeAr =
    mode === "skip_existing" ? "إدراج الناقص فقط" : "تحديث واستبدال المطابق";

  await logActivity(
    adminInfo.adminId,
    actionCode,
    "backup",
    restoreId,
    `استعادة بيانات الإدارة فقط (${statusAr}) بواسطة المدير: ${adminInfo.adminName} | الملف: ${inspected.fileName} | الوضع: ${modeAr} | المستعادة: ${totalRestored} | المتخطاة: ${totalSkipped} | الفاشلة: ${totalFailed}`,
    adminInfo.adminName,
    adminInfo.adminId,
  );

  onProgress?.({
    phaseLabel: "اكتملت استعادة بيانات الإدارة.",
    percent: 100,
    recordsProcessed,
  });

  return {
    restoreId,
    fileName: inspected.fileName,
    mode,
    adminName: adminInfo.adminName,
    completedAt: new Date().toISOString(),
    totalRestored,
    totalSkipped,
    totalFailed,
    finalStatus,
    sectionResults,
  };
}
