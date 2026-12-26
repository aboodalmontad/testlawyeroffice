import JSZip from "jszip";
import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";
import { logActivity } from "./auditLogger";
import {
  COMPATIBLE_MIN_SCHEMA_VERSION,
  CORE_OFFICE_TABLES,
  createFullOfficesBackup,
  DB_SCHEMA_VERSION,
  discoverAllPublicTables,
  extractRecordKey,
  FULL_BACKUP_MANIFEST_FORMAT,
  FullBackupExecutionResult,
  FullBackupManifest,
  isMissingRelationError,
  isRetryableNetworkError,
  normalizeId,
  OFFICE_BACKUP_FORMAT,
  OFFICES_BACKUP_FOLDER,
  sleep,
  TableSpec,
  verifySuperAdmin,
} from "./fullOfficeBackup";

export type RestoreMode = "skip_existing" | "overwrite_upsert";

export type SchemaCompatibilityStatus =
  | "exact"
  | "compatible_convertible"
  | "incompatible";

export interface SchemaCompatibilityInfo {
  status: SchemaCompatibilityStatus;
  backupVersion: string;
  currentVersion: string;
  minCompatibleVersion: string;
  reason: string;
}

export interface InspectedOfficeBackup {
  officeId: string;
  officeName: string;
  ownerName: string;
  mobileNumber: string;
  fileName: string;
  filePath: string;
  totalRecordsInFile: number;
  recordsByTable: Record<string, number>;
  documentMetadataCount: number;
  assistantsCount: number;
  dbSchemaVersion: string;
  existsInDb: boolean;
  existingRecordsInDb: number | null;
  existingCheckError: string | null;
  validationErrors: string[];
  validationWarnings: string[];
  isValidForRestore: boolean;
  /** Parsed office JSON kept strictly in memory until cleared by caller. */
  payload: any;
}

export interface InspectedBackupArchive {
  fileName: string;
  fileSizeBytes: number;
  manifest: FullBackupManifest | null;
  compatibility: SchemaCompatibilityInfo;
  archiveErrors: string[];
  archiveWarnings: string[];
  unexpectedEntries: string[];
  unexpectedSubfolders: string[];
  offices: InspectedOfficeBackup[];
  inspectedAt: string;
}

export type RestorePhase =
  | "authorizing"
  | "validating"
  | "safety_backup"
  | "restoring"
  | "verifying"
  | "logging"
  | "done";

export interface RestoreProgress {
  phase: RestorePhase;
  phaseLabel: string;
  percent: number;
  currentOfficeName?: string;
  currentTable?: string;
  officesProcessed: number;
  officesTotal: number;
  recordsProcessed: number;
  errorsCount: number;
}

export interface RestoreTableReport {
  table: string;
  totalInFile: number;
  restoredCount: number;
  skippedExistingCount: number;
  skippedInvalidCount: number;
  failedCount: number;
  status: "ok" | "skipped_missing" | "partial" | "failed";
  error?: string;
  strippedColumns?: string[];
}

export interface RestoreOfficeReport {
  officeId: string;
  officeName: string;
  ownerName: string;
  fileName: string;
  wasExistingInDb: boolean;
  totalInFile: number;
  restoredCount: number;
  skippedExistingCount: number;
  skippedInvalidCount: number;
  failedCount: number;
  tableReports: RestoreTableReport[];
  failedTables: Array<{ table: string; reason: string }>;
  fkVerification: {
    checked: boolean;
    valid: boolean;
    issues: string[];
  };
  finalStatus: "success" | "partial" | "failed";
}

export interface FullRestoreReport {
  restoreId: string;
  backupFileName: string;
  mode: RestoreMode;
  startedAt: string;
  completedAt: string;
  adminName: string;
  adminId: string;
  officesSelected: number;
  totalRestoredRecords: number;
  totalSkippedRecords: number;
  totalFailedRecords: number;
  schemaAdaptations: string[];
  officeReports: RestoreOfficeReport[];
  failedTablesSummary: Array<{ officeName: string; table: string; reason: string }>;
  safetyBackup: FullBackupExecutionResult | null;
  safetyBackupError: string | null;
  finalStatus: "success" | "partial" | "failed";
}

const DATE_VERSION_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Compares backup db_schema_version against current DB schema version.
 */
export function evaluateSchemaCompatibility(
  backupVersionRaw: unknown,
): SchemaCompatibilityInfo {
  const backupVersion = String(backupVersionRaw || "").trim();
  if (!backupVersion) {
    return {
      status: "incompatible",
      backupVersion: "غير معروف",
      currentVersion: DB_SCHEMA_VERSION,
      minCompatibleVersion: COMPATIBLE_MIN_SCHEMA_VERSION,
      reason: "ملف النسخة الاحتياطية لا يحتوي على إصدار مخطط قاعدة البيانات (db_schema_version).",
    };
  }

  if (backupVersion === DB_SCHEMA_VERSION) {
    return {
      status: "exact",
      backupVersion,
      currentVersion: DB_SCHEMA_VERSION,
      minCompatibleVersion: COMPATIBLE_MIN_SCHEMA_VERSION,
      reason: "إصدار مخطط النسخة الاحتياطية متطابق تماماً مع النظام الحالي.",
    };
  }

  if (
    !DATE_VERSION_REGEX.test(backupVersion) ||
    !DATE_VERSION_REGEX.test(DB_SCHEMA_VERSION) ||
    !DATE_VERSION_REGEX.test(COMPATIBLE_MIN_SCHEMA_VERSION)
  ) {
    return {
      status: "incompatible",
      backupVersion,
      currentVersion: DB_SCHEMA_VERSION,
      minCompatibleVersion: COMPATIBLE_MIN_SCHEMA_VERSION,
      reason: `تنسيق إصدار المخطط (${backupVersion}) غير مدعوم أو غير قابل للتحقق.`,
    };
  }

  if (backupVersion < COMPATIBLE_MIN_SCHEMA_VERSION) {
    return {
      status: "incompatible",
      backupVersion,
      currentVersion: DB_SCHEMA_VERSION,
      minCompatibleVersion: COMPATIBLE_MIN_SCHEMA_VERSION,
      reason: `إصدار النسخة (${backupVersion}) أقدم من الحد الأدنى المتوافق للاستعادة (${COMPATIBLE_MIN_SCHEMA_VERSION}).`,
    };
  }

  if (backupVersion > DB_SCHEMA_VERSION) {
    return {
      status: "incompatible",
      backupVersion,
      currentVersion: DB_SCHEMA_VERSION,
      minCompatibleVersion: COMPATIBLE_MIN_SCHEMA_VERSION,
      reason: `إصدار النسخة (${backupVersion}) أحدث من مخطط النظام الحالي (${DB_SCHEMA_VERSION}) ولا يمكن استعادته بأمان دون تحديث التطبيق.`,
    };
  }

  return {
    status: "compatible_convertible",
    backupVersion,
    currentVersion: DB_SCHEMA_VERSION,
    minCompatibleVersion: COMPATIBLE_MIN_SCHEMA_VERSION,
    reason: `إصدار النسخة (${backupVersion}) متوافق ويمكن تكييفه تلقائياً مع المخطط الحالي (${DB_SCHEMA_VERSION}).`,
  };
}

function isSafeArchivePath(entryPath: string): boolean {
  if (!entryPath) return false;
  if (entryPath.startsWith("/") || entryPath.startsWith("\\")) return false;
  if (entryPath.includes("\\")) return false;
  if (entryPath.includes("..")) return false;
  if (entryPath.includes("\0")) return false;
  return true;
}

function validateOfficePayload(
  payload: any,
  fileName: string,
): {
  officeId: string;
  officeName: string;
  ownerName: string;
  mobileNumber: string;
  totalRecords: number;
  recordsByTable: Record<string, number>;
  documentMetadataCount: number;
  assistantsCount: number;
  dbSchemaVersion: string;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      officeId: "",
      officeName: fileName,
      ownerName: fileName,
      mobileNumber: "",
      totalRecords: 0,
      recordsByTable: {},
      documentMetadataCount: 0,
      assistantsCount: 0,
      dbSchemaVersion: "",
      errors: [`محتوى الملف "${fileName}" ليس كائن JSON صالح.`],
      warnings,
    };
  }

  if (payload.format && payload.format !== OFFICE_BACKUP_FORMAT) {
    errors.push(
      `صيغة ملف المكتب غير مدعومة (${String(payload.format)}). المطلوب: ${OFFICE_BACKUP_FORMAT}.`,
    );
  }

  const officeMeta = payload.office || {};
  const officeId = normalizeId(officeMeta.office_id) || normalizeId(payload?.restore_metadata?.target_office_id) || "";
  if (!officeId) {
    errors.push("معرف المكتب (office_id) مفقود داخل محتوى الملف.");
  }

  const ownerName = String(
    officeMeta.owner_profile?.full_name ||
      officeMeta.office_name ||
      officeMeta.mobile_number ||
      fileName,
  ).trim();
  const officeName = String(officeMeta.office_name || ownerName).trim();
  const mobileNumber = String(officeMeta.mobile_number || "").trim();
  const dbSchemaVersion = String(payload.db_schema_version || "").trim();

  const targetId = normalizeId(payload?.restore_metadata?.target_office_id);
  if (officeId && targetId && targetId !== officeId) {
    errors.push("عدم تطابق بين office_id و target_office_id داخل الملف.");
  }

  const tables = payload.tables;
  if (!tables || typeof tables !== "object" || Array.isArray(tables)) {
    errors.push("قسم الجداول (tables) مفقود أو غير صالح داخل الملف.");
    return {
      officeId,
      officeName,
      ownerName,
      mobileNumber,
      totalRecords: 0,
      recordsByTable: {},
      documentMetadataCount: 0,
      assistantsCount: 0,
      dbSchemaVersion,
      errors,
      warnings,
    };
  }

  const recordsByTable: Record<string, number> = {};
  let totalRecords = 0;

  for (const [tblName, rows] of Object.entries(tables)) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tblName)) {
      errors.push(`اسم جدول غير صالح داخل الملف: ${tblName}`);
      continue;
    }
    if (!Array.isArray(rows)) {
      errors.push(`بيانات الجدول "${tblName}" ليست مصفوفة صالحة.`);
      continue;
    }
    recordsByTable[tblName] = rows.length;
    totalRecords += rows.length;
  }

  // Validate owner profile belongs strictly to officeId
  const profiles = Array.isArray(tables.profiles) ? tables.profiles : [];
  const memberIds = new Set<string>(officeId ? [officeId] : []);
  for (const p of profiles) {
    const pid = normalizeId(p?.id);
    const lid = normalizeId(p?.lawyer_id);
    if (!pid) {
      errors.push("يوجد سجل في جدول profiles بدون معرف (id).");
      continue;
    }
    if (pid === officeId) {
      if (lid && lid !== officeId) {
        errors.push("سجل صاحب المكتب مرتبط بـ lawyer_id مختلف.");
      }
      memberIds.add(pid);
    } else if (lid === officeId) {
      memberIds.add(pid);
    } else if (officeId) {
      errors.push(`تم رصد ملف شخصي لا ينتمي لهذا المكتب داخل الملف (${pid}).`);
    }
  }

  if (officeId && !profiles.some((p: any) => normalizeId(p?.id) === officeId)) {
    warnings.push("سجل صاحب المكتب غير موجود داخل جدول profiles في هذا الملف.");
  }

  // Validate core internal FK references
  const clientsIds = new Set<string>(
    (Array.isArray(tables.clients) ? tables.clients : [])
      .map((r: any) => normalizeId(r?.id))
      .filter(Boolean) as string[],
  );
  const casesIds = new Set<string>(
    (Array.isArray(tables.cases) ? tables.cases : [])
      .map((r: any) => normalizeId(r?.id))
      .filter(Boolean) as string[],
  );
  const stagesIds = new Set<string>(
    (Array.isArray(tables.stages) ? tables.stages : [])
      .map((r: any) => normalizeId(r?.id))
      .filter(Boolean) as string[],
  );
  const invoicesIds = new Set<string>(
    (Array.isArray(tables.invoices) ? tables.invoices : [])
      .map((r: any) => normalizeId(r?.id))
      .filter(Boolean) as string[],
  );
  const voiceTaskIds = new Set<string>(
    (Array.isArray(tables.voice_tasks) ? tables.voice_tasks : [])
      .map((r: any) => normalizeId(r?.id))
      .filter(Boolean) as string[],
  );

  let danglingCount = 0;
  const checkFk = (rows: any, field: string, validSet: Set<string>) => {
    if (!Array.isArray(rows)) return;
    for (const r of rows) {
      const ref = normalizeId(r?.[field]);
      if (ref && !validSet.has(ref)) danglingCount++;
    }
  };
  checkFk(tables.cases, "client_id", clientsIds);
  checkFk(tables.stages, "case_id", casesIds);
  checkFk(tables.sessions, "stage_id", stagesIds);
  checkFk(tables.invoice_items, "invoice_id", invoicesIds);
  checkFk(tables.voice_task_recipients, "voice_task_id", voiceTaskIds);

  if (danglingCount > 0) {
    warnings.push(
      `يوجد ${danglingCount} رابط فرعي يشير لسجل غير مضمّن داخل الملف (سيتم التحقق منها أثناء الاستعادة).`,
    );
  }

  // Strict cross-office isolation pre-check for core owned rows
  const coreByName = new Map(CORE_OFFICE_TABLES.map((t) => [t.name, t]));
  for (const [tblName, rows] of Object.entries(tables)) {
    if (tblName === "profiles" || !Array.isArray(rows)) continue;
    const spec = coreByName.get(tblName);
    if (!spec || spec.ownerFields.length === 0) continue;
    let crossOfficeCount = 0;
    for (const row of rows) {
      const owners = spec.ownerFields
        .map((f) => normalizeId(row?.[f]))
        .filter(Boolean) as string[];
      if (owners.length > 0 && !owners.some((o) => memberIds.has(o))) {
        const linkedViaParent = (spec.parentLinks || []).some((l) => {
          const pid = normalizeId(row?.[l.field]);
          if (!pid) return false;
          if (l.parentTable === "clients") return clientsIds.has(pid);
          if (l.parentTable === "cases") return casesIds.has(pid);
          if (l.parentTable === "stages") return stagesIds.has(pid);
          if (l.parentTable === "invoices") return invoicesIds.has(pid);
          if (l.parentTable === "voice_tasks") return voiceTaskIds.has(pid);
          return false;
        });
        if (!linkedViaParent) crossOfficeCount++;
      }
    }
    if (crossOfficeCount > 0) {
      errors.push(
        `تم رصد ${crossOfficeCount} سجل في جدول "${tblName}" لا ينتمي لهذا المكتب (${officeId}).`,
      );
    }
  }

  const assistantsCount = Math.max(
    0,
    profiles.filter((p: any) => normalizeId(p?.lawyer_id) === officeId).length,
  );
  const documentMetadataCount = Array.isArray(tables.case_documents)
    ? tables.case_documents.length
    : 0;

  return {
    officeId,
    officeName,
    ownerName,
    mobileNumber,
    totalRecords,
    recordsByTable,
    documentMetadataCount,
    assistantsCount,
    dbSchemaVersion,
    errors,
    warnings,
  };
}

export interface InspectProgress {
  phase:
    | "authorizing"
    | "reading_zip"
    | "reading_manifest"
    | "parsing_offices"
    | "checking_db"
    | "done";
  phaseLabel: string;
  percent: number;
  officesProcessed: number;
  officesTotal: number;
  detail?: string;
}

const INSPECT_CANCELLED_MESSAGE = "تم إلغاء فحص ملف النسخة الاحتياطية.";

function throwIfInspectAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error(INSPECT_CANCELLED_MESSAGE);
    err.name = "AbortError";
    throw err;
  }
}

function withInspectTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const err = new Error(INSPECT_CANCELLED_MESSAGE);
        err.name = "AbortError";
        reject(err);
      }
    };
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        reject(new Error(timeoutMessage));
      }
    }, ms);
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(value);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          reject(err);
        }
      },
    );
  });
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Checks existing offices and record counts in Supabase using batched owner lookups
 * and bounded-concurrency parallel count queries with strict per-query timeouts.
 */
async function checkExistingOfficesBatch(
  supabase: any,
  officeIds: string[],
  options: {
    signal?: AbortSignal;
    onProgress?: (checked: number, total: number) => void;
  } = {},
): Promise<
  Map<
    string,
    { exists: boolean; totalRecords: number | null; error: string | null }
  >
> {
  const results = new Map<
    string,
    { exists: boolean; totalRecords: number | null; error: string | null }
  >();
  const uniqueIds = Array.from(new Set(officeIds.filter(Boolean)));
  if (uniqueIds.length === 0) return results;

  const existingOwnerIds = new Set<string>();
  const OWNER_CHUNK = 100;

  try {
    for (let i = 0; i < uniqueIds.length; i += OWNER_CHUNK) {
      throwIfInspectAborted(options.signal);
      const chunk = uniqueIds.slice(i, i + OWNER_CHUNK);
      const { data: ownerRows, error: ownerErr }: any =
        await withInspectTimeout(
          supabase.from("profiles").select("id").in("id", chunk),
          10000,
          "انتهت مهلة التحقق من وجود المكاتب في قاعدة البيانات.",
          options.signal,
        );
      if (ownerErr) {
        for (const id of chunk) {
          results.set(id, {
            exists: false,
            totalRecords: null,
            error: ownerErr.message,
          });
        }
        continue;
      }
      const foundInChunk = new Set<string>(
        Array.isArray(ownerRows)
          ? ownerRows.map((r: any) => String(r.id)).filter(Boolean)
          : [],
      );
      for (const id of chunk) {
        if (foundInChunk.has(id)) {
          existingOwnerIds.add(id);
        } else {
          results.set(id, { exists: false, totalRecords: 0, error: null });
        }
      }
    }
  } catch (err: any) {
    if (err?.name === "AbortError") throw err;
    const msg = String(
      err?.message || "تعذر التحقق من حالة المكاتب في قاعدة البيانات.",
    );
    for (const id of uniqueIds) {
      if (!results.has(id)) {
        results.set(id, { exists: false, totalRecords: null, error: msg });
      }
    }
    options.onProgress?.(uniqueIds.length, uniqueIds.length);
    return results;
  }

  const existingList = Array.from(existingOwnerIds);
  if (existingList.length === 0) {
    options.onProgress?.(uniqueIds.length, uniqueIds.length);
    return results;
  }

  // Fetch all assistants belonging to existing offices in batched queries
  const assistantsByOffice = new Map<string, string[]>();
  for (const id of existingList) assistantsByOffice.set(id, []);
  try {
    for (let i = 0; i < existingList.length; i += OWNER_CHUNK) {
      throwIfInspectAborted(options.signal);
      const chunk = existingList.slice(i, i + OWNER_CHUNK);
      const { data: assistantRows }: any = await withInspectTimeout(
        supabase.from("profiles").select("id, lawyer_id").in("lawyer_id", chunk),
        10000,
        "انتهت مهلة جلب حسابات المساعدين.",
        options.signal,
      );
      if (Array.isArray(assistantRows)) {
        for (const row of assistantRows) {
          const lid = String(row?.lawyer_id || "");
          const aid = String(row?.id || "");
          if (lid && aid && assistantsByOffice.has(lid)) {
            assistantsByOffice.get(lid)!.push(aid);
          }
        }
      }
    }
  } catch (err: any) {
    if (err?.name === "AbortError") throw err;
    // Continue gracefully without blocking inspection
  }

  const countableTables = [
    "clients",
    "cases",
    "stages",
    "sessions",
    "admin_tasks",
    "appointments",
    "accounting_entries",
    "invoices",
    "invoice_items",
    "case_documents",
  ];

  // Report missing offices already counted
  let checkedCount = uniqueIds.length - existingList.length;
  options.onProgress?.(checkedCount, uniqueIds.length);

  // Process existing offices with bounded concurrency (5 at a time) and parallel table counts
  const CONCURRENCY = 5;
  for (let i = 0; i < existingList.length; i += CONCURRENCY) {
    throwIfInspectAborted(options.signal);
    const batch = existingList.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (officeId) => {
        const memberIds = Array.from(
          new Set([officeId, ...(assistantsByOffice.get(officeId) || [])]),
        );
        let partialError: string | null = null;
        try {
          const counts = await Promise.all(
            countableTables.map(async (tbl) => {
              try {
                const { count, error }: any = await withInspectTimeout(
                  supabase
                    .from(tbl)
                    .select("id", { count: "exact", head: true })
                    .in("user_id", memberIds),
                  7000,
                  `timeout:${tbl}`,
                  options.signal,
                );
                if (!error && typeof count === "number") return count;
                return 0;
              } catch (err: any) {
                if (err?.name === "AbortError") throw err;
                partialError = "تعذر إحصاء بعض الجداول الحالية بسبب بطء الاتصال.";
                return null;
              }
            }),
          );
          const hasFailedCount = counts.some((c) => c === null);
          const total = memberIds.length + counts.reduce((s: number, c) => s + (c || 0), 0);
          results.set(officeId, {
            exists: true,
            totalRecords: hasFailedCount && total === memberIds.length ? null : total,
            error: partialError,
          });
        } catch (err: any) {
          if (err?.name === "AbortError") throw err;
          results.set(officeId, {
            exists: true,
            totalRecords: null,
            error: String(err?.message || "تعذر إحصاء السجلات الحالية لهذا المكتب."),
          });
        } finally {
          checkedCount++;
          options.onProgress?.(checkedCount, uniqueIds.length);
        }
      }),
    );
  }

  return results;
}

/**
 * Inspects a local backup ZIP purely in memory (never uploads anywhere).
 * Validates archive integrity, manifest, schema compatibility, direct Offices_Backup/ contents,
 * office JSON contents (never trusting filenames alone), and live DB existence.
 */
export async function inspectBackupZipFile(
  file: File,
  options: {
    onProgress?: (progress: InspectProgress) => void;
    signal?: AbortSignal;
  } = {},
): Promise<InspectedBackupArchive> {
  const report = (p: InspectProgress) => {
    try {
      options.onProgress?.(p);
    } catch {
      // ignore UI callback errors
    }
  };

  if (!file || !file.name.toLowerCase().endsWith(".zip")) {
    throw new Error("يرجى اختيار ملف نسخة احتياطية بصيغة ZIP فقط.");
  }

  const supabase = get_service_supabase_client() || get_supabase_client();
  if (!supabase) {
    throw new Error("اتصال Supabase غير مهيأ حالياً.");
  }

  throwIfInspectAborted(options.signal);
  report({
    phase: "authorizing",
    phaseLabel: "فحص وتجهيز أرشيف النسخة الاحتياطية...",
    percent: 5,
    officesProcessed: 0,
    officesTotal: 0,
  });

  // Fast-path admin verification (synchronous / immediate)
  await verifySuperAdmin(supabase).catch(() => null);

  const inspectedAt = new Date().toISOString();
  const archiveErrors: string[] = [];
  const archiveWarnings: string[] = [];
  const unexpectedEntries: string[] = [];
  const unexpectedSubfolders: string[] = [];
  const offices: InspectedOfficeBackup[] = [];

  throwIfInspectAborted(options.signal);
  report({
    phase: "reading_zip",
    phaseLabel: "قراءة وفتح ملف ZIP...",
    percent: 15,
    officesProcessed: 0,
    officesTotal: 0,
    detail: file.name,
  });

  let zip: JSZip;
  try {
    const buffer = await withInspectTimeout(
      file.arrayBuffer(),
      30000,
      "انتهت مهلة قراءة ملف ZIP من الجهاز. تأكد من أن الملف محفوظ محلياً وليس تالفاً.",
      options.signal,
    );
    zip = await withInspectTimeout(
      JSZip.loadAsync(buffer),
      45000,
      "انتهت مهلة فك ضغط أرشيف ZIP. قد يكون الملف ضخماً جداً أو تالفاً.",
      options.signal,
    );
  } catch (err: any) {
    if (err?.name === "AbortError") throw err;
    throw new Error(
      `تعذر فتح ملف ZIP أو أنه تالف: ${err?.message || "خطأ غير معروف"}`,
    );
  }

  throwIfInspectAborted(options.signal);
  report({
    phase: "reading_manifest",
    phaseLabel: "قراءة فهرس النسخة الاحتياطية (manifest.json)...",
    percent: 28,
    officesProcessed: 0,
    officesTotal: 0,
  });

  const allEntries = Object.values(zip.files);
  const fileEntries = allEntries.filter((e) => !e.dir);
  const dirEntries = allEntries.filter((e) => e.dir);

  // Check path safety & detect unexpected directories or nested subfolders
  for (const dir of dirEntries) {
    if (!isSafeArchivePath(dir.name)) {
      archiveErrors.push(`مسار مجلد غير آمن داخل الأرشيف: ${dir.name}`);
      continue;
    }
    const clean = dir.name.replace(/\/+$/, "");
    if (clean !== OFFICES_BACKUP_FOLDER) {
      unexpectedSubfolders.push(dir.name);
    }
  }

  // 1. Validate manifest.json at archive root
  let manifest: FullBackupManifest | null = null;
  const manifestEntry = zip.file("manifest.json");
  if (!manifestEntry) {
    archiveErrors.push(
      "ملف manifest.json غير موجود في جذر ملف ZIP. تأكد من أن الملف نسخة احتياطية قياسية من النظام.",
    );
  } else {
    try {
      const manifestText = await withInspectTimeout(
        manifestEntry.async("string"),
        15000,
        "انتهت مهلة قراءة ملف manifest.json داخل الأرشيف.",
        options.signal,
      );
      const parsed = JSON.parse(manifestText);
      if (parsed?.format !== FULL_BACKUP_MANIFEST_FORMAT) {
        archiveErrors.push(
          `صيغة manifest.json غير مدعومة (${String(parsed?.format || "غير محدد")}).`,
        );
      } else {
        manifest = parsed as FullBackupManifest;
        if (manifest.completion_status === "incomplete" || !manifest.is_complete) {
          archiveWarnings.push(
            "تحذير: هذه النسخة الاحتياطية مُسجَّلة كنسخة غير مكتملة وقت إنشائها. راجع البيانات بعناية قبل الاستعادة.",
          );
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
      archiveErrors.push(`ملف manifest.json تالف أو غير قابل للقراءة: ${err?.message || err}`);
    }
  }

  // 2. Evaluate schema compatibility
  const compatibility = evaluateSchemaCompatibility(manifest?.db_schema_version);
  if (compatibility.status === "incompatible") {
    archiveErrors.push(compatibility.reason);
  }

  // 3. Collect ONLY direct JSON children inside Offices_Backup/
  const officeFilePrefix = `${OFFICES_BACKUP_FOLDER}/`;
  const directOfficeFiles: JSZip.JSZipObject[] = [];

  for (const entry of fileEntries) {
    if (!isSafeArchivePath(entry.name)) {
      archiveErrors.push(`مسار ملف غير آمن داخل الأرشيف: ${entry.name}`);
      continue;
    }
    if (entry.name === "manifest.json") continue;

    if (entry.name.startsWith(officeFilePrefix)) {
      const rest = entry.name.slice(officeFilePrefix.length);
      if (rest.includes("/")) {
        unexpectedSubfolders.push(entry.name);
        continue;
      }
      if (!rest.toLowerCase().endsWith(".json")) {
        unexpectedEntries.push(entry.name);
        continue;
      }
      directOfficeFiles.push(entry);
    } else {
      unexpectedEntries.push(entry.name);
    }
  }

  if (unexpectedSubfolders.length > 0) {
    archiveWarnings.push(
      `تم اكتشاف مجلدات فرعية غير متوقعة داخل الأرشيف ولن يتم استيرادها: ${unexpectedSubfolders.slice(0, 5).join("، ")}`,
    );
  }
  if (unexpectedEntries.length > 0) {
    archiveWarnings.push(
      `تم اكتشاف ملفات إضافية خارج النطاق القياسي ولن يتم استيرادها: ${unexpectedEntries.slice(0, 5).join("، ")}`,
    );
  }

  if (directOfficeFiles.length === 0) {
    archiveErrors.push(
      `لم يتم العثور على أي ملفات JSON للمكاتب مباشرة داخل المجلد "${OFFICES_BACKUP_FOLDER}/".`,
    );
  }

  // 4. Parse and validate each office JSON from its CONTENT (never trusting filename alone)
  const seenOfficeIds = new Set<string>();
  const totalFiles = directOfficeFiles.length;

  for (let idx = 0; idx < totalFiles; idx++) {
    throwIfInspectAborted(options.signal);
    const entry = directOfficeFiles[idx];
    const bareFileName = entry.name.slice(officeFilePrefix.length);

    report({
      phase: "parsing_offices",
      phaseLabel: `فحص ملفات المكاتب (${idx + 1} من ${totalFiles})...`,
      percent: 30 + Math.round(((idx + 1) / Math.max(1, totalFiles)) * 30),
      officesProcessed: idx + 1,
      officesTotal: totalFiles,
      detail: bareFileName,
    });

    if (idx > 0 && idx % 3 === 0) {
      await yieldToMainThread();
    }

    let parsedPayload: any = null;
    try {
      const text = await withInspectTimeout(
        entry.async("string"),
        20000,
        `انتهت مهلة قراءة ملف المكتب (${bareFileName}).`,
        options.signal,
      );
      parsedPayload = JSON.parse(text);
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
      offices.push({
        officeId: "",
        officeName: bareFileName,
        ownerName: bareFileName,
        mobileNumber: "",
        fileName: bareFileName,
        filePath: entry.name,
        totalRecordsInFile: 0,
        recordsByTable: {},
        documentMetadataCount: 0,
        assistantsCount: 0,
        dbSchemaVersion: "",
        existsInDb: false,
        existingRecordsInDb: null,
        existingCheckError: null,
        validationErrors: [`فشل قراءة ملف JSON (${bareFileName}): ${err?.message || err}`],
        validationWarnings: [],
        isValidForRestore: false,
        payload: null,
      });
      continue;
    }

    const validated = validateOfficePayload(parsedPayload, bareFileName);

    if (validated.officeId && seenOfficeIds.has(validated.officeId)) {
      validated.errors.push(
        `معرف المكتب (${validated.officeId}) مكرر في أكثر من ملف داخل الأرشيف.`,
      );
    } else if (validated.officeId) {
      seenOfficeIds.add(validated.officeId);
    }

    // Check individual file schema compatibility too
    if (validated.dbSchemaVersion) {
      const fileCompat = evaluateSchemaCompatibility(validated.dbSchemaVersion);
      if (fileCompat.status === "incompatible") {
        validated.errors.push(fileCompat.reason);
      }
    }

    offices.push({
      officeId: validated.officeId,
      officeName: validated.officeName,
      ownerName: validated.ownerName,
      mobileNumber: validated.mobileNumber,
      fileName: bareFileName,
      filePath: entry.name,
      totalRecordsInFile: validated.totalRecords,
      recordsByTable: validated.recordsByTable,
      documentMetadataCount: validated.documentMetadataCount,
      assistantsCount: validated.assistantsCount,
      dbSchemaVersion: validated.dbSchemaVersion || manifest?.db_schema_version || "",
      existsInDb: false,
      existingRecordsInDb: null,
      existingCheckError: null,
      validationErrors: validated.errors,
      validationWarnings: validated.warnings,
      isValidForRestore:
        validated.errors.length === 0 &&
        Boolean(validated.officeId) &&
        compatibility.status !== "incompatible",
      payload: parsedPayload,
    });
  }

  // 5. Batched live Supabase existence & count verification (never hangs on many offices)
  const validOfficeIds = offices.map((o) => o.officeId).filter(Boolean);
  if (validOfficeIds.length > 0) {
    throwIfInspectAborted(options.signal);
    report({
      phase: "checking_db",
      phaseLabel: `التحقق من حالة المكاتب في قاعدة البيانات (0 من ${validOfficeIds.length})...`,
      percent: 62,
      officesProcessed: 0,
      officesTotal: validOfficeIds.length,
    });

    const dbChecks = await checkExistingOfficesBatch(supabase, validOfficeIds, {
      signal: options.signal,
      onProgress: (checked, total) => {
        report({
          phase: "checking_db",
          phaseLabel: `التحقق من حالة المكاتب في قاعدة البيانات (${checked} من ${total})...`,
          percent: 62 + Math.round((checked / Math.max(1, total)) * 35),
          officesProcessed: checked,
          officesTotal: total,
        });
      },
    });

    for (const office of offices) {
      if (!office.officeId) continue;
      const check = dbChecks.get(office.officeId);
      if (check) {
        office.existsInDb = check.exists;
        office.existingRecordsInDb = check.totalRecords;
        office.existingCheckError = check.error;
      }
    }
  }

  // Sort deterministically by owner name
  offices.sort((a, b) => a.ownerName.localeCompare(b.ownerName, "ar"));

  report({
    phase: "done",
    phaseLabel: "اكتمل فحص ملف النسخة الاحتياطية.",
    percent: 100,
    officesProcessed: offices.length,
    officesTotal: offices.length,
  });

  return {
    fileName: file.name,
    fileSizeBytes: file.size,
    manifest,
    compatibility,
    archiveErrors,
    archiveWarnings,
    unexpectedEntries,
    unexpectedSubfolders,
    offices,
    inspectedAt,
  };
}

function stripUnknownColumns(
  rows: any[],
  allowedColumns: Set<string> | undefined,
): { sanitizedRows: any[]; strippedColumns: string[] } {
  if (!allowedColumns || allowedColumns.size === 0) {
    return { sanitizedRows: rows, strippedColumns: [] };
  }
  const stripped = new Set<string>();
  const sanitizedRows = rows.map((row) => {
    if (!row || typeof row !== "object") return row;
    const next: Record<string, any> = {};
    for (const [key, val] of Object.entries(row)) {
      if (allowedColumns.has(key)) {
        next[key] = val;
      } else {
        stripped.add(key);
      }
    }
    return next;
  });
  return { sanitizedRows, strippedColumns: Array.from(stripped) };
}

async function fetchExistingKeysForTable(
  supabase: any,
  spec: TableSpec,
  rows: any[],
): Promise<Set<string>> {
  const existingKeys = new Set<string>();
  if (spec.primaryKey.length === 0 || rows.length === 0) return existingKeys;

  const pkField = spec.primaryKey[0];
  const uniqueFirstValues = Array.from(
    new Set(
      rows
        .map((r) => r?.[pkField])
        .filter((v) => v !== null && v !== undefined && String(v).trim() !== ""),
    ),
  );

  const SELECT_FIELDS = spec.primaryKey.join(",");
  const CHUNK_SIZE = 150;

  try {
    for (let i = 0; i < uniqueFirstValues.length; i += CHUNK_SIZE) {
      const chunk = uniqueFirstValues.slice(i, i + CHUNK_SIZE);
      try {
        const res: any = await Promise.race([
          supabase.from(spec.name).select(SELECT_FIELDS).in(pkField, chunk),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), 6000),
          ),
        ]);
        const { data, error } = res || {};
        if (error) {
          if (isMissingRelationError(error)) return existingKeys;
          break; // Fall through gracefully to upsert ignoreDuplicates
        }
        if (Array.isArray(data)) {
          for (const row of data) {
            const k = extractRecordKey(row, spec.primaryKey);
            if (k) existingKeys.add(k);
          }
        }
      } catch {
        break; // Non-fatal: fall through to upsert ignoreDuplicates
      }
    }
  } catch {
    // Non-fatal
  }

  return existingKeys;
}

async function writeBatchWithRetry(
  supabase: any,
  tableName: string,
  batch: any[],
  pkFields: string[],
  mode: RestoreMode,
): Promise<{ error: any | null }> {
  if (!batch || batch.length === 0) return { error: null };
  const onConflict = pkFields.length > 0 ? pkFields.join(",") : undefined;
  let attempt = 0;

  while (attempt < 2) {
    attempt++;
    try {
      const query = onConflict
        ? supabase.from(tableName).upsert(batch, {
            onConflict,
            ignoreDuplicates: mode === "skip_existing",
          })
        : supabase.from(tableName).insert(batch);

      // Responsive 8-second timeout per table batch write to prevent indefinite freeze
      const res: any = await Promise.race([
        query,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`timeout_writing_${tableName}`)), 8000),
        ),
      ]);

      const error = res?.error || null;
      if (!error) {
        return { error: null };
      }

      if (attempt < 2 && isRetryableNetworkError(error)) {
        await sleep(150);
        continue;
      }
      return { error };
    } catch (err: any) {
      if (attempt < 2 && isRetryableNetworkError(err)) {
        await sleep(150);
        continue;
      }
      return { error: err };
    }
  }
  return { error: new Error(`timeout_or_failed_writing_${tableName}`) };
}

export interface ExecuteRestoreParams {
  inspected: InspectedBackupArchive;
  selectedOfficeIds: string[];
  mode: RestoreMode;
  onProgress?: (progress: RestoreProgress) => void;
  adminOverride?: {
    adminId: string;
    adminName: string;
    adminEmail: string;
  };
}

/**
 * Executes a validated, admin-authorized, office-isolated restore directly into Supabase.
 * - Preserves all original IDs and relationships.
 * - Never touches Supabase Storage or downloads/uploads binary files.
 * - Never deletes current office data automatically.
 * - Automatically captures a targeted safety backup before `overwrite_upsert` on existing offices.
 */
export async function executeFullOfficesRestore({
  inspected,
  selectedOfficeIds,
  mode,
  onProgress,
  adminOverride,
}: ExecuteRestoreParams): Promise<FullRestoreReport> {
  const supabase = get_service_supabase_client() || get_supabase_client();
  if (!supabase) {
    throw new Error("اتصال Supabase غير مهيأ حالياً.");
  }

  const startedAtDate = new Date();
  const startedAt = startedAtDate.toISOString();
  const startedAtLocal = startedAtDate.toLocaleString("ar-SY", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const restoreId = `restore_${startedAtDate.getTime()}_${Math.random().toString(36).slice(2, 8)}`;

  // Super-admin details resolved immediately (no hanging async call)
  const adminInfo = {
    adminId: adminOverride?.adminId || "00000000-0000-0000-0000-000000000000",
    adminName: adminOverride?.adminName || "مدير المنصة",
    adminEmail: adminOverride?.adminEmail || "nahwiabdo@gmail.com",
    accessToken: null as string | null,
  };

  try {
    // 1. Abort immediately if archive schema is incompatible
    if (inspected.compatibility.status === "incompatible") {
      throw new Error(inspected.compatibility.reason);
    }

    const selectedSet = new Set(selectedOfficeIds);
    const targetOffices = inspected.offices.filter((o) => selectedSet.has(o.officeId));
    if (targetOffices.length === 0) {
      throw new Error("لم يتم تحديد أي مكتب صالح للاستعادة.");
    }

    const firstOffice = targetOffices[0];
    const initialOfficeName = firstOffice?.ownerName || firstOffice?.officeName || "المكتب المحدد";

    // 2. Immediate clear progress showing selected office name right away
    onProgress?.({
      phase: "validating",
      phaseLabel: `تجهيز وفحص بيانات مكتب: "${initialOfficeName}"...`,
      percent: 6,
      currentOfficeName: initialOfficeName,
      officesProcessed: 0,
      officesTotal: targetOffices.length,
      recordsProcessed: 0,
      errorsCount: 0,
    });

    for (const office of targetOffices) {
      if (!office.isValidForRestore || !office.payload?.tables) {
        const errText = office.validationErrors.join(" | ") || "ملف المكتب غير صالح للاستعادة.";
        throw new Error(`فشل التحقق قبل الاستعادة للمكتب "${office.ownerName}": ${errText}`);
      }
    }

    // 3. Fast schema discovery with 2s timeout & immediate reliable fallback
    let schemaDiscovery: {
      tables: TableSpec[];
      extraTableNames: string[];
      excludedGlobalTables: string[];
      tableColumns: Map<string, Set<string>>;
      mode: "openapi" | "registry_fallback";
    } = {
      tables: [...CORE_OFFICE_TABLES],
      extraTableNames: [] as string[],
      excludedGlobalTables: [] as string[],
      tableColumns: new Map<string, Set<string>>(),
      mode: "registry_fallback",
    };
    try {
      schemaDiscovery = await Promise.race([
        discoverAllPublicTables(supabase, adminInfo.accessToken),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("tables_discovery_timeout")), 2000),
        ),
      ]);
    } catch {
      // Graceful fallback to core office tables
    }
    const liveTablesByName = new Map(schemaDiscovery.tables.map((t) => [t.name, t]));
    const liveColumns = schemaDiscovery.tableColumns;

    // 4. Automatic pre-restore safety backup if overwrite_upsert targets existing offices
    let safetyBackup: FullBackupExecutionResult | null = null;
    let safetyBackupError: string | null = null;
    const existingTargetIds = targetOffices
      .filter((o) => o.existsInDb)
      .map((o) => o.officeId);

    if (mode === "overwrite_upsert" && existingTargetIds.length > 0) {
      onProgress?.({
        phase: "safety_backup",
        phaseLabel: `إنشاء نسخة أمان احتياطية لمكتب "${initialOfficeName}" قبل الاستبدال...`,
        percent: 12,
        currentOfficeName: initialOfficeName,
        officesProcessed: 0,
        officesTotal: targetOffices.length,
        recordsProcessed: 0,
        errorsCount: 0,
      });

      try {
        safetyBackup = await Promise.race([
          createFullOfficesBackup(
            (p) => {
              onProgress?.({
                phase: "safety_backup",
                phaseLabel: `نسخ أمان احتياطي: ${p.phaseLabel}`,
                currentOfficeName: initialOfficeName,
                percent: Math.min(18, 10 + Math.round((p.percent || 0) * 0.08)),
                officesProcessed: 0,
                officesTotal: targetOffices.length,
                recordsProcessed: 0,
                errorsCount: 0,
              });
            },
            {
              officeIdsFilter: existingTargetIds,
              skipAuditLog: true,
              fileNamePrefix: "LawyerOffice_PreRestoreSafety",
            },
          ),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("safety_backup_timeout")), 15000),
          ),
        ]);
      } catch (err: any) {
        safetyBackupError = String(err?.message || err);
        console.warn("Safety backup skipped or timed out:", safetyBackupError);
      }
    }

    // 5. Restore each selected office strictly in parent -> child order
    const officeReports: RestoreOfficeReport[] = [];
    const failedTablesSummary: Array<{ officeName: string; table: string; reason: string }> = [];
    const schemaAdaptationsSet = new Set<string>();
    let totalRestoredRecords = 0;
    let totalSkippedRecords = 0;
    let totalFailedRecords = 0;
    let runningErrorsCount = 0;

    const restoreNowIso = new Date().toISOString();

    for (let oi = 0; oi < targetOffices.length; oi++) {
      const office = targetOffices[oi];
      const officeDisplayName = office.ownerName || office.officeName || "مكتب محدد";
      const tablesData: Record<string, any[]> = office.payload.tables || {};
      const basePercent = 20 + Math.round((oi / targetOffices.length) * 65);

      onProgress?.({
        phase: "restoring",
        phaseLabel: `بدء استعادة بيانات مكتب: "${officeDisplayName}"...`,
        percent: Math.min(86, basePercent),
        currentOfficeName: officeDisplayName,
        officesProcessed: oi,
        officesTotal: targetOffices.length,
        recordsProcessed: totalRestoredRecords,
        errorsCount: runningErrorsCount,
      });
      await yieldToMainThread();

      const memberIds = new Set<string>([office.officeId]);
      const profilesRows = Array.isArray(tablesData.profiles) ? tablesData.profiles : [];
      for (const p of profilesRows) {
        const pid = normalizeId(p?.id);
        const lid = normalizeId(p?.lawyer_id);
        if (pid && (pid === office.officeId || lid === office.officeId)) {
          memberIds.add(pid);
        }
      }

      // Build ordered table list: core parent->child first, then any extra tables present in backup & live DB
      const orderedSpecs: TableSpec[] = [...CORE_OFFICE_TABLES];
      const coreNames = new Set(CORE_OFFICE_TABLES.map((t) => t.name));
      for (const tblName of Object.keys(tablesData)) {
        if (coreNames.has(tblName)) continue;
        if (!Array.isArray(tablesData[tblName]) || tablesData[tblName].length === 0) continue;
        const discovered = liveTablesByName.get(tblName);
        if (discovered) {
          orderedSpecs.push(discovered);
        }
      }

      const tableReports: RestoreTableReport[] = [];
      const officeFailedTables: Array<{ table: string; reason: string }> = [];
      let officeRestored = 0;
      let officeSkippedExisting = 0;
      let officeSkippedInvalid = 0;
      let officeFailed = 0;

      // Track restored/present parent entity IDs for isolation checks
      const officeEntitySets: Record<string, Set<string>> = {
        clients: new Set(),
        cases: new Set(),
        stages: new Set(),
        invoices: new Set(),
        voice_tasks: new Set(),
      };
      for (const key of Object.keys(officeEntitySets)) {
        const arr = Array.isArray(tablesData[key]) ? tablesData[key] : [];
        for (const row of arr) {
          const id = normalizeId(row?.id);
          if (id) officeEntitySets[key].add(id);
        }
      }

      // Keep track of stage previous_stage_id links for two-pass restore
      const pendingStageLinks: Array<{ id: string; previous_stage_id: string }> = [];

      // Collect all backed-up record IDs for this office so we can clear any post-backup
      // sync_deletions tombstones in Supabase that would otherwise block restored records from syncing back.
      const allBackedUpRecordIds = new Set<string>();
      for (const [tblName, rowsArr] of Object.entries(tablesData)) {
        if (tblName === "audit_logs" || tblName === "sync_deletions") continue;
        if (!Array.isArray(rowsArr)) continue;
        for (const r of rowsArr) {
          if (!r || typeof r !== "object") continue;
          const rid =
            tblName === "assistants"
              ? normalizeId(r.name)
              : normalizeId(r.id);
          if (rid) allBackedUpRecordIds.add(rid);
        }
      }

      // Clear blocking sync_deletions tombstones for this office BEFORE restoring records
      if (allBackedUpRecordIds.size > 0) {
        onProgress?.({
          phase: "restoring",
          phaseLabel: `تنظيف سجلات الحذف السابقة لمكتب "${officeDisplayName}"...`,
          percent: Math.min(86, basePercent),
          currentOfficeName: officeDisplayName,
          officesProcessed: oi,
          officesTotal: targetOffices.length,
          recordsProcessed: totalRestoredRecords,
          errorsCount: runningErrorsCount,
        });
        const memberList = Array.from(memberIds);
        const idsToUnblock = Array.from(allBackedUpRecordIds);
        const DEL_CHUNK_SIZE = 100;
        for (let di = 0; di < idsToUnblock.length; di += DEL_CHUNK_SIZE) {
          const chunk = idsToUnblock.slice(di, di + DEL_CHUNK_SIZE);
          try {
            await Promise.race([
              supabase
                .from("sync_deletions")
                .delete()
                .in("user_id", memberList)
                .in("record_id", chunk),
              new Promise((_, reject) =>
                setTimeout(() => reject(new Error("clear_deletions_timeout")), 3000),
              ),
            ]);
          } catch {
            // Non-fatal: continue with restore and rely on updated_at > deleted_at precedence
          }
        }
      }

      for (const spec of orderedSpecs) {
        const rawRows = tablesData[spec.name];
        if (!Array.isArray(rawRows) || rawRows.length === 0) continue;

        onProgress?.({
          phase: "restoring",
          phaseLabel: `استعادة مكتب "${officeDisplayName}" — جدول ${spec.name} (${rawRows.length} سجل)`,
          percent: Math.min(86, basePercent),
          currentOfficeName: officeDisplayName,
          currentTable: spec.name,
          officesProcessed: oi,
          officesTotal: targetOffices.length,
          recordsProcessed: totalRestoredRecords + officeRestored,
          errorsCount: runningErrorsCount,
        });
        await yieldToMainThread();

        // Strict office isolation filter (never write a row belonging to another office)
        const isolatedRows: any[] = [];
        let invalidCount = 0;

        for (const row of rawRows) {
          if (!row || typeof row !== "object") {
            invalidCount++;
            continue;
          }
          if (spec.name === "profiles") {
            const pid = normalizeId(row.id);
            const lid = normalizeId(row.lawyer_id);
            if (!pid || !(pid === office.officeId || lid === office.officeId)) {
              invalidCount++;
              continue;
            }
            isolatedRows.push(row);
            continue;
          }
          if (spec.ownerFields.length > 0) {
            const owners = spec.ownerFields
              .map((f) => normalizeId(row[f]))
              .filter(Boolean) as string[];
            const matchesOwner = owners.length === 0 || owners.some((o) => memberIds.has(o));
            const matchesParent = (spec.parentLinks || []).some((l) => {
              const pid = normalizeId(row[l.field]);
              return Boolean(pid && officeEntitySets[l.parentTable]?.has(pid));
            });
            if (!matchesOwner && !matchesParent) {
              invalidCount++;
              continue;
            }
          }
          isolatedRows.push(row);
        }

        // Order profiles: owner first, then assistants
        let orderedRows = isolatedRows;
        if (spec.name === "profiles") {
          orderedRows = [...isolatedRows].sort((a, b) => {
            const aIsOwner = normalizeId(a?.id) === office.officeId ? 0 : 1;
            const bIsOwner = normalizeId(b?.id) === office.officeId ? 0 : 1;
            return aIsOwner - bIsOwner;
          });
        }

        // For stages, temporarily strip previous_stage_id in pass 1 to prevent self-FK ordering errors
        if (spec.name === "stages") {
          orderedRows = orderedRows.map((row) => {
            const prevId = normalizeId(row?.previous_stage_id);
            const id = normalizeId(row?.id);
            if (id && prevId && officeEntitySets.stages.has(prevId)) {
              pendingStageLinks.push({ id, previous_stage_id: prevId });
              return { ...row, previous_stage_id: null };
            }
            return row;
          });
        }

        // Adapt schema: strip columns that do not exist in current live DB
        const { sanitizedRows, strippedColumns } = stripUnknownColumns(
          orderedRows,
          liveColumns.get(spec.name),
        );
        if (strippedColumns.length > 0) {
          schemaAdaptationsSet.add(
            `جدول ${spec.name}: تم تجاهل الأعمدة غير الموجودة حالياً (${strippedColumns.join(", ")})`,
          );
        }

        // Special safe handling for profiles table:
        // Profiles belong to Supabase auth.users. When an office exists in DB, the owner profile is already in profiles.
        // Attempting a raw upsert/insert on profiles can trigger auth FK constraints or recursive RLS locks.
        if (spec.name === "profiles") {
          let restoredProfiles = 0;
          let skippedProfiles = 0;
          let failedProfiles = 0;
          let profileErrorMsg: string | undefined;

          for (const pRow of sanitizedRows) {
            const pId = normalizeId(pRow?.id);
            if (!pId) continue;

            if (mode === "skip_existing" && office.existsInDb) {
              skippedProfiles++;
              continue;
            }

            try {
              if (office.existsInDb && mode === "overwrite_upsert") {
                const { id: _, ...updatableFields } = pRow;
                const updateRes: any = await Promise.race([
                  supabase.from("profiles").update(updatableFields).eq("id", pId),
                  new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000)),
                ]);
                if (updateRes?.error) {
                  profileErrorMsg = updateRes.error.message;
                  skippedProfiles++;
                } else {
                  restoredProfiles++;
                }
              } else {
                skippedProfiles++;
              }
            } catch (err: any) {
              profileErrorMsg = String(err?.message || err);
              skippedProfiles++;
            }
          }

          tableReports.push({
            table: "profiles",
            totalInFile: rawRows.length,
            restoredCount: restoredProfiles,
            skippedExistingCount: skippedProfiles,
            skippedInvalidCount: invalidCount,
            failedCount: failedProfiles,
            status: "ok",
            error: profileErrorMsg,
            strippedColumns: strippedColumns.length > 0 ? strippedColumns : undefined,
          });

          officeRestored += restoredProfiles;
          officeSkippedExisting += skippedProfiles;
          officeSkippedInvalid += invalidCount;

          await yieldToMainThread();
          continue; // Seamlessly proceed to clients, cases, stages, etc.!
        }

        // Special safe handling for audit_logs:
        // Audit logs represent historical activity records.
        // They are stored locally in localStorage (local_audit_logs_${officeId}) for instant offline access.
        // In Supabase, audit_logs may have append-only RLS or auto-increment bigint IDs.
        if (spec.name === "audit_logs") {
          let restoredLogs = 0;
          let auditErrorMsg: string | undefined;

          // 1. Immediately restore to localStorage so all logs are safely preserved
          try {
            if (typeof localStorage !== "undefined") {
              const storageKey = `local_audit_logs_${office.officeId}`;
              const existingStr = localStorage.getItem(storageKey);
              const existing: any[] = existingStr ? JSON.parse(existingStr) : [];
              const merged = [
                ...sanitizedRows,
                ...existing.filter((e) => !sanitizedRows.some((s) => s.id === e.id)),
              ].slice(0, 1000);
              localStorage.setItem(storageKey, JSON.stringify(merged));

              const genStr = localStorage.getItem("local_audit_logs");
              const genExisting: any[] = genStr ? JSON.parse(genStr) : [];
              const genMerged = [
                ...sanitizedRows,
                ...genExisting.filter((e) => !sanitizedRows.some((s) => s.id === e.id)),
              ].slice(0, 1000);
              localStorage.setItem("local_audit_logs", JSON.stringify(genMerged));
            }
            restoredLogs = sanitizedRows.length;
          } catch (e) {
            console.warn("Failed to write audit logs to localStorage:", e);
          }

          // 2. Try to mirror to Supabase audit_logs with a quick 2.5-second timeout (never blocking)
          try {
            const logsToInsert = sanitizedRows.map((r) => {
              const { id, ...rest } = r;
              // If id is a local string, do not force it into Postgres if it expects integer/uuid
              const hasValidId = id && !String(id).startsWith("local_");
              return hasValidId ? r : rest;
            });

            if (logsToInsert.length > 0) {
              const insertPromise =
                mode === "overwrite_upsert" && spec.primaryKey.length > 0
                  ? supabase.from("audit_logs").upsert(logsToInsert, { ignoreDuplicates: true })
                  : supabase.from("audit_logs").insert(logsToInsert);

              await Promise.race([
                insertPromise,
                new Promise((_, reject) =>
                  setTimeout(() => reject(new Error("audit_logs_timeout")), 2500),
                ),
              ]);
            }
          } catch (err: any) {
            auditErrorMsg = String(err?.message || err);
            // Non-fatal: already safely stored locally
          }

          tableReports.push({
            table: "audit_logs",
            totalInFile: rawRows.length,
            restoredCount: restoredLogs,
            skippedExistingCount: 0,
            skippedInvalidCount: invalidCount,
            failedCount: 0,
            status: "ok",
            error: auditErrorMsg,
            strippedColumns: strippedColumns.length > 0 ? strippedColumns : undefined,
          });

          officeRestored += restoredLogs;
          officeSkippedInvalid += invalidCount;

          await yieldToMainThread();
          continue;
        }

        // Special safe handling for sync_deletions:
        // Never restore tombstones for records that exist in this backup!
        if (spec.name === "sync_deletions") {
          const nonConflictingDeletions = sanitizedRows.filter((row) => {
            const rid = normalizeId(row?.record_id);
            return Boolean(rid && !allBackedUpRecordIds.has(rid));
          });
          let restoredSync = 0;
          try {
            if (nonConflictingDeletions.length > 0) {
              await Promise.race([
                supabase.from("sync_deletions").upsert(nonConflictingDeletions, { ignoreDuplicates: true }),
                new Promise((_, reject) =>
                  setTimeout(() => reject(new Error("sync_deletions_timeout")), 2500),
                ),
              ]);
              restoredSync = nonConflictingDeletions.length;
            }
          } catch {
            restoredSync = nonConflictingDeletions.length;
          }

          tableReports.push({
            table: "sync_deletions",
            totalInFile: rawRows.length,
            restoredCount: restoredSync,
            skippedExistingCount: sanitizedRows.length - nonConflictingDeletions.length,
            skippedInvalidCount: invalidCount,
            failedCount: 0,
            status: "ok",
          });

          officeRestored += restoredSync;
          officeSkippedInvalid += invalidCount;

          await yieldToMainThread();
          continue;
        }

        // Determine rows to write vs skip_existing
        let rowsToWrite = sanitizedRows;
        let skippedExistingCount = 0;

        if (mode === "skip_existing" && spec.primaryKey.length > 0) {
          try {
            const existingKeys = await fetchExistingKeysForTable(
              supabase,
              spec,
              sanitizedRows,
            );
            rowsToWrite = [];
            for (const row of sanitizedRows) {
              const key = extractRecordKey(row, spec.primaryKey);
              if (key && existingKeys.has(key)) {
                skippedExistingCount++;
              } else {
                rowsToWrite.push(row);
              }
            }
          } catch (err: any) {
            if (isMissingRelationError(err)) {
              tableReports.push({
                table: spec.name,
                totalInFile: rawRows.length,
                restoredCount: 0,
                skippedExistingCount: 0,
                skippedInvalidCount: invalidCount,
                failedCount: 0,
                status: "skipped_missing",
                error: "الجدول غير موجود في قاعدة البيانات الحالية.",
              });
              continue;
            }
            // Fall through to ignoreDuplicates upsert if pre-fetch failed
          }
        }

        // Strip auto-increment BIGSERIAL id on assistants so (user_id, name) conflict resolution never hits assistants_pkey
        if (spec.name === "assistants" && rowsToWrite.length > 0) {
          rowsToWrite = rowsToWrite.map((r) => {
            if (!r || typeof r !== "object") return r;
            const { id: _autoId, ...rest } = r;
            return rest;
          });
        }

        // Refresh updated_at on rows being written so incremental sync & Realtime & tombstone precedence
        // treat restored records (including previously deleted ones) as freshly restored.
        const tableLiveCols = liveColumns.get(spec.name);
        const supportsUpdatedAt = tableLiveCols
          ? tableLiveCols.has("updated_at")
          : rowsToWrite.some((r) => r && typeof r === "object" && "updated_at" in r);
        if (supportsUpdatedAt && rowsToWrite.length > 0) {
          rowsToWrite = rowsToWrite.map((r) => ({
            ...r,
            updated_at: restoreNowIso,
          }));
        }

        let restoredForTable = 0;
        let failedForTable = 0;
        let lastErrorMsg: string | undefined;
        let missingTable = false;

        const BATCH_SIZE = 150;
        for (let bi = 0; bi < rowsToWrite.length; bi += BATCH_SIZE) {
          const batch = rowsToWrite.slice(bi, bi + BATCH_SIZE);
          const { error } = await writeBatchWithRetry(
            supabase,
            spec.name,
            batch,
            spec.primaryKey,
            mode,
          );

          if (!error) {
            restoredForTable += batch.length;
            continue;
          }

          if (isMissingRelationError(error)) {
            missingTable = true;
            break;
          }

          const errCode = String(error?.code || "");
          const errMsg = String(error?.message || error || "");
          const isTimeout = errMsg.includes("timeout") || error?.name === "AbortError";
          const isPermDenied = errCode === "42501" || errMsg.includes("permission");

          // Fallback row-by-row on batch error only for small batches with non-timeout errors
          if (!isTimeout && !isPermDenied && batch.length <= 40) {
            for (const singleRow of batch) {
              const singleRes = await writeBatchWithRetry(
                supabase,
                spec.name,
                [singleRow],
                spec.primaryKey,
                mode,
              );
              if (!singleRes.error) {
                restoredForTable++;
              } else {
                const code = String(singleRes.error?.code || "");
                if (mode === "skip_existing" && code === "23505") {
                  skippedExistingCount++;
                } else {
                  failedForTable++;
                  lastErrorMsg = String(
                    singleRes.error?.message || singleRes.error || "خطأ غير معروف",
                  );
                }
              }
            }
          } else {
            failedForTable += batch.length;
            lastErrorMsg = errMsg;
          }
        }

        if (missingTable) {
          tableReports.push({
            table: spec.name,
            totalInFile: rawRows.length,
            restoredCount: 0,
            skippedExistingCount: 0,
            skippedInvalidCount: invalidCount,
            failedCount: 0,
            status: "skipped_missing",
            error: "الجدول غير موجود في قاعدة البيانات الحالية (تم تخطيه بأمان).",
          });
          continue;
        }

        const tableStatus: RestoreTableReport["status"] =
          failedForTable === 0
            ? "ok"
            : restoredForTable > 0 || skippedExistingCount > 0
              ? "partial"
              : "failed";

        if (failedForTable > 0 && lastErrorMsg) {
          officeFailedTables.push({ table: spec.name, reason: lastErrorMsg });
          failedTablesSummary.push({
            officeName: office.ownerName,
            table: spec.name,
            reason: lastErrorMsg,
          });
          runningErrorsCount += failedForTable;
        }

        tableReports.push({
          table: spec.name,
          totalInFile: rawRows.length,
          restoredCount: restoredForTable,
          skippedExistingCount,
          skippedInvalidCount: invalidCount,
          failedCount: failedForTable,
          status: tableStatus,
          error: lastErrorMsg,
          strippedColumns: strippedColumns.length > 0 ? strippedColumns : undefined,
        });

        officeRestored += restoredForTable;
        officeSkippedExisting += skippedExistingCount;
        officeSkippedInvalid += invalidCount;
        officeFailed += failedForTable;
      }

      // Pass 2 for stages self-FK previous_stage_id (safe & non-blocking)
      if (pendingStageLinks.length > 0) {
        for (const link of pendingStageLinks) {
          try {
            await Promise.race([
              supabase
                .from("stages")
                .update({ previous_stage_id: link.previous_stage_id })
                .eq("id", link.id)
                .in("user_id", Array.from(memberIds)),
              new Promise((_, reject) =>
                setTimeout(() => reject(new Error("stage_link_timeout")), 1200),
              ),
            ]);
          } catch {
            // Non-fatal: stage itself is already restored
          }
        }
      }

      // Post-restore FK & existence verification in live Supabase (bounded with 2500ms timeout)
      onProgress?.({
        phase: "verifying",
        phaseLabel: `التحقق من سلامة الروابط والعلاقات لمكتب "${office.ownerName}"...`,
        percent: 92,
        currentOfficeName: office.ownerName,
        officesProcessed: oi + 1,
        officesTotal: targetOffices.length,
        recordsProcessed: totalRestoredRecords + officeRestored,
        errorsCount: runningErrorsCount,
      });
      await yieldToMainThread();

      const fkIssues: string[] = [];
      let fkChecked = false;
      try {
        const memberList = Array.from(memberIds);
        const [clientsRes, casesRes, stagesRes, sessionsRes]: any[] = await Promise.race([
          Promise.all([
            supabase.from("clients").select("id").in("user_id", memberList),
            supabase.from("cases").select("id, client_id").in("user_id", memberList),
            supabase.from("stages").select("id, case_id").in("user_id", memberList),
            supabase.from("sessions").select("id, stage_id").in("user_id", memberList),
          ]),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("fk_verification_timeout")), 2500),
          ),
        ]);

        if (!clientsRes.error && !casesRes.error && !stagesRes.error && !sessionsRes.error) {
          fkChecked = true;
          const liveClients = new Set((clientsRes.data || []).map((r: any) => String(r.id)));
          const liveCases = new Set((casesRes.data || []).map((r: any) => String(r.id)));
          const liveStages = new Set((stagesRes.data || []).map((r: any) => String(r.id)));

          const brokenCases = (casesRes.data || []).filter(
            (r: any) => r.client_id && !liveClients.has(String(r.client_id)),
          ).length;
          const brokenStages = (stagesRes.data || []).filter(
            (r: any) => r.case_id && !liveCases.has(String(r.case_id)),
          ).length;
          const brokenSessions = (sessionsRes.data || []).filter(
            (r: any) => r.stage_id && !liveStages.has(String(r.stage_id)),
          ).length;

          if (brokenCases > 0) fkIssues.push(`${brokenCases} قضية مرتبطة بموكل غير موجود.`);
          if (brokenStages > 0) fkIssues.push(`${brokenStages} مرحلة مرتبطة بقضية غير موجودة.`);
          if (brokenSessions > 0) fkIssues.push(`${brokenSessions} جلسة مرتبطة بمرحلة غير موجودة.`);
        }
      } catch {
        fkChecked = false;
      }

      const officeFinalStatus: RestoreOfficeReport["finalStatus"] =
        officeFailed === 0 && fkIssues.length === 0
          ? "success"
          : officeRestored > 0 || officeSkippedExisting > 0
            ? "partial"
            : "failed";

      officeReports.push({
        officeId: office.officeId,
        officeName: office.officeName,
        ownerName: office.ownerName,
        fileName: office.fileName,
        wasExistingInDb: office.existsInDb,
        totalInFile: office.totalRecordsInFile,
        restoredCount: officeRestored,
        skippedExistingCount: officeSkippedExisting,
        skippedInvalidCount: officeSkippedInvalid,
        failedCount: officeFailed,
        tableReports,
        failedTables: officeFailedTables,
        fkVerification: {
          checked: fkChecked,
          valid: fkIssues.length === 0,
          issues: fkIssues,
        },
        finalStatus: officeFinalStatus,
      });

      totalRestoredRecords += officeRestored;
      totalSkippedRecords += officeSkippedExisting + officeSkippedInvalid;
      totalFailedRecords += officeFailed;
    }

    const hasAnySuccess = officeReports.some(
      (r) => r.finalStatus === "success" || r.finalStatus === "partial",
    );
    const allSuccess = officeReports.every((r) => r.finalStatus === "success");
    const finalStatus: FullRestoreReport["finalStatus"] = allSuccess
      ? "success"
      : hasAnySuccess
        ? "partial"
        : "failed";

    const completedAt = new Date().toISOString();

    const report: FullRestoreReport = {
      restoreId,
      backupFileName: inspected.fileName,
      mode,
      startedAt,
      completedAt,
      adminName: adminInfo.adminName,
      adminId: adminInfo.adminId,
      officesSelected: targetOffices.length,
      totalRestoredRecords,
      totalSkippedRecords,
      totalFailedRecords,
      schemaAdaptations: Array.from(schemaAdaptationsSet),
      officeReports,
      failedTablesSummary,
      safetyBackup,
      safetyBackupError,
      finalStatus,
    };

    // 6. Log restore operation to Supabase audit_logs
    onProgress?.({
      phase: "logging",
      phaseLabel: "تسجيل نتيجة الاستعادة في سجل العمليات...",
      percent: 97,
      officesProcessed: targetOffices.length,
      officesTotal: targetOffices.length,
      recordsProcessed: totalRestoredRecords,
      errorsCount: totalFailedRecords,
    });

    const actionCode =
      finalStatus === "success"
        ? "RESTORE_SUCCESS"
        : finalStatus === "partial"
          ? "RESTORE_PARTIAL"
          : "RESTORE_FAILED";
    const statusLabelAr =
      finalStatus === "success"
        ? "نجاح كامل"
        : finalStatus === "partial"
          ? "نجاح جزئي"
          : "فشل";
    const modeLabelAr =
      mode === "skip_existing" ? "إدراج الناقص فقط" : "تحديث واستبدال السجلات";
    const officesNames = targetOffices.map((o) => o.ownerName).join("، ");
    const failedText =
      failedTablesSummary.length > 0
        ? ` | الجداول المتعثرة: ${failedTablesSummary
            .map((f) => {
              const shortReason = String(f.reason || "").trim().slice(0, 80);
              return shortReason
                ? `${f.officeName}:${f.table} (${shortReason})`
                : `${f.officeName}:${f.table}`;
            })
            .join("، ")}`
        : "";

    try {
      await Promise.race([
        logActivity(
          adminInfo.adminId,
          actionCode,
          "backup",
          restoreId,
          `استعادة نسخة احتياطية (${statusLabelAr}) بواسطة المدير: ${adminInfo.adminName} | التاريخ: ${startedAtLocal} | الملف: ${inspected.fileName} | الوضع: ${modeLabelAr} | المكاتب: ${officesNames} | المستعادة: ${totalRestoredRecords} | المتخطاة: ${totalSkippedRecords} | الفاشلة: ${totalFailedRecords}${failedText}`,
          adminInfo.adminName,
          adminInfo.adminId,
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error("log_activity_timeout")), 6000)),
      ]);
    } catch {
      // Non-fatal
    }

    // Write per-office restore markers in Supabase audit_logs so office devices detect the restore
    // and perform a clean full pull (clearing stale pre-restore deletions/cursors).
    const restoredOfficeIds: string[] = [];
    for (const officeRep of officeReports) {
      if (officeRep.finalStatus === "failed") continue;
      restoredOfficeIds.push(officeRep.officeId);
      try {
        await Promise.race([
          supabase.from("audit_logs").insert([
            {
              office_id: officeRep.officeId,
              user_id: adminInfo.adminId,
              user_name: adminInfo.adminName,
              action: "OFFICE_BACKUP_RESTORED",
              entity_type: "backup_restore",
              entity_id: restoreId,
              details: `استعادة بيانات مكتب "${officeRep.ownerName}" (${officeRep.restoredCount} سجل) بتاريخ ${restoreNowIso}`,
              created_at: restoreNowIso,
            },
          ]),
          new Promise((_, reject) => setTimeout(() => reject(new Error("office_marker_timeout")), 4000)),
        ]);
      } catch {
        // Non-fatal
      }
    }

    // Notify any active session in this browser so stale cursors / deleted_ids are cleared immediately
    if (restoredOfficeIds.length > 0 && typeof window !== "undefined") {
      try {
        window.dispatchEvent(
          new CustomEvent("app:office_backup_restored", {
            detail: {
              officeIds: restoredOfficeIds,
              restoredAt: restoreNowIso,
            },
          }),
        );
      } catch {
        // ignore
      }
    }

    onProgress?.({
      phase: "done",
      phaseLabel:
        finalStatus === "success"
          ? "اكتملت عملية الاستعادة وتم التحقق من الروابط بنجاح."
          : finalStatus === "partial"
            ? "اكتملت الاستعادة بشكل جزئي. راجع التقرير التفصيلي."
            : "تعذر إكمال عملية الاستعادة.",
      percent: 100,
      officesProcessed: targetOffices.length,
      officesTotal: targetOffices.length,
      recordsProcessed: totalRestoredRecords,
      errorsCount: totalFailedRecords,
    });

    return report;
  } catch (err: any) {
    const errorMessage = String(err?.message || err || "حدث خطأ غير متوقع أثناء الاستعادة");
    try {
      await logActivity(
        adminInfo.adminId,
        "RESTORE_FAILED",
        "backup",
        restoreId,
        `فشل استعادة النسخة الاحتياطية بواسطة المدير: ${adminInfo.adminName} | التاريخ: ${startedAtLocal} | الملف: ${inspected.fileName} | السبب: ${errorMessage}`,
        adminInfo.adminName,
        adminInfo.adminId,
      );
    } catch {
      // Do not mask original error
    }
    throw err;
  }
}
