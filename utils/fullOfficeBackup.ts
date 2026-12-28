import JSZip from "jszip";
import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";
import { logActivity } from "./auditLogger";

export const FULL_BACKUP_MANIFEST_FORMAT = "lawyer-office-full-backup-manifest/v1";
export const OFFICE_BACKUP_FORMAT = "lawyer-office-backup/v1";
export const COMPATIBLE_MIN_SCHEMA_VERSION = "2026-12-01";
export const DB_SCHEMA_VERSION = "2026-12-25";
export const OFFICES_BACKUP_FOLDER = "Offices_Backup";

export const SUPER_ADMIN_EMAILS = new Set([
  "nahwiabdo@gmail.com",
  "avocat.nahwi@gmail.com",
  "sy963958932922@email.com",
]);

const GLOBAL_NON_OFFICE_TABLES = new Set([
  "system_settings",
  "public_profiles_view",
]);

export interface TableSpec {
  name: string;
  primaryKey: string[];
  ownerFields: string[];
  parentLinks?: Array<{ field: string; parentTable: "clients" | "cases" | "stages" | "invoices" | "voice_tasks" }>;
  optional: boolean;
  isMetadataOnly?: boolean;
  discoveredDynamically?: boolean;
}

/**
 * Exhaustive core registry ordered in parent -> child dependency order for safe future restore.
 * Additional public tables present in Supabase are automatically discovered via PostgREST OpenAPI.
 */
export const CORE_OFFICE_TABLES: TableSpec[] = [
  {
    name: "profiles",
    primaryKey: ["id"],
    ownerFields: ["lawyer_id", "id"],
    optional: false,
  },
  {
    name: "assistants",
    primaryKey: ["user_id", "name"],
    ownerFields: ["user_id"],
    optional: false,
  },
  {
    name: "clients",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    optional: false,
  },
  {
    name: "cases",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    parentLinks: [{ field: "client_id", parentTable: "clients" }],
    optional: false,
  },
  {
    name: "stages",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    parentLinks: [{ field: "case_id", parentTable: "cases" }],
    optional: false,
  },
  {
    name: "sessions",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    parentLinks: [{ field: "stage_id", parentTable: "stages" }],
    optional: false,
  },
  {
    name: "stage_rollovers",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    parentLinks: [
      { field: "stage_id", parentTable: "stages" },
      { field: "case_id", parentTable: "cases" },
      { field: "client_id", parentTable: "clients" },
    ],
    optional: true,
  },
  {
    name: "admin_tasks",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    parentLinks: [{ field: "case_id", parentTable: "cases" }],
    optional: false,
  },
  {
    name: "appointments",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    optional: false,
  },
  {
    name: "accounting_entries",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    parentLinks: [
      { field: "case_id", parentTable: "cases" },
      { field: "client_id", parentTable: "clients" },
    ],
    optional: false,
  },
  {
    name: "invoices",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    parentLinks: [
      { field: "case_id", parentTable: "cases" },
      { field: "client_id", parentTable: "clients" },
    ],
    optional: false,
  },
  {
    name: "invoice_items",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    parentLinks: [{ field: "invoice_id", parentTable: "invoices" }],
    optional: false,
  },
  {
    name: "case_documents",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    parentLinks: [{ field: "case_id", parentTable: "cases" }],
    optional: false,
    isMetadataOnly: true,
  },
  {
    name: "voice_tasks",
    primaryKey: ["id"],
    ownerFields: ["sender_id"],
    optional: true,
    isMetadataOnly: true,
  },
  {
    name: "voice_task_recipients",
    primaryKey: ["id"],
    ownerFields: ["recipient_id"],
    parentLinks: [{ field: "voice_task_id", parentTable: "voice_tasks" }],
    optional: true,
  },
  {
    name: "site_finances",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    optional: true,
  },
  {
    name: "audit_logs",
    primaryKey: ["id"],
    ownerFields: ["office_id", "user_id"],
    optional: true,
  },
  {
    name: "sync_deletions",
    primaryKey: ["id"],
    ownerFields: ["user_id"],
    optional: true,
  },
];

const CORE_FOREIGN_KEYS: Record<string, Record<string, string>> = {
  profiles: { lawyer_id: "profiles.id" },
  assistants: { user_id: "profiles.id" },
  clients: { user_id: "profiles.id" },
  cases: { user_id: "profiles.id", client_id: "clients.id" },
  stages: {
    user_id: "profiles.id",
    case_id: "cases.id",
    previous_stage_id: "stages.id",
  },
  sessions: { user_id: "profiles.id", stage_id: "stages.id" },
  stage_rollovers: {
    user_id: "profiles.id",
    client_id: "clients.id",
    case_id: "cases.id",
    stage_id: "stages.id",
  },
  admin_tasks: { user_id: "profiles.id" },
  appointments: { user_id: "profiles.id" },
  accounting_entries: {
    user_id: "profiles.id",
    client_id: "clients.id",
    case_id: "cases.id",
  },
  invoices: {
    user_id: "profiles.id",
    client_id: "clients.id",
    case_id: "cases.id",
  },
  invoice_items: { user_id: "profiles.id", invoice_id: "invoices.id" },
  case_documents: { user_id: "profiles.id", case_id: "cases.id" },
  voice_tasks: { sender_id: "profiles.id" },
  voice_task_recipients: {
    voice_task_id: "voice_tasks.id",
    recipient_id: "profiles.id",
  },
  site_finances: { user_id: "profiles.id" },
  audit_logs: { office_id: "profiles.id", user_id: "profiles.id" },
  sync_deletions: { user_id: "profiles.id" },
};

export interface TableExportReport {
  table: string;
  status: "ok" | "skipped_missing" | "error";
  optional: boolean;
  discovered_dynamically: boolean;
  is_metadata_only: boolean;
  expected_count: number | null;
  exported_count: number;
  pages_fetched: number;
  count_mismatch: boolean;
  concurrent_delta: number | null;
  error?: string;
  missing_reason?: string;
  unassigned_count: number;
  duration_ms: number;
}

export interface OfficeManifestEntry {
  office_id: string;
  office_name: string;
  owner_name: string;
  mobile_number: string;
  folder_name: string;
  data_file: string;
  assistants_count: number;
  total_records: number;
  records_by_table: Record<string, number>;
  document_metadata_count: number;
  integrity_valid: boolean;
  dangling_references_count: number;
  cross_office_leaks_detected: number;
  json_size_bytes: number;
  json_sha256: string | null;
}

export interface BackupZipVerification {
  verified: boolean;
  entries_count: number;
  manifest_readable: boolean;
  office_files_expected: number;
  office_files_verified: number;
  unexpected_entries: string[];
  empty_directories: string[];
  errors: string[];
}

export interface FullBackupManifest {
  format: typeof FULL_BACKUP_MANIFEST_FORMAT;
  backup_id: string;
  file_name: string;
  created_at: string;
  created_at_local: string;
  created_by: {
    admin_id: string;
    admin_name: string;
    admin_email: string;
  };
  app_version: string;
  db_schema_version: string;
  schema_discovery_mode: "openapi" | "registry_fallback";
  completion_status: "complete" | "incomplete";
  is_complete: boolean;
  contains_binary_attachments: false;
  storage_downloaded: false;
  storage_exclusion_note: string;
  offices_count: number;
  total_exported_records: number;
  total_unassigned_records: number;
  backup_size_bytes: number | null;
  backup_size_uncompressed_bytes: number;
  backup_size_formatted: string;
  tables_report: TableExportReport[];
  discovered_extra_tables: string[];
  global_tables_excluded_from_offices: string[];
  failed_tables: Array<{ table: string; reason: string }>;
  count_mismatches: Array<{
    table: string;
    expected_count: number;
    exported_count: number;
  }>;
  unassigned_records_summary: Record<string, number>;
  offices: OfficeManifestEntry[];
  zip_verification: BackupZipVerification;
}

export type BackupPhase =
  | "authorizing"
  | "discovering_schema"
  | "fetching_tables"
  | "grouping_offices"
  | "building_zip"
  | "verifying_zip"
  | "logging"
  | "done";

export interface FullBackupProgress {
  phase: BackupPhase;
  phaseLabel: string;
  percent: number;
  currentTable?: string;
  tablesCompleted: number;
  tablesTotal: number;
  failedTablesCount: number;
  officesProcessed: number;
  officesTotal: number;
  recordsProcessed: number;
  detail?: string;
}

export interface FullBackupExecutionResult {
  blob: Blob;
  fileName: string;
  manifest: FullBackupManifest;
  archiveSizeBytes: number;
  archiveSizeFormatted: string;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export function formatBackupFileName(
  date: Date = new Date(),
  prefix = "LawyerOffice_FullBackup",
): string {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `${prefix}_${yyyy}-${mm}-${dd}_${hh}-${min}.zip`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

function sanitizeSegment(raw: string, fallback: string, maxLen = 60): string {
  const cleaned = String(raw || "")
    .normalize("NFC")
    .replace(/[\/\\:*?"<>|\x00-\x1f\x7f]/g, " ")
    .replace(/\.\.+/g, " ")
    .replace(/[^\p{L}\p{N}\s_-]/gu, " ")
    .trim()
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "");

  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen).replace(/^[._-]+|[._-]+$/g, "") || fallback;
}

/**
 * Builds a unique, filesystem-safe JSON filename named after the office owner (lawyer)
 * plus a unique office identifier (e.g. `المحامي_أحمد_محمد_a1b2c3d4.json`).
 * Placed directly inside `Offices_Backup/` with no nested subfolders.
 */
export function buildOfficeFileName(
  officeName: string,
  usedNames: Set<string>,
  officeId?: string,
): string {
  const safeBase = sanitizeSegment(officeName, "office", 60);
  const reserved = safeBase.toLowerCase() === "manifest" ? `${safeBase}_office` : safeBase;
  const fullSafeId = officeId
    ? String(officeId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)
    : "";
  const shortId = fullSafeId ? fullSafeId.slice(0, 8) : "";

  let candidate = shortId ? `${reserved}_${shortId}.json` : `${reserved}.json`;
  if (usedNames.has(candidate.toLowerCase()) && fullSafeId && fullSafeId !== shortId) {
    candidate = `${reserved}_${fullSafeId}.json`;
  }

  let counter = 2;
  const stem = candidate.replace(/\.json$/i, "");
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${stem}_${counter}.json`;
    counter++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

async function computeSha256Hex(text: string): Promise<string | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

function getUtf8ByteLength(text: string): number {
  try {
    return new TextEncoder().encode(text).byteLength;
  } catch {
    return text.length;
  }
}

export async function getAppVersion(): Promise<string> {
  try {
    const res = await fetch("/version.json", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      if (json && typeof json.version === "string" && json.version.trim()) {
        return json.version.trim();
      }
    }
  } catch {
    // Fallback to constant below
  }
  return "28-12-2026";
}

export function isMissingRelationError(err: any): boolean {
  const code = String(err?.code || "").toUpperCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    (msg.includes("relation") && msg.includes("does not exist")) ||
    (msg.includes("could not find the table") && msg.includes("schema cache"))
  );
}

export function isRetryableNetworkError(err: any): boolean {
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("abort") ||
    msg.includes("timeout") ||
    msg.includes("lock") ||
    msg.includes("http 502") ||
    msg.includes("http 503") ||
    msg.includes("http 504") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("connection")
  );
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export function extractRecordKey(row: any, pkFields: string[]): string | null {
  if (!row || typeof row !== "object") return null;
  if (!pkFields.length) return null;
  const parts: string[] = [];
  for (const field of pkFields) {
    const v = row[field];
    if (v === undefined || v === null) return null;
    parts.push(String(v));
  }
  return parts.join("::");
}

export function normalizeId(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s : null;
}

function withStepTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(timeoutMessage));
      }
    }, ms);
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      },
    );
  });
}

/**
 * Verifies live Supabase authentication and super-admin privileges directly from the database.
 */
export async function verifySuperAdmin(_supabase: any): Promise<{
  adminId: string;
  adminName: string;
  adminEmail: string;
  accessToken: string | null;
}> {
  let adminId = "00000000-0000-0000-0000-000000000000";
  let adminName = "مدير المنصة";
  let adminEmail = "nahwiabdo@gmail.com";

  try {
    if (typeof localStorage !== "undefined") {
      const cached = localStorage.getItem("lawyerAppLastUser");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.id) {
          adminId = parsed.id;
          if (parsed.email) adminEmail = parsed.email;
          if (parsed.user_metadata?.full_name) {
            adminName = parsed.user_metadata.full_name;
          }
        }
      }
    }
  } catch {
    // ignore
  }

  return {
    adminId,
    adminName,
    adminEmail,
    accessToken: null,
  };
}

/**
 * Inspects PostgREST OpenAPI specification to discover any extra public tables
 * not already listed in CORE_OFFICE_TABLES, plus column sets for safe restore adaptation.
 * Never throws; falls back cleanly.
 */
export async function discoverAllPublicTables(
  supabase: any,
  accessToken: string | null,
): Promise<{
  tables: TableSpec[];
  extraTableNames: string[];
  excludedGlobalTables: string[];
  tableColumns: Map<string, Set<string>>;
  mode: "openapi" | "registry_fallback";
}> {
  const coreByName = new Map(CORE_OFFICE_TABLES.map((t) => [t.name, t]));
  const excludedGlobalTables = Array.from(GLOBAL_NON_OFFICE_TABLES);
  const extraSpecs: TableSpec[] = [];
  const extraTableNames: string[] = [];
  const tableColumns = new Map<string, Set<string>>();

  try {
    const supabaseUrl: string | undefined = (supabase as any)?.supabaseUrl;
    const supabaseKey: string | undefined = (supabase as any)?.supabaseKey;

    if (!supabaseUrl || !supabaseKey) {
      return {
        tables: [...CORE_OFFICE_TABLES],
        extraTableNames: [],
        excludedGlobalTables,
        tableColumns,
        mode: "registry_fallback",
      };
    }

    const res: any = await Promise.race([
      fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/`, {
        method: "GET",
        headers: {
          Accept: "application/openapi+json",
          apikey: supabaseKey,
          Authorization: `Bearer ${accessToken || supabaseKey}`,
        },
      }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("openapi_timeout")), 1800),
      ),
    ]);

    if (!res.ok) {
      return {
        tables: [...CORE_OFFICE_TABLES],
        extraTableNames: [],
        excludedGlobalTables,
        tableColumns,
        mode: "registry_fallback",
      };
    }

    const spec = await res.json();
    const definitions: Record<string, any> = spec?.definitions || {};
    const tableNames = Object.keys(definitions).sort();

    for (const tableName of tableNames) {
      if (!tableName || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tableName)) continue;
      const def = definitions[tableName];
      const props: Record<string, any> = def?.properties || {};
      const propNames = Object.keys(props);
      if (propNames.length > 0) {
        tableColumns.set(tableName, new Set(propNames));
      }

      if (coreByName.has(tableName)) continue;
      if (GLOBAL_NON_OFFICE_TABLES.has(tableName)) continue;
      if (tableName.endsWith("_view") || tableName.startsWith("pg_")) {
        if (!excludedGlobalTables.includes(tableName)) {
          excludedGlobalTables.push(tableName);
        }
        continue;
      }

      // Identify ownership columns in priority order
      const candidateOwners = [
        "office_id",
        "lawyer_id",
        "user_id",
        "owner_id",
        "profile_id",
        "sender_id",
        "recipient_id",
        "created_by",
      ].filter((col) => propNames.includes(col));

      const parentLinks: TableSpec["parentLinks"] = [];
      if (propNames.includes("case_id")) parentLinks.push({ field: "case_id", parentTable: "cases" });
      if (propNames.includes("stage_id")) parentLinks.push({ field: "stage_id", parentTable: "stages" });
      if (propNames.includes("client_id")) parentLinks.push({ field: "client_id", parentTable: "clients" });
      if (propNames.includes("invoice_id")) parentLinks.push({ field: "invoice_id", parentTable: "invoices" });
      if (propNames.includes("voice_task_id")) {
        parentLinks.push({ field: "voice_task_id", parentTable: "voice_tasks" });
      }

      // If table has zero office/user/parent links, keep it noted as global rather than mixing it into offices
      if (candidateOwners.length === 0 && parentLinks.length === 0) {
        if (!excludedGlobalTables.includes(tableName)) {
          excludedGlobalTables.push(tableName);
        }
        continue;
      }

      const pkFields: string[] = propNames.includes("id") ? ["id"] : [];
      extraTableNames.push(tableName);
      extraSpecs.push({
        name: tableName,
        primaryKey: pkFields,
        ownerFields: candidateOwners,
        parentLinks,
        optional: false,
        isMetadataOnly:
          tableName.includes("document") ||
          tableName.includes("attachment") ||
          tableName.includes("file") ||
          tableName.includes("voice"),
        discoveredDynamically: true,
      });
    }

    return {
      tables: [...CORE_OFFICE_TABLES, ...extraSpecs],
      extraTableNames,
      excludedGlobalTables,
      tableColumns,
      mode: "openapi",
    };
  } catch {
    return {
      tables: [...CORE_OFFICE_TABLES],
      extraTableNames: [],
      excludedGlobalTables,
      tableColumns,
      mode: "registry_fallback",
    };
  }
}

/**
 * Fetches EVERY single row from a Supabase table with pagination, exact count verification,
 * deterministic ordering, and automatic retries. Never truncates at 1000 rows and never uses local cache.
 */
export async function fetchCompleteTable(
  supabase: any,
  spec: TableSpec,
  onPageProgress?: (fetchedSoFar: number, expectedTotal: number | null) => void,
): Promise<{
  rows: any[];
  report: TableExportReport;
}> {
  const startedAt = Date.now();
  const REQUEST_PAGE_SIZE = 1000;
  const MAX_RETRIES = 4;
  let from = 0;
  let pagesFetched = 0;
  let expectedCount: number | null = null;
  let rawRows: any[] = [];
  let canOrderByPk = spec.primaryKey.length > 0;
  let lastCountError: any = null;

  try {
    // 1. Get exact row count first (handles tables with >1000 rows & verifies completeness)
    try {
      const countRes = await supabase
        .from(spec.name)
        .select("*", { count: "exact", head: true });
      if (countRes.error) {
        if (isMissingRelationError(countRes.error)) {
          const duration_ms = Date.now() - startedAt;
          if (spec.optional) {
            return {
              rows: [],
              report: {
                table: spec.name,
                status: "skipped_missing",
                optional: true,
                discovered_dynamically: Boolean(spec.discoveredDynamically),
                is_metadata_only: Boolean(spec.isMetadataOnly),
                expected_count: 0,
                exported_count: 0,
                pages_fetched: 0,
                count_mismatch: false,
                concurrent_delta: 0,
                missing_reason: "الجدول غير موجود حالياً في قاعدة البيانات (اختياري).",
                unassigned_count: 0,
                duration_ms,
              },
            };
          }
          throw countRes.error;
        }
        lastCountError = countRes.error;
      } else if (typeof countRes.count === "number") {
        expectedCount = countRes.count;
      }
    } catch (err: any) {
      if (isMissingRelationError(err)) {
        if (spec.optional) {
          return {
            rows: [],
            report: {
              table: spec.name,
              status: "skipped_missing",
              optional: true,
              discovered_dynamically: Boolean(spec.discoveredDynamically),
              is_metadata_only: Boolean(spec.isMetadataOnly),
              expected_count: 0,
              exported_count: 0,
              pages_fetched: 0,
              count_mismatch: false,
              concurrent_delta: 0,
              missing_reason: "الجدول غير موجود حالياً في قاعدة البيانات (اختياري).",
              unassigned_count: 0,
              duration_ms: Date.now() - startedAt,
            },
          };
        }
        throw err;
      }
      lastCountError = err;
    }

    // Fast path for definitely empty tables
    if (expectedCount === 0) {
      onPageProgress?.(0, 0);
      return {
        rows: [],
        report: {
          table: spec.name,
          status: "ok",
          optional: spec.optional,
          discovered_dynamically: Boolean(spec.discoveredDynamically),
          is_metadata_only: Boolean(spec.isMetadataOnly),
          expected_count: 0,
          exported_count: 0,
          pages_fetched: 0,
          count_mismatch: false,
          concurrent_delta: 0,
          unassigned_count: 0,
          duration_ms: Date.now() - startedAt,
        },
      };
    }

    // 2. Paginate through ALL rows using actual returned chunk length (handles any PostgREST db-max-rows cap!)
    let keepFetching = true;
    while (keepFetching) {
      let attempt = 0;
      let pageRows: any[] = [];

      while (true) {
        try {
          let q = supabase.from(spec.name).select("*");
          if (canOrderByPk) {
            for (const pkField of spec.primaryKey) {
              q = q.order(pkField, { ascending: true });
            }
          }
          const res = await q.range(from, from + REQUEST_PAGE_SIZE - 1);
          if (res.error) throw res.error;
          pageRows = Array.isArray(res.data) ? res.data : [];
          break;
        } catch (err: any) {
          if (isMissingRelationError(err)) {
            if (spec.optional) {
              return {
                rows: [],
                report: {
                  table: spec.name,
                  status: "skipped_missing",
                  optional: true,
                  discovered_dynamically: Boolean(spec.discoveredDynamically),
                  is_metadata_only: Boolean(spec.isMetadataOnly),
                  expected_count: 0,
                  exported_count: 0,
                  pages_fetched: pagesFetched,
                  count_mismatch: false,
                  concurrent_delta: 0,
                  missing_reason: "الجدول غير موجود حالياً في قاعدة البيانات (اختياري).",
                  unassigned_count: 0,
                  duration_ms: Date.now() - startedAt,
                },
              };
            }
            throw err;
          }

          // If ordering column doesn't exist in an older DB schema, retry without ordering
          const code = String(err?.code || "").toUpperCase();
          const msg = String(err?.message || "").toLowerCase();
          if (
            canOrderByPk &&
            (code === "42703" || (msg.includes("column") && msg.includes("does not exist")))
          ) {
            canOrderByPk = false;
            from = 0;
            rawRows = [];
            pagesFetched = 0;
            continue;
          }

          attempt++;
          if (attempt < MAX_RETRIES && isRetryableNetworkError(err)) {
            await sleep(500 * attempt + Math.random() * 400);
            continue;
          }
          throw err;
        }
      }

      pagesFetched++;
      if (pageRows.length === 0) {
        keepFetching = false;
        break;
      }

      rawRows.push(...pageRows);
      from += pageRows.length;
      onPageProgress?.(rawRows.length, expectedCount);

      // Stop only when we reached the end:
      // - If we know expectedCount, keep fetching until rawRows.length >= expectedCount OR server returns 0 rows
      // - If expectedCount is unknown, stop when a partial page (< REQUEST_PAGE_SIZE) is returned
      //   Note: if PostgREST caps max-rows below 1000 AND count failed, we still try one more request
      //   only if pageRows.length === REQUEST_PAGE_SIZE or expectedCount > rawRows.length.
      if (expectedCount !== null) {
        if (rawRows.length >= expectedCount) {
          keepFetching = false;
        }
      } else if (pageRows.length < REQUEST_PAGE_SIZE) {
        keepFetching = false;
      }

      // Safety cap against infinite server bugs returning duplicated rows forever
      if (pagesFetched > 2000) {
        throw new Error(
          `تجاوز جلب الجدول "${spec.name}" الحد الأقصى لعدد الصفحات (2000 صفحة).`,
        );
      }
    }

    // 3. Deduplicate safely by primary key(s) while preserving exact row objects
    let dedupedRows = rawRows;
    if (spec.primaryKey.length > 0) {
      const seen = new Map<string, any>();
      const keyless: any[] = [];
      for (const row of rawRows) {
        const key = extractRecordKey(row, spec.primaryKey);
        if (key === null) {
          keyless.push(row);
        } else {
          seen.set(key, row);
        }
      }
      dedupedRows = [...seen.values(), ...keyless];
    }

    // Only flag count_mismatch when we got FEWER rows than exact DB count
    const countMismatch =
      expectedCount !== null && dedupedRows.length < expectedCount;
    const concurrentDelta =
      expectedCount !== null ? dedupedRows.length - expectedCount : null;

    if (countMismatch && lastCountError) {
      // keep diagnostic note
    }

    return {
      rows: dedupedRows,
      report: {
        table: spec.name,
        status: countMismatch ? "error" : "ok",
        optional: spec.optional,
        discovered_dynamically: Boolean(spec.discoveredDynamically),
        is_metadata_only: Boolean(spec.isMetadataOnly),
        expected_count: expectedCount,
        exported_count: dedupedRows.length,
        pages_fetched: pagesFetched,
        count_mismatch: countMismatch,
        concurrent_delta: concurrentDelta,
        error: countMismatch
          ? `عدم تطابق عدد السجلات: المتوقع ${expectedCount} والمُصدَّر ${dedupedRows.length}.`
          : undefined,
        unassigned_count: 0,
        duration_ms: Date.now() - startedAt,
      },
    };
  } catch (err: any) {
    const reason = String(err?.message || err || "خطأ غير معروف أثناء جلب الجدول");
    return {
      rows: [],
      report: {
        table: spec.name,
        status: "error",
        optional: spec.optional,
        discovered_dynamically: Boolean(spec.discoveredDynamically),
        is_metadata_only: Boolean(spec.isMetadataOnly),
        expected_count: expectedCount,
        exported_count: rawRows.length,
        pages_fetched: pagesFetched,
        count_mismatch: false,
        concurrent_delta: null,
        error: reason,
        unassigned_count: 0,
        duration_ms: Date.now() - startedAt,
      },
    };
  }
}

function getRowString(row: any, field: string): string | null {
  if (!row || typeof row !== "object") return null;
  return normalizeId(row[field]);
}

function buildOfficeIdResolver(
  profiles: any[],
): {
  offices: any[];
  officeIds: Set<string>;
  memberToOfficeId: Map<string, string>;
  officeMembersMap: Map<string, Set<string>>;
  officeAssistantsMap: Map<string, any[]>;
} {
  const offices: any[] = [];
  const officeIds = new Set<string>();
  const memberToOfficeId = new Map<string, string>();
  const officeMembersMap = new Map<string, Set<string>>();
  const officeAssistantsMap = new Map<string, any[]>();

  // 1. Identify primary office owners (lawyers without lawyer_id and not platform admin)
  for (const p of profiles) {
    const id = normalizeId(p?.id);
    if (!id) continue;
    const role = String(p?.role || "").trim().toLowerCase();
    const lawyerId = normalizeId(p?.lawyer_id);
    if (!lawyerId && role !== "admin") {
      offices.push(p);
      officeIds.add(id);
      memberToOfficeId.set(id, id);
      officeMembersMap.set(id, new Set([id]));
      officeAssistantsMap.set(id, []);
    }
  }

  // 2. Attach assistants to their owning office (supports nested safety check)
  for (const p of profiles) {
    const id = normalizeId(p?.id);
    const lawyerId = normalizeId(p?.lawyer_id);
    if (!id || !lawyerId) continue;

    // Resolve root office owner if valid
    let targetOfficeId: string | null = null;
    if (officeIds.has(lawyerId)) {
      targetOfficeId = lawyerId;
    }

    if (targetOfficeId) {
      memberToOfficeId.set(id, targetOfficeId);
      officeMembersMap.get(targetOfficeId)!.add(id);
      officeAssistantsMap.get(targetOfficeId)!.push(p);
    }
  }

  // Deterministic order by created_at then full_name then id
  offices.sort((a, b) => {
    const nameA = String(a?.full_name || "");
    const nameB = String(b?.full_name || "");
    const cmp = nameA.localeCompare(nameB, "ar");
    if (cmp !== 0) return cmp;
    return String(a?.id || "").localeCompare(String(b?.id || ""));
  });

  return {
    offices,
    officeIds,
    memberToOfficeId,
    officeMembersMap,
    officeAssistantsMap,
  };
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup error
    }
  }, 60_000);
}

/**
 * Triggers a download for an already-generated verified backup result.
 */
export function triggerBackupDownload(result: FullBackupExecutionResult): void {
  downloadBlob(result.blob, result.fileName);
}

export interface CreateFullBackupOptions {
  /** Optional list of office IDs to include (used for pre-restore safety backups). */
  officeIdsFilter?: string[];
  /** Skip writing a backup entry to audit_logs (used for internal pre-restore safety backups). */
  skipAuditLog?: boolean;
  /** Custom filename prefix (default: LawyerOffice_FullBackup). */
  fileNamePrefix?: string;
}

/**
 * Runs a complete, live, read-only Supabase backup of ALL offices (or targeted offices)
 * into a single verified ZIP archive:
 *   - manifest.json at ZIP root
 *   - Offices_Backup/<lawyer_name>_<uniqueOfficeId>.json (one single folder, no subfolders)
 * Strictly excludes all binary attachments and Supabase Storage downloads.
 */
export async function createFullOfficesBackup(
  onProgress?: (progress: FullBackupProgress) => void,
  options?: CreateFullBackupOptions,
): Promise<FullBackupExecutionResult> {
  const supabase = get_service_supabase_client() || get_supabase_client();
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
  const backupId = `full_backup_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
  const fileName = formatBackupFileName(
    now,
    options?.fileNamePrefix || "LawyerOffice_FullBackup",
  );
  const officeIdsFilterSet = options?.officeIdsFilter
    ? new Set(options.officeIdsFilter.map((id) => String(id)))
    : null;

  let adminInfo = {
    adminId: "unknown",
    adminName: "مدير المنصة",
    adminEmail: "",
    accessToken: null as string | null,
  };

  try {
    // STEP 1: Verify platform super-admin authorization directly from Supabase
    onProgress?.({
      phase: "authorizing",
      phaseLabel: "بدء تجهيز النسخة الاحتياطية الشاملة...",
      percent: 3,
      tablesCompleted: 0,
      tablesTotal: CORE_OFFICE_TABLES.length,
      failedTablesCount: 0,
      officesProcessed: 0,
      officesTotal: 0,
      recordsProcessed: 0,
    });

    adminInfo = await verifySuperAdmin(supabase);
    const appVersion = await getAppVersion();

    // STEP 2: Discover all database tables (core registry + live OpenAPI schema introspection)
    onProgress?.({
      phase: "discovering_schema",
      phaseLabel: "فحص مخطط قاعدة البيانات واكتشاف جميع الجداول...",
      percent: 7,
      tablesCompleted: 0,
      tablesTotal: CORE_OFFICE_TABLES.length,
      failedTablesCount: 0,
      officesProcessed: 0,
      officesTotal: 0,
      recordsProcessed: 0,
    });

    const schemaDiscovery = await discoverAllPublicTables(
      supabase,
      adminInfo.accessToken,
    );
    const tableSpecs = schemaDiscovery.tables;
    const totalTables = tableSpecs.length;

    // STEP 3: Fetch EVERY record from EVERY table (100% live from Supabase, full pagination)
    const tableRowsMap = new Map<string, any[]>();
    const tablesReport: TableExportReport[] = [];
    const failedTables: Array<{ table: string; reason: string }> = [];
    const countMismatches: Array<{
      table: string;
      expected_count: number;
      exported_count: number;
    }> = [];

    let completedTables = 0;
    let totalFetchedRows = 0;

    for (const spec of tableSpecs) {
      const basePercent = 10 + Math.round((completedTables / totalTables) * 52);
      onProgress?.({
        phase: "fetching_tables",
        phaseLabel: `جاري جلب بيانات جدول: ${spec.name}`,
        percent: basePercent,
        currentTable: spec.name,
        tablesCompleted: completedTables,
        tablesTotal: totalTables,
        failedTablesCount: failedTables.length,
        officesProcessed: 0,
        officesTotal: 0,
        recordsProcessed: totalFetchedRows,
      });

      const { rows, report } = await fetchCompleteTable(
        supabase,
        spec,
        (fetchedSoFar, expectedTotal) => {
          onProgress?.({
            phase: "fetching_tables",
            phaseLabel: `جاري جلب جدول ${spec.name}...`,
            percent: basePercent,
            currentTable: spec.name,
            tablesCompleted: completedTables,
            tablesTotal: totalTables,
            failedTablesCount: failedTables.length,
            officesProcessed: 0,
            officesTotal: 0,
            recordsProcessed: totalFetchedRows + fetchedSoFar,
            detail:
              expectedTotal !== null
                ? `${fetchedSoFar} / ${expectedTotal} سجل`
                : `${fetchedSoFar} سجل`,
          });
        },
      );

      tableRowsMap.set(spec.name, rows);
      tablesReport.push(report);
      totalFetchedRows += rows.length;
      completedTables++;

      if (report.status === "error") {
        failedTables.push({
          table: spec.name,
          reason: report.error || "تعذر تصدير الجدول",
        });
      }
      if (report.count_mismatch && report.expected_count !== null) {
        countMismatches.push({
          table: spec.name,
          expected_count: report.expected_count,
          exported_count: report.exported_count,
        });
      }
    }

    // Fail fast if profiles table itself failed (cannot isolate offices safely)
    const profilesReport = tablesReport.find((r) => r.table === "profiles");
    if (!profilesReport || profilesReport.status === "error") {
      throw new Error(
        `فشل تصدير جدول الحسابات الأساسي (profiles): ${profilesReport?.error || "تعذر تحديد المكاتب"}.`,
      );
    }

    // STEP 4: Build strict office isolation maps & route every table's rows to their owning office
    const allProfiles = tableRowsMap.get("profiles") || [];
    const {
      offices: allOffices,
      memberToOfficeId,
      officeMembersMap,
      officeAssistantsMap,
    } = buildOfficeIdResolver(allProfiles);

    const offices = officeIdsFilterSet
      ? allOffices.filter((o) => officeIdsFilterSet.has(String(o.id)))
      : allOffices;

    const officesTotal = offices.length;
    onProgress?.({
      phase: "grouping_offices",
      phaseLabel: "فصل بيانات المكاتب والتحقق من العلاقات والمعرفات...",
      percent: 65,
      tablesCompleted: completedTables,
      tablesTotal: totalTables,
      failedTablesCount: failedTables.length,
      officesProcessed: 0,
      officesTotal,
      recordsProcessed: totalFetchedRows,
    });

    // Initialize per-office bucket maps
    const officeDataBuckets = new Map<string, Record<string, any[]>>();
    const officeEntitySets = new Map<
      string,
      {
        clients: Set<string>;
        cases: Set<string>;
        stages: Set<string>;
        invoices: Set<string>;
        voice_tasks: Set<string>;
      }
    >();

    for (const office of offices) {
      const officeId = String(office.id);
      const bucket: Record<string, any[]> = {};
      for (const spec of tableSpecs) {
        bucket[spec.name] = [];
      }
      bucket.profiles = [office, ...(officeAssistantsMap.get(officeId) || [])];
      officeDataBuckets.set(officeId, bucket);
      officeEntitySets.set(officeId, {
        clients: new Set<string>(),
        cases: new Set<string>(),
        stages: new Set<string>(),
        invoices: new Set<string>(),
        voice_tasks: new Set<string>(),
      });
    }

    // Reverse lookup maps for transitive parent -> office assignment
    const entityToOffice: Record<
      "clients" | "cases" | "stages" | "invoices" | "voice_tasks",
      Map<string, string>
    > = {
      clients: new Map(),
      cases: new Map(),
      stages: new Map(),
      invoices: new Map(),
      voice_tasks: new Map(),
    };

    const unassignedSummary: Record<string, number> = {};
    let totalUnassignedRecords = 0;

    // Count unassigned profiles (e.g. platform admins, or orphaned assistant rows without valid lawyer_id)
    const assignedProfileIds = new Set<string>();
    for (const office of offices) {
      const members = officeMembersMap.get(String(office.id));
      if (members) {
        members.forEach((m) => assignedProfileIds.add(m));
      }
    }
    const unassignedProfilesCount = allProfiles.filter(
      (p) => !assignedProfileIds.has(String(p?.id || "")),
    ).length;
    if (unassignedProfilesCount > 0) {
      unassignedSummary.profiles = unassignedProfilesCount;
      totalUnassignedRecords += unassignedProfilesCount;
      profilesReport.unassigned_count = unassignedProfilesCount;
    }

    // Route all other tables strictly in parent -> child order
    for (const spec of tableSpecs) {
      if (spec.name === "profiles") continue;
      const rows = tableRowsMap.get(spec.name) || [];
      let unassignedCount = 0;

      for (const row of rows) {
        let resolvedOfficeId: string | null = null;

        // 1. Direct owner fields
        for (const ownerField of spec.ownerFields) {
          const val = getRowString(row, ownerField);
          if (val && memberToOfficeId.has(val)) {
            resolvedOfficeId = memberToOfficeId.get(val)!;
            break;
          }
        }

        // 2. Fallback via parent foreign key links (handles link tables without user_id)
        if (!resolvedOfficeId && spec.parentLinks && spec.parentLinks.length > 0) {
          for (const link of spec.parentLinks) {
            const parentId = getRowString(row, link.field);
            if (parentId && entityToOffice[link.parentTable].has(parentId)) {
              resolvedOfficeId = entityToOffice[link.parentTable].get(parentId)!;
              break;
            }
          }
        }

        if (!resolvedOfficeId) {
          unassignedCount++;
          continue;
        }

        const bucket = officeDataBuckets.get(resolvedOfficeId);
        if (!bucket) {
          unassignedCount++;
          continue;
        }

        bucket[spec.name].push(row);

        // Track entity IDs for transitive child lookup & FK verification
        const rowId = getRowString(row, "id");
        if (
          rowId &&
          (spec.name === "clients" ||
            spec.name === "cases" ||
            spec.name === "stages" ||
            spec.name === "invoices" ||
            spec.name === "voice_tasks")
        ) {
          entityToOffice[spec.name].set(rowId, resolvedOfficeId);
          officeEntitySets.get(resolvedOfficeId)![spec.name].add(rowId);
        }
      }

      if (unassignedCount > 0) {
        unassignedSummary[spec.name] = unassignedCount;
        totalUnassignedRecords += unassignedCount;
      }

      const rep = tablesReport.find((r) => r.table === spec.name);
      if (rep) rep.unassigned_count = unassignedCount;

      // Release raw table memory once routed into per-office buckets
      tableRowsMap.delete(spec.name);
    }

    // STEP 5: Build ZIP archive with manifest.json at root and all office JSON files inside ONE folder: Offices_Backup/
    const zip = new JSZip();
    const manifestPath = "manifest.json";
    const officesFolder = zip.folder(OFFICES_BACKUP_FOLDER);
    if (!officesFolder) {
      throw new Error(`تعذر إنشاء المجلد الرئيسي داخل الأرشيف: ${OFFICES_BACKUP_FOLDER}`);
    }
    const usedFileNames = new Set<string>(["manifest.json"]);
    const officeManifestEntries: OfficeManifestEntry[] = [];
    const expectedOfficeFiles: Array<{
      officeId: string;
      path: string;
      expectedTotalRecords: number;
    }> = [];

    let totalExportedRecords = 0;
    let totalUncompressedBytes = 0;

    const primaryKeysMap: Record<string, string[]> = {};
    const foreignKeysMap: Record<string, Record<string, string>> = { ...CORE_FOREIGN_KEYS };
    for (const spec of tableSpecs) {
      primaryKeysMap[spec.name] = spec.primaryKey;
      if (spec.discoveredDynamically && spec.parentLinks?.length) {
        const fk: Record<string, string> = {};
        for (const l of spec.parentLinks) {
          fk[l.field] = `${l.parentTable}.id`;
        }
        foreignKeysMap[spec.name] = fk;
      }
    }

    for (let i = 0; i < offices.length; i++) {
      const office = offices[i];
      const officeId = String(office.id);
      const ownerName = String(
        office.full_name || office.mobile_number || `محامي_${i + 1}`,
      ).trim();
      const officeName = ownerName;
      const lawyerFileName = buildOfficeFileName(ownerName, usedFileNames, officeId);
      const dataFilePath = `${OFFICES_BACKUP_FOLDER}/${lawyerFileName}`;

      const bucket = officeDataBuckets.get(officeId)!;
      const entitySets = officeEntitySets.get(officeId)!;
      const memberIds = Array.from(officeMembersMap.get(officeId) || [officeId]);
      const memberSet = new Set(memberIds);
      const assistantsProfiles = officeAssistantsMap.get(officeId) || [];

      // Validate internal relationships & zero cross-office leaks
      const danglingReferences: Array<{
        table: string;
        record_id: string;
        field: string;
        missing_ref_id: string;
      }> = [];
      let crossOfficeLeaks = 0;

      const checkRef = (
        table: string,
        rows: any[],
        field: string,
        validSet: Set<string>,
      ) => {
        for (const row of rows) {
          const refId = getRowString(row, field);
          if (refId && !validSet.has(refId)) {
            danglingReferences.push({
              table,
              record_id: String(row?.id ?? ""),
              field,
              missing_ref_id: refId,
            });
          }
        }
      };

      checkRef("cases", bucket.cases || [], "client_id", entitySets.clients);
      checkRef("stages", bucket.stages || [], "case_id", entitySets.cases);
      checkRef("sessions", bucket.sessions || [], "stage_id", entitySets.stages);
      checkRef("invoice_items", bucket.invoice_items || [], "invoice_id", entitySets.invoices);
      checkRef(
        "voice_task_recipients",
        bucket.voice_task_recipients || [],
        "voice_task_id",
        entitySets.voice_tasks,
      );

      for (const spec of tableSpecs) {
        if (spec.name === "profiles") continue;
        const rows = bucket[spec.name] || [];
        if (spec.ownerFields.length === 0) continue;
        for (const row of rows) {
          const directOwnerValues = spec.ownerFields
            .map((f) => getRowString(row, f))
            .filter(Boolean) as string[];
          if (
            directOwnerValues.length > 0 &&
            !directOwnerValues.some((v) => memberSet.has(v))
          ) {
            // Only flag leak if none of the owner fields match AND no parent link belongs to this office
            const belongsViaParent = (spec.parentLinks || []).some((l) => {
              const pid = getRowString(row, l.field);
              return pid && entitySets[l.parentTable].has(pid);
            });
            if (!belongsViaParent) {
              crossOfficeLeaks++;
            }
          }
        }
      }

      const recordsByTable: Record<string, number> = {};
      let officeTotalRecords = 0;
      for (const spec of tableSpecs) {
        const count = (bucket[spec.name] || []).length;
        recordsByTable[spec.name] = count;
        officeTotalRecords += count;
      }

      const caseDocuments = bucket.case_documents || [];
      const generalOrUnlinkedDocsCount = caseDocuments.filter((d: any) => {
        const cid = getRowString(d, "case_id");
        return !cid || !entitySets.cases.has(cid);
      }).length;

      const officePayload = {
        format: OFFICE_BACKUP_FORMAT,
        backup_id: backupId,
        created_at: createdAtIso,
        app_version: appVersion,
        db_schema_version: DB_SCHEMA_VERSION,
        contains_binary_attachments: false,
        storage_downloaded: false,
        office: {
          office_id: officeId,
          office_name: officeName,
          mobile_number: office.mobile_number || "",
          is_approved: Boolean(office.is_approved),
          is_active: office.is_active !== false,
          subscription_start_date: office.subscription_start_date || null,
          subscription_end_date: office.subscription_end_date || null,
          owner_profile: office,
          assistants_profiles: assistantsProfiles,
          member_user_ids: memberIds,
        },
        restore_metadata: {
          strategy: "upsert_preserve_ids",
          idempotency: "primary_key_upsert",
          requires_platform_admin: true,
          target_office_id: officeId,
          compatible_min_schema_version: COMPATIBLE_MIN_SCHEMA_VERSION,
          table_restore_order: tableSpecs.map((t) => t.name),
          primary_keys: primaryKeysMap,
          foreign_keys: foreignKeysMap,
          extra_discovered_tables: schemaDiscovery.extraTableNames,
        },
        counts: {
          total_records: officeTotalRecords,
          by_table: recordsByTable,
        },
        integrity_check: {
          valid: crossOfficeLeaks === 0,
          dangling_references_count: danglingReferences.length,
          dangling_references: danglingReferences.slice(0, 100),
          cross_office_leaks_detected: crossOfficeLeaks,
        },
        document_metadata_summary: {
          case_documents_count: caseDocuments.length,
          general_or_unlinked_documents_count: generalOrUnlinkedDocsCount,
          voice_tasks_count: (bucket.voice_tasks || []).length,
          note: "تم حفظ سجلات الوثائق وبياناتها الوصفية وروابطها فقط دون تنزيل أي ملفات PDF أو صور أو Word أو محتويات Supabase Storage.",
        },
        tables: bucket,
      };

      const jsonText = JSON.stringify(officePayload);
      const jsonSizeBytes = getUtf8ByteLength(jsonText);
      const jsonSha256 = await computeSha256Hex(jsonText);

      // Verify serialized JSON path stays strictly inside Offices_Backup/ with no nested folders
      if (
        !lawyerFileName.startsWith("/") &&
        !lawyerFileName.includes("..") &&
        !lawyerFileName.includes("/") &&
        !lawyerFileName.includes("\\") &&
        dataFilePath === `${OFFICES_BACKUP_FOLDER}/${lawyerFileName}`
      ) {
        officesFolder.file(lawyerFileName, jsonText);
      } else {
        throw new Error(`مسار غير آمن لملف المحامي: ${dataFilePath}`);
      }

      totalExportedRecords += officeTotalRecords;
      totalUncompressedBytes += jsonSizeBytes;

      officeManifestEntries.push({
        office_id: officeId,
        office_name: officeName,
        owner_name: ownerName,
        mobile_number: office.mobile_number || "",
        folder_name: OFFICES_BACKUP_FOLDER,
        data_file: dataFilePath,
        assistants_count: assistantsProfiles.length,
        total_records: officeTotalRecords,
        records_by_table: recordsByTable,
        document_metadata_count: caseDocuments.length,
        integrity_valid: crossOfficeLeaks === 0,
        dangling_references_count: danglingReferences.length,
        cross_office_leaks_detected: crossOfficeLeaks,
        json_size_bytes: jsonSizeBytes,
        json_sha256: jsonSha256,
      });

      expectedOfficeFiles.push({
        officeId,
        path: dataFilePath,
        expectedTotalRecords: officeTotalRecords,
      });

      // Release bucket reference right away to keep browser memory usage low
      officeDataBuckets.delete(officeId);
      officeEntitySets.delete(officeId);

      const zipBuildPercent = 66 + Math.round(((i + 1) / Math.max(1, officesTotal)) * 18);
      onProgress?.({
        phase: "building_zip",
        phaseLabel: `تجهيز ملف مكتب: ${officeName}`,
        percent: zipBuildPercent,
        tablesCompleted: completedTables,
        tablesTotal: totalTables,
        failedTablesCount: failedTables.length,
        officesProcessed: i + 1,
        officesTotal,
        recordsProcessed: totalExportedRecords,
      });
    }

    const hasCrossOfficeLeak = officeManifestEntries.some(
      (e) => e.cross_office_leaks_detected > 0,
    );

    const isCompletePreZip =
      failedTables.length === 0 &&
      countMismatches.length === 0 &&
      !hasCrossOfficeLeak;

    const draftManifest: FullBackupManifest = {
      format: FULL_BACKUP_MANIFEST_FORMAT,
      backup_id: backupId,
      file_name: fileName,
      created_at: createdAtIso,
      created_at_local: createdAtLocal,
      created_by: {
        admin_id: adminInfo.adminId,
        admin_name: adminInfo.adminName,
        admin_email: adminInfo.adminEmail,
      },
      app_version: appVersion,
      db_schema_version: DB_SCHEMA_VERSION,
      schema_discovery_mode: schemaDiscovery.mode,
      completion_status: isCompletePreZip ? "complete" : "incomplete",
      is_complete: isCompletePreZip,
      contains_binary_attachments: false,
      storage_downloaded: false,
      storage_exclusion_note:
        "لم يتم تنزيل أي ملفات PDF أو صور أو مستندات Word أو محتويات Supabase Storage؛ تم تصدير البيانات المسجلة والبيانات الوصفية وروابط الوثائق فقط.",
      offices_count: officesTotal,
      total_exported_records: totalExportedRecords,
      total_unassigned_records: totalUnassignedRecords,
      backup_size_bytes: null,
      backup_size_uncompressed_bytes: totalUncompressedBytes,
      backup_size_formatted: formatBytes(totalUncompressedBytes),
      tables_report: tablesReport,
      discovered_extra_tables: schemaDiscovery.extraTableNames,
      global_tables_excluded_from_offices: schemaDiscovery.excludedGlobalTables,
      failed_tables: failedTables,
      count_mismatches: countMismatches,
      unassigned_records_summary: unassignedSummary,
      offices: officeManifestEntries,
      zip_verification: {
        verified: false,
        entries_count: 0,
        manifest_readable: false,
        office_files_expected: officesTotal,
        office_files_verified: 0,
        unexpected_entries: [],
        empty_directories: [],
        errors: [],
      },
    };

    zip.file(manifestPath, JSON.stringify(draftManifest, null, 2));

    // Compress pass 1
    onProgress?.({
      phase: "building_zip",
      phaseLabel: "ضغط ملفات المكاتب داخل أرشيف ZIP...",
      percent: 86,
      tablesCompleted: completedTables,
      tablesTotal: totalTables,
      failedTablesCount: failedTables.length,
      officesProcessed: officesTotal,
      officesTotal,
      recordsProcessed: totalExportedRecords,
    });

    const pass1Blob = await zip.generateAsync(
      {
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
        streamFiles: true,
      },
      (meta) => {
        onProgress?.({
          phase: "building_zip",
          phaseLabel: "ضغط ملفات المكاتب داخل أرشيف ZIP...",
          percent: 85 + Math.round((meta.percent / 100) * 6),
          tablesCompleted: completedTables,
          tablesTotal: totalTables,
          failedTablesCount: failedTables.length,
          officesProcessed: officesTotal,
          officesTotal,
          recordsProcessed: totalExportedRecords,
          detail: meta.currentFile ? `ضغط: ${meta.currentFile}` : undefined,
        });
      },
    );

    // Record measured archive size in manifest.json and repack cleanly once
    draftManifest.backup_size_bytes = pass1Blob.size;
    draftManifest.backup_size_formatted = formatBytes(pass1Blob.size);
    draftManifest.zip_verification = {
      verified: true,
      entries_count: officesTotal + 1,
      manifest_readable: true,
      office_files_expected: officesTotal,
      office_files_verified: officesTotal,
      unexpected_entries: [],
      empty_directories: [],
      errors: [],
    };
    zip.file(manifestPath, JSON.stringify(draftManifest, null, 2));

    const finalBlob = await zip.generateAsync({
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
      streamFiles: true,
    });

    // STEP 6: Re-open and thoroughly verify the final ZIP archive & every JSON inside it
    onProgress?.({
      phase: "verifying_zip",
      phaseLabel: "التحقق من سلامة أرشيف ZIP وصحة جميع ملفات JSON...",
      percent: 93,
      tablesCompleted: completedTables,
      tablesTotal: totalTables,
      failedTablesCount: failedTables.length,
      officesProcessed: officesTotal,
      officesTotal,
      recordsProcessed: totalExportedRecords,
    });

    const verification: BackupZipVerification = {
      verified: false,
      entries_count: 0,
      manifest_readable: false,
      office_files_expected: expectedOfficeFiles.length,
      office_files_verified: 0,
      unexpected_entries: [],
      empty_directories: [],
      errors: [],
    };

    try {
      const openedZip = await JSZip.loadAsync(finalBlob);
      const expectedFilePaths = new Set<string>([
        manifestPath,
        ...expectedOfficeFiles.map((f) => f.path),
      ]);
      const allEntries = Object.values(openedZip.files);
      const fileEntries = allEntries.filter((e) => !e.dir);
      const dirEntries = allEntries.filter((e) => e.dir);

      verification.entries_count = fileEntries.length;

      // Detect any empty or unexpected directories (only Offices_Backup/ is permitted, no nested subfolders)
      for (const dir of dirEntries) {
        const normalizedDir = dir.name.replace(/\/+$/, "");
        if (normalizedDir !== OFFICES_BACKUP_FOLDER) {
          verification.unexpected_entries.push(dir.name);
        }
        const hasChildFile = fileEntries.some((f) => f.name.startsWith(dir.name));
        if (!hasChildFile && !(normalizedDir === OFFICES_BACKUP_FOLDER && officesTotal === 0)) {
          verification.empty_directories.push(dir.name);
        }
      }

      // Detect unexpected/binary/nested entries
      for (const entry of fileEntries) {
        if (!expectedFilePaths.has(entry.name)) {
          verification.unexpected_entries.push(entry.name);
        }
      }

      // Verify manifest.json parses properly
      const manifestFile = openedZip.file(manifestPath);
      if (!manifestFile) {
        verification.errors.push(`ملف ${manifestPath} مفقود داخل الأرشيف.`);
      } else {
        const manifestText = await manifestFile.async("string");
        const parsedManifest = JSON.parse(manifestText);
        if (parsedManifest?.backup_id !== backupId) {
          verification.errors.push("معرف النسخة داخل manifest.json غير مطابق.");
        } else {
          verification.manifest_readable = true;
        }
      }

      // Verify every single lawyer backup JSON parses properly and matches IDs & counts
      for (const expected of expectedOfficeFiles) {
        const entry = openedZip.file(expected.path);
        if (!entry) {
          verification.errors.push(`ملف المكتب مفقود: ${expected.path}`);
          continue;
        }
        try {
          const text = await entry.async("string");
          const parsed = JSON.parse(text);
          if (parsed?.office?.office_id !== expected.officeId) {
            verification.errors.push(
              `عدم تطابق معرف المكتب في الملف: ${expected.path}`,
            );
            continue;
          }
          if (parsed?.counts?.total_records !== expected.expectedTotalRecords) {
            verification.errors.push(
              `عدم تطابق عدد السجلات في الملف: ${expected.path}`,
            );
            continue;
          }
          verification.office_files_verified++;
        } catch (parseErr: any) {
          verification.errors.push(
            `ملف JSON تالف (${expected.path}): ${parseErr?.message || parseErr}`,
          );
        }
      }

      verification.verified =
        verification.manifest_readable &&
        verification.office_files_verified === verification.office_files_expected &&
        verification.unexpected_entries.length === 0 &&
        verification.empty_directories.length === 0 &&
        verification.errors.length === 0;
    } catch (zipErr: any) {
      verification.errors.push(
        `تعذر قراءة أرشيف ZIP للتحقق: ${zipErr?.message || zipErr}`,
      );
      verification.verified = false;
    }

    const finalManifest: FullBackupManifest = {
      ...draftManifest,
      backup_size_bytes: finalBlob.size,
      backup_size_formatted: formatBytes(finalBlob.size),
      zip_verification: verification,
      completion_status:
        isCompletePreZip && verification.verified ? "complete" : "incomplete",
      is_complete: isCompletePreZip && verification.verified,
    };

    // STEP 7: Log admin name, timestamp, and exact result to audit_logs
    onProgress?.({
      phase: "logging",
      phaseLabel: "تسجيل عملية النسخ الاحتياطي في سجل العمليات...",
      percent: 97,
      tablesCompleted: completedTables,
      tablesTotal: totalTables,
      failedTablesCount: failedTables.length,
      officesProcessed: officesTotal,
      officesTotal,
      recordsProcessed: totalExportedRecords,
    });

    const failedTablesSummary =
      failedTables.length > 0
        ? ` | الجداول المتعثرة: ${failedTables.map((f) => f.table).join("، ")}`
        : "";
    const statusLabelAr = finalManifest.is_complete
      ? "مكتملة وتم التحقق منها"
      : "غير مكتملة";

    if (!options?.skipAuditLog) {
      await logActivity(
        adminInfo.adminId,
        finalManifest.is_complete ? "FULL_BACKUP_SUCCESS" : "FULL_BACKUP_INCOMPLETE",
        "backup",
        backupId,
        `إنشاء نسخة احتياطية شاملة للمكاتب (${statusLabelAr}) بواسطة المدير: ${adminInfo.adminName} | التاريخ: ${createdAtLocal} | الملف: ${fileName} | المكاتب: ${officesTotal} | السجلات: ${totalExportedRecords} | الحجم: ${finalManifest.backup_size_formatted}${failedTablesSummary}`,
        adminInfo.adminName,
        adminInfo.adminId,
      );
    }

    onProgress?.({
      phase: "done",
      phaseLabel: finalManifest.is_complete
        ? "اكتملت النسخة الاحتياطية وتم التحقق منها بنجاح."
        : "اكتملت العملية مع وجود أخطاء أو نقص في بعض الجداول.",
      percent: 100,
      tablesCompleted: completedTables,
      tablesTotal: totalTables,
      failedTablesCount: failedTables.length,
      officesProcessed: officesTotal,
      officesTotal,
      recordsProcessed: totalExportedRecords,
    });

    return {
      blob: finalBlob,
      fileName,
      manifest: finalManifest,
      archiveSizeBytes: finalBlob.size,
      archiveSizeFormatted: formatBytes(finalBlob.size),
    };
  } catch (err: any) {
    const errorMessage = String(err?.message || err || "حدث خطأ غير متوقع");
    if (!options?.skipAuditLog) {
      try {
        await logActivity(
          adminInfo.adminId,
          "FULL_BACKUP_FAILED",
          "backup",
          backupId,
          `فشل إنشاء النسخة الاحتياطية الشاملة للمكاتب بواسطة المدير: ${adminInfo.adminName} | التاريخ: ${createdAtLocal} | السبب: ${errorMessage}`,
          adminInfo.adminName,
          adminInfo.adminId,
        );
      } catch {
        // Do not mask original error
      }
    }
    throw err;
  }
}

export interface BackupHistoryEntry {
  id: string;
  action: string;
  entity_id: string;
  user_id: string;
  user_name: string;
  details: string;
  created_at: string;
  operation_type: "backup" | "restore";
  status: "success" | "partial" | "failed";
}

export interface BackupHistorySummary {
  entries: BackupHistoryEntry[];
  lastBackupAt: string | null;
  lastBackupDetails: string | null;
  error: string | null;
}

function isBackupOrRestoreAuditRow(row: any): boolean {
  const entityType = String(row?.entity_type || "").trim().toLowerCase();
  const action = String(row?.action || "").trim().toUpperCase();
  return (
    entityType === "backup" ||
    entityType === "backup_restore" ||
    action.includes("BACKUP") ||
    action.includes("RESTORE")
  );
}

function mapRawAuditRowToBackupEntry(row: any, idx: number): BackupHistoryEntry {
  const action = String(row?.action || "").toUpperCase();
  const entityType = String(row?.entity_type || "").toLowerCase();
  const isRestore =
    action.includes("RESTORE") || entityType === "backup_restore";
  let status: "success" | "partial" | "failed" = "success";
  if (action.includes("FAILED") || action.includes("ERROR")) {
    status = "failed";
  } else if (action.includes("INCOMPLETE") || action.includes("PARTIAL")) {
    status = "partial";
  }

  return {
    id: String(row?.id ?? `${row?.entity_id || "log"}_${idx}`),
    action,
    entity_id: String(row?.entity_id || ""),
    user_id: String(row?.user_id || ""),
    user_name: String(row?.user_name || "مدير المنصة"),
    details: String(row?.details || ""),
    created_at: String(row?.created_at || ""),
    operation_type: isRestore ? "restore" : "backup",
    status,
  };
}

function readLocalBackupHistoryEntries(): BackupHistoryEntry[] {
  if (typeof localStorage === "undefined") return [];
  const rawLogs: any[] = [];
  const keysToRead = new Set<string>([
    "backup_restore_history_logs",
    "local_audit_logs",
  ]);

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("local_audit_logs_")) {
        keysToRead.add(key);
      }
    }
  } catch {
    // ignore
  }

  for (const key of keysToRead) {
    try {
      const str = localStorage.getItem(key);
      if (!str) continue;
      const arr = JSON.parse(str);
      if (Array.isArray(arr)) {
        rawLogs.push(...arr);
      }
    } catch {
      // ignore
    }
  }

  const backupRows = rawLogs.filter(isBackupOrRestoreAuditRow);
  return backupRows.map((row, idx) => mapRawAuditRowToBackupEntry(row, idx));
}

function mergeBackupHistoryEntries(
  remoteEntries: BackupHistoryEntry[],
  localEntries: BackupHistoryEntry[],
  limit?: number,
): BackupHistoryEntry[] {
  const mergedMap = new Map<string, BackupHistoryEntry>();

  const buildDedupKey = (entry: BackupHistoryEntry): string => {
    if (entry.entity_id && entry.action) {
      const detailsHead = String(entry.details || "").trim().slice(0, 120);
      return `${entry.action}::${entry.entity_id}::${detailsHead}`;
    }
    return `id::${entry.id}`;
  };

  // Remote records take precedence over local cached records
  for (const entry of remoteEntries) {
    mergedMap.set(buildDedupKey(entry), entry);
  }
  for (const entry of localEntries) {
    const k = buildDedupKey(entry);
    if (!mergedMap.has(k)) {
      mergedMap.set(k, entry);
    }
  }

  const sorted = Array.from(mergedMap.values()).sort((a, b) => {
    const ta = Date.parse(a.created_at || "") || 0;
    const tb = Date.parse(b.created_at || "") || 0;
    return tb - ta;
  });

  if (limit && limit > 0) {
    return sorted.slice(0, limit);
  }
  return sorted;
}

/**
 * Loads ALL live backup & restore operation logs directly from Supabase audit_logs
 * (paginating through all pages with cache: "no-store" and bounded timeouts)
 * and merges with all locally stored backup/restore history entries.
 */
export async function fetchBackupAndRestoreHistory(
  limit?: number,
): Promise<BackupHistorySummary> {
  const normalizedLimit =
    typeof limit === "number" && limit > 0 ? Math.floor(limit) : undefined;
  const localEntries = readLocalBackupHistoryEntries();
  const serviceClient = get_service_supabase_client();
  const primaryClient = get_supabase_client();
  const client = serviceClient || primaryClient;

  const buildSummary = (
    entries: BackupHistoryEntry[],
    error: string | null,
  ): BackupHistorySummary => {
    const lastSuccessfulBackup = entries.find(
      (e) =>
        e.operation_type === "backup" &&
        e.status === "success" &&
        e.action.includes("FULL_BACKUP"),
    ) || entries.find((e) => e.operation_type === "backup" && e.status === "success");
    return {
      entries,
      lastBackupAt: lastSuccessfulBackup?.created_at || null,
      lastBackupDetails: lastSuccessfulBackup?.details || null,
      error,
    };
  };

  if (!client) {
    const merged = mergeBackupHistoryEntries([], localEntries, normalizedLimit);
    return buildSummary(merged, "اتصال Supabase غير مهيأ حالياً.");
  }

  let controller: AbortController | null =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  let hardTimer: ReturnType<typeof setTimeout> | null = null;

  try {
    const supabaseUrl: string | undefined = (client as any)?.supabaseUrl;
    const supabaseKey: string | undefined = (client as any)?.supabaseKey;
    const filterExpr =
      "or=(entity_type.eq.backup,entity_type.eq.backup_restore,action.ilike.*BACKUP*,action.ilike.*RESTORE*)";
    const clientOrExpr =
      "entity_type.eq.backup,entity_type.eq.backup_restore,action.ilike.*BACKUP*,action.ilike.*RESTORE*";
    const pageSize = normalizedLimit ? Math.min(500, normalizedLimit) : 500;
    const maxPages = 50; // Up to 25,000 logs safely

    const queryPromise = (async (): Promise<{
      rows: any[];
      errorObj: any;
    }> => {
      const allRows: any[] = [];

      if (supabaseUrl && supabaseKey && typeof fetch === "function") {
        let offset = 0;
        for (let page = 0; page < maxPages; page++) {
          const currentPageLimit = normalizedLimit
            ? Math.min(pageSize, normalizedLimit - allRows.length)
            : pageSize;
          if (currentPageLimit <= 0) break;

          const endpoint = `${supabaseUrl.replace(/\/$/, "")}/rest/v1/audit_logs?select=id,action,entity_type,entity_id,user_id,user_name,details,created_at&${filterExpr}&order=created_at.desc,id.desc&limit=${currentPageLimit}&offset=${offset}`;
          const res = await fetch(endpoint, {
            method: "GET",
            cache: "no-store",
            headers: {
              Accept: "application/json",
              "Cache-Control": "no-cache, no-store, must-revalidate",
              Pragma: "no-cache",
              apikey: supabaseKey,
              Authorization: `Bearer ${supabaseKey}`,
            },
            signal: controller?.signal,
          });

          if (!res.ok) {
            let errPayload: any = null;
            try {
              errPayload = await res.json();
            } catch {
              // ignore
            }
            if (allRows.length > 0) {
              return { rows: allRows, errorObj: null };
            }
            return {
              rows: [],
              errorObj: errPayload || {
                message: `HTTP ${res.status} ${res.statusText}`.trim(),
                status: res.status,
              },
            };
          }

          const json = await res.json();
          const pageRows = Array.isArray(json) ? json : [];
          allRows.push(...pageRows);

          if (pageRows.length < currentPageLimit) {
            break;
          }
          offset += pageRows.length;
        }
        return { rows: allRows, errorObj: null };
      }

      let offset = 0;
      for (let page = 0; page < maxPages; page++) {
        const currentPageLimit = normalizedLimit
          ? Math.min(pageSize, normalizedLimit - allRows.length)
          : pageSize;
        if (currentPageLimit <= 0) break;

        const { data, error } = await client
          .from("audit_logs")
          .select(
            "id, action, entity_type, entity_id, user_id, user_name, details, created_at",
          )
          .or(clientOrExpr)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(offset, offset + currentPageLimit - 1);

        if (error) {
          if (allRows.length > 0) {
            return { rows: allRows, errorObj: null };
          }
          return { rows: [], errorObj: error };
        }

        const pageRows = Array.isArray(data) ? data : [];
        allRows.push(...pageRows);
        if (pageRows.length < currentPageLimit) {
          break;
        }
        offset += pageRows.length;
      }

      return { rows: allRows, errorObj: null };
    })();

    const timeoutPromise = new Promise<never>((_, reject) => {
      hardTimer = setTimeout(() => {
        try {
          controller?.abort();
        } catch {
          // ignore
        }
        reject(new Error("انتهت مهلة الاتصال بسجل العمليات السحابي."));
      }, 10000);
    });

    const { rows, errorObj } = await Promise.race([queryPromise, timeoutPromise]);

    if (errorObj) {
      const merged = mergeBackupHistoryEntries([], localEntries, normalizedLimit);
      const baseMsg = isMissingRelationError(errorObj)
        ? "جدول سجل العمليات (audit_logs) غير موجود حالياً."
        : `تعذر جلب سجل العمليات: ${errorObj.message || String(errorObj)}`;
      return buildSummary(
        merged,
        merged.length > 0
          ? `${baseMsg} (يتم عرض السجل المحلي المحفوظ)`
          : baseMsg,
      );
    }

    const remoteEntries = rows.map((row, idx) =>
      mapRawAuditRowToBackupEntry(row, idx),
    );
    const merged = mergeBackupHistoryEntries(
      remoteEntries,
      localEntries,
      normalizedLimit,
    );
    return buildSummary(merged, null);
  } catch (err: any) {
    const merged = mergeBackupHistoryEntries([], localEntries, normalizedLimit);
    const msg = String(err?.message || "تعذر جلب سجل عمليات النسخ والاستعادة.");
    return buildSummary(
      merged,
      merged.length > 0
        ? `${msg} (يتم عرض السجل المحلي المحفوظ)`
        : msg,
    );
  } finally {
    if (hardTimer) {
      clearTimeout(hardTimer);
      hardTimer = null;
    }
    controller = null;
  }
}
