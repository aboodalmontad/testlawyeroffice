import { safe_revive_date } from "./dateUtils";
import { SyncDeletion } from "../types";
import { decodeAppointmentMetadata } from "./appealReminderUtils";

export const SYNC_CONFIG = {
  ENABLE_PERIODIC_POLLING: false, // Event-Driven Incremental Sync: time alone never triggers sync
  FALLBACK_POLL_INTERVAL_MS: 3 * 60 * 1000, // Retained for backward-compat config reference only (polling disabled)
  REALTIME_DEBOUNCE_MS: 900, // Batch burst of Realtime events into 1 targeted incremental sync
  AUTO_PUSH_DEBOUNCE_MS: 350, // Batch rapid local edits into 1 incremental push
  FOREGROUND_CHECK_COOLDOWN_MS: 5000, // Coalesce focus + visibilitychange events (used only if Realtime was unhealthy)
  SAFETY_OVERLAP_MS: 5000, // 5s margin to prevent equal-timestamp / clock-skew misses
  DELETION_SAFETY_OVERLAP_MS: 5 * 60 * 1000, // 5m overlap window for out-of-order BIGSERIAL deletion commits
  DELETION_ID_LOOKBACK: 200, // Re-scan trailing deletion sequence IDs to catch late-committing transactions
  MAX_CONCURRENT_FILE_UPLOADS: 2, // Bounded concurrency for Storage uploads
  MAX_FILE_UPLOAD_SIZE_BYTES: 5 * 1024 * 1024, // 5MB Supabase Storage limit
  DEFAULT_PAGE_SIZE: 1000,
  INCREMENTAL_BATCH_SIZE: 3, // Balanced concurrency on mobile/web sockets
  SYNC_MUTEX_TIMEOUT_MS: 120000, // 2 minutes max lock duration for large incremental/full syncs
} as const;

export const CLOUD_DOCUMENT_RETENTION_DAYS = 30;
export const CLOUD_DOCUMENT_RETENTION_MS =
  CLOUD_DOCUMENT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export const DOC_DELIVERY_AUDIT_ACTION = "DOC_DELIVERED";
export const DOC_DELIVERY_AUDIT_ENTITY = "document_delivery";

export function isDocumentPendingCloudUpload(
  doc:
    | {
        id?: string;
        local_state?: string | null;
        size?: number | null;
      }
    | null
    | undefined,
  excludedDocIds?: Set<string>,
): boolean {
  if (!doc?.id) return false;
  if (excludedDocIds?.has(doc.id)) return false;
  if (doc.size && doc.size > SYNC_CONFIG.MAX_FILE_UPLOAD_SIZE_BYTES) {
    return false;
  }
  const state = doc.local_state;
  if (state === "pending_upload" || state === "error") return true;
  if (
    state &&
    state !== "synced" &&
    state !== "pending_download" &&
    state !== "downloading"
  ) {
    return true;
  }
  return false;
}

export function isDocumentExpiredForCloud(
  doc:
    | {
        added_at?: string | number | Date | null;
        updated_at?: string | number | Date | null;
        local_state?: string | null;
      }
    | null
    | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!doc) return false;
  // Never consider an un-uploaded / incomplete local document expired.
  if (
    doc.local_state &&
    doc.local_state !== "synced" &&
    doc.local_state !== "pending_download" &&
    doc.local_state !== "downloading"
  ) {
    return false;
  }
  const addedMs = doc.added_at ? safe_revive_date(doc.added_at).getTime() : 0;
  const updatedMs = doc.updated_at
    ? safe_revive_date(doc.updated_at).getTime()
    : 0;
  const validAdded = Number.isFinite(addedMs) && addedMs > 0 ? addedMs : 0;
  const validUpdated =
    Number.isFinite(updatedMs) && updatedMs > 0 ? updatedMs : 0;
  // Measure cloud retention from the latest valid upload/sync timestamp so a
  // document created offline >30 days ago gets a full 30 days once uploaded.
  const referenceMs = Math.max(validAdded, validUpdated);
  if (referenceMs <= 0) return false;
  return nowMs - referenceMs >= CLOUD_DOCUMENT_RETENTION_MS;
}

export function isDocumentDeliveredToAllUsers(
  eligibleUserIds: string[],
  deliveredUserIds: Set<string> | undefined,
): boolean {
  // Single-user offices rely on the 30-day cloud retention window so the user's
  // other devices (phone/laptop) can still download the document.
  if (!eligibleUserIds || eligibleUserIds.length < 2) return false;
  if (!deliveredUserIds || deliveredUserIds.size === 0) return false;
  return eligibleUserIds.every((uid) => deliveredUserIds.has(uid));
}

const recordedDeliveryKeys = new Set<string>();

export function resetRecordedDeliveryCache() {
  recordedDeliveryKeys.clear();
}

export async function recordDocumentDeliveryReceipt(params: {
  supabase: any;
  officeOwnerId: string;
  userId: string;
  docId: string;
  userName?: string;
}): Promise<boolean> {
  const { supabase, officeOwnerId, userId, docId, userName } = params;
  if (!supabase || !officeOwnerId || !userId || !docId) return false;

  const cacheKey = `${officeOwnerId}::${userId}::${docId}`;
  if (recordedDeliveryKeys.has(cacheKey)) return true;

  try {
    const { data: existing, error: checkError } = await supabase
      .from("audit_logs")
      .select("id")
      .eq("office_id", officeOwnerId)
      .eq("user_id", userId)
      .eq("entity_type", DOC_DELIVERY_AUDIT_ENTITY)
      .eq("entity_id", docId)
      .limit(1);

    if (!checkError && Array.isArray(existing) && existing.length > 0) {
      recordedDeliveryKeys.add(cacheKey);
      return true;
    }

    const { error: insertError } = await supabase.from("audit_logs").insert([
      {
        office_id: officeOwnerId,
        user_id: userId,
        user_name: userName || undefined,
        action: DOC_DELIVERY_AUDIT_ACTION,
        entity_type: DOC_DELIVERY_AUDIT_ENTITY,
        entity_id: docId,
        details: "delivered",
      },
    ]);

    if (!insertError) {
      recordedDeliveryKeys.add(cacheKey);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export type SyncExecutionMode = "full" | "incremental";

export interface TableSyncCapability {
  table: string;
  idField: string;
  updatedAtField: string | null;
  ownerField: "user_id" | "id" | "sender_id" | "recipient_id" | "none";
  supportsIncremental: boolean;
}

export const SYNC_TABLE_CAPABILITIES: Record<string, TableSyncCapability> = {
  clients: {
    table: "clients",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  cases: {
    table: "cases",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  stages: {
    table: "stages",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  sessions: {
    table: "sessions",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  admin_tasks: {
    table: "admin_tasks",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  appointments: {
    table: "appointments",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  accounting_entries: {
    table: "accounting_entries",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  assistants: {
    table: "assistants",
    idField: "name",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  invoices: {
    table: "invoices",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  invoice_items: {
    table: "invoice_items",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  case_documents: {
    table: "case_documents",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  profiles: {
    table: "profiles",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "id",
    supportsIncremental: true,
  },
  site_finances: {
    table: "site_finances",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "user_id",
    supportsIncremental: true,
  },
  voice_tasks: {
    table: "voice_tasks",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "sender_id",
    supportsIncremental: true,
  },
  voice_task_recipients: {
    table: "voice_task_recipients",
    idField: "id",
    updatedAtField: "updated_at",
    ownerField: "recipient_id",
    supportsIncremental: true,
  },
};

export const DATA_SYNC_TABLES = Object.keys(SYNC_TABLE_CAPABILITIES);

export const SYNC_TABLE_SELECT_COLUMNS: Record<string, string> = {
  profiles:
    "id, full_name, mobile_number, is_approved, is_active, mobile_verified, trial_used, subscription_start_date, subscription_end_date, role, lawyer_id, permissions, admin_tasks_layout, created_at, updated_at",
  clients: "id, name, contact_info, user_id, updated_at",
  cases:
    "id, client_id, subject, client_name, opponent_name, fee_agreement, status, tasks, notes, user_id, updated_at",
  stages:
    "id, case_id, court, case_number, stage_year, previous_stage_id, first_session_date, decision_date, decision_number, decision_summary, decision_notes, user_id, updated_at",
  sessions:
    "id, stage_id, court, case_number, date, client_name, opponent_name, postponement_reason, next_postponement_reason, is_postponed, next_session_date, assignee, stage_decision_date, user_id, updated_at",
  admin_tasks:
    "id, task, due_date, completed, importance, assignee, location, image_url, order_index, task_type, user_id, updated_at",
  appointments:
    "id, title, time, date, importance, completed, notified, reminder_time_in_minutes, assignee, user_id, updated_at",
  accounting_entries:
    "id, type, amount, date, description, client_id, case_id, client_name, user_id, updated_at",
  assistants: "name, user_id, updated_at",
  invoices:
    "id, client_id, client_name, case_id, case_subject, issue_date, due_date, tax_rate, discount, status, notes, user_id, updated_at",
  invoice_items: "id, invoice_id, description, amount, user_id, updated_at",
  case_documents:
    "id, case_id, user_id, name, type, size, added_at, storage_path, updated_at",
  site_finances:
    "id, user_id, type, payment_date, amount, description, payment_method, category, profile_full_name, updated_at",
  sync_deletions: "id, table_name, record_id, user_id, deleted_at",
  voice_tasks: "id, sender_id, title, storage_path, created_at, updated_at",
  voice_task_recipients:
    "id, voice_task_id, recipient_id, status, downloaded, downloaded_at, created_at, updated_at",
};

// Runtime cache of tables that threw a missing updated_at column error on older DBs
const runtimeUnsupportedUpdatedAtTables = new Set<string>();

export const markTableUpdatedAtUnsupported = (table: string): void => {
  runtimeUnsupportedUpdatedAtTables.add(table);
};

export const resetRuntimeTableCapabilities = (): void => {
  runtimeUnsupportedUpdatedAtTables.clear();
};

export const canUseIncrementalCursorForTable = (table: string): boolean => {
  const cap = SYNC_TABLE_CAPABILITIES[table];
  if (!cap || !cap.supportsIncremental || !cap.updatedAtField) return false;
  return !runtimeUnsupportedUpdatedAtTables.has(table);
};

export interface TableCursor {
  updatedAt: string | null;
  lastId: string | null;
}

export interface DeletionsCursor {
  lastDeletedAt: string | null;
  lastDeletionRowId: number | null;
}

export interface SyncedRecordStamp {
  updatedAt: string;
  hash: string;
}

export interface SyncCursorState {
  version: 2;
  userId: string;
  officeOwnerId: string;
  fullSyncCompletedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  tables: Record<string, TableCursor>;
  deletions: DeletionsCursor;
  syncedVersions: Record<string, SyncedRecordStamp>;
  failedUploadDocIds?: string[];
}

export interface CursorStorageAdapter {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

const getDefaultStorage = (): CursorStorageAdapter | null => {
  try {
    if (typeof localStorage !== "undefined") {
      return localStorage;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return null;
};

export const getSyncCursorStorageKey = (
  userId: string | null | undefined,
  officeOwnerId?: string | null,
): string => {
  const u = userId || "guest";
  const o = officeOwnerId || u;
  return `smart_sync_cursor_v2_${u}_${o}`;
};

export const createEmptySyncCursor = (
  userId: string,
  officeOwnerId?: string | null,
): SyncCursorState => ({
  version: 2,
  userId,
  officeOwnerId: officeOwnerId || userId,
  fullSyncCompletedAt: null,
  lastSuccessfulSyncAt: null,
  tables: {},
  deletions: {
    lastDeletedAt: null,
    lastDeletionRowId: null,
  },
  syncedVersions: {},
  failedUploadDocIds: [],
});

export const loadSyncCursor = (
  userId: string | null | undefined,
  officeOwnerId?: string | null,
  storage: CursorStorageAdapter | null = getDefaultStorage(),
): SyncCursorState | null => {
  if (!userId || !storage) return null;
  try {
    const raw = storage.getItem(getSyncCursorStorageKey(userId, officeOwnerId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 2 || parsed.userId !== userId) {
      return null;
    }
    return {
      ...createEmptySyncCursor(userId, officeOwnerId),
      ...parsed,
      tables: parsed.tables || {},
      deletions: {
        lastDeletedAt: parsed.deletions?.lastDeletedAt || null,
        lastDeletionRowId:
          typeof parsed.deletions?.lastDeletionRowId === "number"
            ? parsed.deletions.lastDeletionRowId
            : null,
      },
      syncedVersions: parsed.syncedVersions || {},
      failedUploadDocIds: Array.isArray(parsed.failedUploadDocIds)
        ? parsed.failedUploadDocIds
        : [],
    };
  } catch {
    return null;
  }
};

export const saveSyncCursor = (
  cursor: SyncCursorState,
  storage: CursorStorageAdapter | null = getDefaultStorage(),
): boolean => {
  if (!cursor.userId || !storage) return false;
  const storageKey = getSyncCursorStorageKey(cursor.userId, cursor.officeOwnerId);
  const serialized = JSON.stringify(cursor);
  try {
    storage.setItem(storageKey, serialized);
    return true;
  } catch (e: any) {
    const isQuotaError =
      e?.name === "QuotaExceededError" ||
      String(e).includes("QuotaExceededError") ||
      String(e).includes("Exceeded");
    if (
      isQuotaError &&
      typeof localStorage !== "undefined" &&
      storage === localStorage
    ) {
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && k.startsWith("auto_backup_data_")) {
            localStorage.removeItem(k);
          }
        }
        storage.setItem(storageKey, serialized);
        return true;
      } catch (retryErr) {
        console.warn(
          "Failed to persist sync cursor even after trimming backup cache:",
          retryErr,
        );
      }
    } else {
      console.warn("Failed to persist sync cursor:", e);
    }
    return false;
  }
};

export const clearSyncCursor = (
  userId: string | null | undefined,
  officeOwnerId?: string | null,
  storage: CursorStorageAdapter | null = getDefaultStorage(),
): void => {
  if (!userId || !storage) return;
  try {
    storage.removeItem(getSyncCursorStorageKey(userId, officeOwnerId));
  } catch {
    // Ignore
  }
};

export const normalizeTimestampIso = (
  val: Date | string | number | null | undefined,
): string => {
  if (val === null || val === undefined || val === "") return "";
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return "";
    // Normalize space separator / postgres +00 offset / variable sub-second precision
    // to a uniform UTC Date.toISOString() representation so "10:00:00+00:00" === "10:00:00.000Z"
    const normalizedInput = trimmed
      .replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/, "$1T$2")
      .replace(/([+-]\d{2})$/, "$1:00");
    const parsedDirect = Date.parse(normalizedInput);
    if (Number.isFinite(parsedDirect) && parsedDirect > 0) {
      return new Date(parsedDirect).toISOString();
    }
  }
  const ms =
    typeof val === "number" ? val : safe_revive_date(val).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms).toISOString();
};

export const computeSafeSinceIso = (
  cursorUpdatedAt: string | null | undefined,
  overlapMs: number = SYNC_CONFIG.SAFETY_OVERLAP_MS,
): string | null => {
  if (!cursorUpdatedAt) return null;
  const ms = safe_revive_date(cursorUpdatedAt).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return new Date(Math.max(0, ms - overlapMs)).toISOString();
};

export const buildPostgrestCompositeCursorFilter = (
  updatedAtField: string,
  idField: string,
  cursorUpdatedAt: string,
  cursorLastId?: string | null,
): string => {
  if (!cursorLastId) {
    return "";
  }
  const needsQuotes = /[\s,()"\\]|[^\x20-\x7E]/.test(cursorLastId);
  const formattedId = needsQuotes
    ? `"${cursorLastId.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
    : cursorLastId;
  return `${updatedAtField}.gt.${cursorUpdatedAt},and(${updatedAtField}.eq.${cursorUpdatedAt},${idField}.gt.${formattedId})`;
};

export const computeSafeDeletionLookbackId = (
  lastDeletionRowId: number | null | undefined,
  lookback: number = SYNC_CONFIG.DELETION_ID_LOOKBACK,
): number | null => {
  if (
    lastDeletionRowId === null ||
    lastDeletionRowId === undefined ||
    !Number.isFinite(lastDeletionRowId)
  ) {
    return null;
  }
  return Math.max(0, Math.floor(lastDeletionRowId) - Math.max(0, Math.floor(lookback)));
};

export const getRecordEntityId = (table: string, item: any): string => {
  if (typeof item === "string") return item;
  if (table === "assistants") {
    return String(item?.name ?? item?.id ?? "");
  }
  return String(item?.id ?? item?.name ?? "");
};

export const deduplicateRecordsById = <T = any>(
  table: string,
  rows: T[],
): T[] => {
  if (!Array.isArray(rows) || rows.length <= 1) return rows || [];
  const byId = new Map<string, T>();
  const noIdRows: T[] = [];

  for (const row of rows) {
    const id = getRecordEntityId(table, row);
    if (!id) {
      noIdRows.push(row);
      continue;
    }
    const existing: any = byId.get(id);
    if (!existing) {
      byId.set(id, row);
      continue;
    }
    const existingIso = normalizeTimestampIso(existing?.updated_at);
    const incomingIso = normalizeTimestampIso((row as any)?.updated_at);
    const existingMs = existingIso ? safe_revive_date(existingIso).getTime() : 0;
    const incomingMs = incomingIso ? safe_revive_date(incomingIso).getTime() : 0;
    if (incomingMs >= existingMs) {
      byId.set(id, row);
    }
  }

  return [...byId.values(), ...noIdRows];
};

export const deduplicateSyncDeletions = (
  deletions: SyncDeletion[],
): SyncDeletion[] => {
  if (!Array.isArray(deletions) || deletions.length === 0) return [];
  const byTarget = new Map<string, SyncDeletion>();

  for (const d of deletions) {
    if (!d) continue;
    const targetKey = `${d.table_name}:${d.record_id}:${d.user_id || ""}`;
    const existingTarget = byTarget.get(targetKey);
    if (!existingTarget) {
      byTarget.set(targetKey, d);
    } else {
      const existingId = typeof existingTarget.id === "number" ? existingTarget.id : 0;
      const incomingId = typeof d.id === "number" ? d.id : 0;
      const existingMs = safe_revive_date(existingTarget.deleted_at || 0).getTime();
      const incomingMs = safe_revive_date(d.deleted_at || 0).getTime();
      if (incomingId > existingId || (incomingId === existingId && incomingMs > existingMs)) {
        byTarget.set(targetKey, d);
      }
    }
  }

  return Array.from(byTarget.values()).sort((a, b) => {
    const aId = typeof a.id === "number" ? a.id : 0;
    const bId = typeof b.id === "number" ? b.id : 0;
    if (aId !== bId) return aId - bId;
    return (
      safe_revive_date(a.deleted_at || 0).getTime() -
      safe_revive_date(b.deleted_at || 0).getTime()
    );
  });
};

const stableNormalizeForHash = (val: any): any => {
  if (val === undefined || val === null || val === "") return undefined;
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) {
    return val
      .map(stableNormalizeForHash)
      .map((entry) => (entry === undefined ? null : entry));
  }
  if (typeof val === "object") {
    const sorted: Record<string, any> = {};
    for (const k of Object.keys(val).sort()) {
      const normalized = stableNormalizeForHash(val[k]);
      // Omit null, undefined, and empty string properties uniformly so
      // Postgres nullable NULL columns and migrated empty strings hash identically
      if (normalized === undefined) continue;
      sorted[k] = normalized;
    }
    return sorted;
  }
  return val;
};

const legacyStableNormalizeForHash = (val: any): any => {
  if (val === undefined || val === null) return null;
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return val.map(legacyStableNormalizeForHash);
  if (typeof val === "object") {
    const sorted: Record<string, any> = {};
    for (const k of Object.keys(val).sort()) {
      const v = val[k];
      if (v === undefined) continue;
      sorted[k] = legacyStableNormalizeForHash(v);
    }
    return sorted;
  }
  return val;
};

const fnv1aHash = (str: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};

const TABLES_WITH_CREATED_AT = new Set([
  "profiles",
  "voice_tasks",
  "voice_task_recipients",
]);

const DATE_OR_TIMESTAMP_HASH_FIELDS = new Set([
  "updated_at",
  "due_date",
  "date",
  "first_session_date",
  "decision_date",
  "next_session_date",
  "stage_decision_date",
  "added_at",
  "issue_date",
  "payment_date",
  "subscription_start_date",
  "subscription_end_date",
  "downloaded_at",
  "created_at",
]);

const BOOLEAN_HASH_FIELDS = new Set([
  "completed",
  "is_postponed",
  "notified",
  "downloaded",
  "is_approved",
  "is_active",
  "mobile_verified",
  "trial_used",
]);

const NUMERIC_HASH_FIELDS = new Set([
  "amount",
  "tax_rate",
  "discount",
  "order_index",
  "reminder_time_in_minutes",
  "size",
  "stage_year",
]);

const ZERO_DEFAULT_OMIT_NUMERIC_FIELDS = new Set([
  "tax_rate",
  "discount",
  "order_index",
  "size",
]);

const canonicalizeDateOrTimestampValue = (val: any): string | undefined => {
  if (val === null || val === undefined || val === "") return undefined;
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isFinite(ms) && ms > 0 ? val.toISOString() : undefined;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return undefined;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    // Canonicalize Postgres UTC midnight TIMESTAMPTZ ("2026-12-20T00:00:00+00:00")
    // and calendar strings ("2026-12-20") to a uniform date token without timezone shifts
    const utcMidnightMatch = trimmed.match(
      /^(\d{4}-\d{2}-\d{2})[T ]00:00:00(?:\.0+)?(?:Z|\+00(?::?00)?)?$/i,
    );
    if (utcMidnightMatch) {
      return utcMidnightMatch[1];
    }
    const iso = normalizeTimestampIso(trimmed);
    return iso || trimmed;
  }
  const iso = normalizeTimestampIso(val);
  return iso || undefined;
};

const stripAdminTaskMarkers = (text: string): string =>
  text
    .replace(/<!--NO_DUE_DATE-->/g, "")
    .replace(/<!--VOICE_TASK-->/g, "")
    .replace(/<!--IMG:[\s\S]*?-->/g, "")
    .replace(/<!--AUDIO:[\s\S]*?-->/g, "")
    .trim();

const normalizeCaseEmbeddedTaskForHash = (t: any): any => {
  if (!t || typeof t !== "object") return t;
  const rawTask = typeof t.task === "string" ? stripAdminTaskMarkers(t.task) : "";
  const dueDate = canonicalizeDateOrTimestampValue(t.due_date ?? t.dueDate);
  const updatedAt = canonicalizeDateOrTimestampValue(t.updated_at ?? t.updatedAt);
  const imageUrl = t.image_url ?? t.imageUrl;
  const audioUrl = t.audio_url ?? t.audioUrl;
  const normalized: Record<string, any> = {
    id: t.id,
    task: rawTask,
    due_date: dueDate,
    importance: t.importance && t.importance !== "normal" ? t.importance : undefined,
    assignee: t.assignee,
    image_url: imageUrl,
    audio_url: audioUrl,
    updated_at: updatedAt,
  };
  if (Boolean(t.completed)) {
    normalized.completed = true;
  }
  return normalized;
};

const computeLegacySyncRecordHash = (table: string, item: any): string => {
  if (!item || typeof item !== "object") {
    return fnv1aHash(String(item ?? ""));
  }
  const sourceItem =
    table === "appointments" ? decodeAppointmentMetadata(item) : item;
  const cleaned: Record<string, any> = {};
  for (const key of Object.keys(sourceItem)) {
    if (
      key === "local_state" ||
      key === "localState" ||
      key === "has_no_due_date" ||
      key === "is_voice_task"
    ) {
      continue;
    }
    if (key === "updated_at" || key === "updatedAt") {
      const iso = normalizeTimestampIso(sourceItem[key]);
      if (iso) cleaned.updated_at = iso;
      continue;
    }
    if (key === "cases" || key === "stages" || key === "sessions" || key === "items") {
      continue;
    }
    cleaned[key] = sourceItem[key];
  }
  if (table === "admin_tasks" && typeof cleaned.task === "string") {
    cleaned.task = stripAdminTaskMarkers(cleaned.task);
  }
  const serialized = JSON.stringify(legacyStableNormalizeForHash(cleaned));
  return `${serialized.length}:${fnv1aHash(serialized)}`;
};

export const computeSyncRecordHash = (table: string, item: any): string => {
  if (!item || typeof item !== "object") {
    return fnv1aHash(String(item ?? ""));
  }
  const sourceItem =
    table === "appointments" ? decodeAppointmentMetadata(item) : item;
  // Exclude device-local fields so e.g. changing local_state on case_documents
  // from pending_download -> synced never falsely marks the record dirty for upload
  const cleaned: Record<string, any> = {};
  for (const key of Object.keys(sourceItem)) {
    if (
      key === "local_state" ||
      key === "localState" ||
      key === "has_no_due_date" ||
      key === "is_voice_task"
    ) {
      continue;
    }
    if (
      (key === "created_at" || key === "createdAt") &&
      !TABLES_WITH_CREATED_AT.has(table)
    ) {
      // Non-versioned tables don't select created_at in incremental queries;
      // omit it so SELECT * from upsert().select() matches migrated local state.
      continue;
    }
    if (table === "site_finances" && key === "profile_full_name") {
      continue;
    }
    if (key === "updated_at" || key === "updatedAt") {
      const iso = normalizeTimestampIso(sourceItem[key]);
      if (iso) cleaned.updated_at = iso;
      continue;
    }
    if (key === "cases" || key === "stages" || key === "sessions" || key === "items") {
      // Flat tables store hierarchy via foreign keys; ignore nested UI arrays if present
      continue;
    }

    const canonicalKey = key === "updatedAt" ? "updated_at" : key === "createdAt" ? "created_at" : key;
    const rawVal = sourceItem[key];

    if (DATE_OR_TIMESTAMP_HASH_FIELDS.has(canonicalKey)) {
      const normalizedDate = canonicalizeDateOrTimestampValue(rawVal);
      if (normalizedDate !== undefined) {
        cleaned[canonicalKey] = normalizedDate;
      }
      continue;
    }

    if (BOOLEAN_HASH_FIELDS.has(canonicalKey)) {
      if (Boolean(rawVal)) {
        cleaned[canonicalKey] = true;
      }
      continue;
    }

    if (NUMERIC_HASH_FIELDS.has(canonicalKey)) {
      if (rawVal === null || rawVal === undefined || rawVal === "") {
        continue;
      }
      const numVal = typeof rawVal === "number" ? rawVal : Number(rawVal);
      if (Number.isFinite(numVal)) {
        if (ZERO_DEFAULT_OMIT_NUMERIC_FIELDS.has(canonicalKey) && numVal === 0) {
          continue;
        }
        cleaned[canonicalKey] = numVal;
      }
      continue;
    }

    if (table === "cases" && canonicalKey === "tasks" && Array.isArray(rawVal)) {
      const normTasks = rawVal.map(normalizeCaseEmbeddedTaskForHash);
      if (normTasks.length > 0) {
        cleaned.tasks = normTasks;
      }
      continue;
    }

    if (table === "cases" && canonicalKey === "notes" && Array.isArray(rawVal)) {
      if (rawVal.length > 0) {
        cleaned.notes = rawVal;
      }
      continue;
    }

    cleaned[canonicalKey] = rawVal;
  }

  // Canonicalize common nullable enum/text defaults so Postgres NULL === migrated UI defaults
  if (table === "cases" && cleaned.status === "active") {
    delete cleaned.status;
  }
  if ((table === "admin_tasks" || table === "appointments") && cleaned.importance === "normal") {
    delete cleaned.importance;
  }
  if (table === "admin_tasks" && cleaned.task_type === "admin") {
    delete cleaned.task_type;
  }
  if (table === "admin_tasks" && typeof cleaned.task === "string") {
    cleaned.task = stripAdminTaskMarkers(cleaned.task);
  }
  if (table === "invoices" && cleaned.status === "draft") {
    delete cleaned.status;
  }
  if (table === "profiles" && cleaned.role === "user") {
    delete cleaned.role;
  }
  if (table === "profiles" && cleaned.admin_tasks_layout === "vertical") {
    delete cleaned.admin_tasks_layout;
  }
  if (table === "accounting_entries" && cleaned.type === "income") {
    delete cleaned.type;
  }

  const serialized = JSON.stringify(stableNormalizeForHash(cleaned) || {});
  return `h2:${serialized.length}:${fnv1aHash(serialized)}`;
};

export const makeSyncedLedgerKey = (table: string, id: string): string =>
  `${table}:${id}`;

export const updateTableCursorFromRows = (
  prevCursor: TableCursor | undefined,
  rows: any[],
  table: string,
): TableCursor => {
  let maxMs = prevCursor?.updatedAt
    ? safe_revive_date(prevCursor.updatedAt).getTime()
    : 0;
  let maxIso: string | null = prevCursor?.updatedAt || null;
  let maxId: string | null = prevCursor?.lastId || null;

  for (const row of rows || []) {
    const iso = normalizeTimestampIso(row?.updated_at);
    const id = getRecordEntityId(table, row);
    if (!iso) continue;
    const ms = safe_revive_date(iso).getTime();
    if (ms > maxMs || (ms === maxMs && id > (maxId || ""))) {
      maxMs = ms;
      maxIso = iso;
      maxId = id || maxId;
    }
  }

  return {
    updatedAt: maxIso,
    lastId: maxId,
  };
};

export const updateDeletionsCursorFromRows = (
  prevCursor: DeletionsCursor | undefined,
  deletions: SyncDeletion[],
): DeletionsCursor => {
  let lastDeletedAt = prevCursor?.lastDeletedAt || null;
  let lastDeletedMs = lastDeletedAt ? safe_revive_date(lastDeletedAt).getTime() : 0;
  let lastRowId = prevCursor?.lastDeletionRowId ?? null;

  for (const d of deletions || []) {
    if (typeof d.id === "number" && (lastRowId === null || d.id > lastRowId)) {
      lastRowId = d.id;
    }
    const iso = normalizeTimestampIso(d.deleted_at);
    if (iso) {
      const ms = safe_revive_date(iso).getTime();
      if (ms > lastDeletedMs) {
        lastDeletedMs = ms;
        lastDeletedAt = iso;
      }
    }
  }

  return {
    lastDeletedAt,
    lastDeletionRowId: lastRowId,
  };
};

export const buildSyncedLedgerEntriesForTable = (
  table: string,
  items: any[],
  existingLedger: Record<string, SyncedRecordStamp> = {},
): Record<string, SyncedRecordStamp> => {
  const next = { ...existingLedger };
  for (const item of items || []) {
    if (
      table === "case_documents" &&
      (item?.local_state === "pending_upload" || item?.local_state === "error")
    ) {
      continue;
    }
    const id = getRecordEntityId(table, item);
    if (!id) continue;
    next[makeSyncedLedgerKey(table, id)] = {
      updatedAt: normalizeTimestampIso(item?.updated_at),
      hash: computeSyncRecordHash(table, item),
    };
  }
  return next;
};

export const isLocalRecordDirtyAgainstLedger = (
  table: string,
  localItem: any,
  syncedVersions?: Record<string, SyncedRecordStamp>,
): boolean => {
  if (!syncedVersions) return true;
  const id = getRecordEntityId(table, localItem);
  if (!id) return false;
  const stamp = syncedVersions[makeSyncedLedgerKey(table, id)];
  if (!stamp) return true;

  const localIso = normalizeTimestampIso(localItem?.updated_at);
  const stampIso = normalizeTimestampIso(stamp.updatedAt);

  if (stamp.hash.startsWith("h2:")) {
    const localHash = computeSyncRecordHash(table, localItem);
    if (localHash !== stamp.hash) return true;
  } else {
    // Legacy v1 stamp compatibility: match either exact legacy hash or exact timestamp equivalence
    const legacyHash = computeLegacySyncRecordHash(table, localItem);
    if (legacyHash !== stamp.hash) {
      if (!localIso || !stampIso || localIso !== stampIso) {
        return true;
      }
    }
  }

  if (localIso && stampIso) {
    const localMs = safe_revive_date(localIso).getTime();
    const stampMs = safe_revive_date(stampIso).getTime();
    if (localMs > stampMs) return true;
  }

  return false;
};

export type LocalRecordSyncState = "new" | "modified" | "unchanged";

export const classifyLocalRecordSyncState = (
  table: string,
  localItem: any,
  syncedVersions?: Record<string, SyncedRecordStamp>,
  explicitDirtyIds?: Set<string>,
): LocalRecordSyncState => {
  const id = getRecordEntityId(table, localItem);
  if (!id) return "unchanged";
  if (!syncedVersions) return "new";
  const stamp = syncedVersions[makeSyncedLedgerKey(table, id)];
  if (!stamp) return "new";
  if (explicitDirtyIds?.has(id)) return "modified";
  return isLocalRecordDirtyAgainstLedger(table, localItem, syncedVersions)
    ? "modified"
    : "unchanged";
};

export const decideSyncExecutionMode = (params: {
  cursor: SyncCursorState | null;
  forceFull?: boolean;
  isLocalEffectivelyEmpty?: boolean;
  isOnline?: boolean;
}): SyncExecutionMode => {
  if (params.forceFull) return "full";
  if (!params.cursor || !params.cursor.fullSyncCompletedAt) return "full";
  if (params.isLocalEffectivelyEmpty) return "full";
  return "incremental";
};

export async function runBoundedConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  shouldStop?: () => boolean,
): Promise<R[]> {
  const results: R[] = [];
  const concurrency = Math.max(1, Math.min(limit, items.length || 1));
  let cursor = 0;

  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      if (shouldStop?.()) break;
      const idx = cursor++;
      if (idx >= items.length) break;
      const res = await worker(items[idx], idx);
      results[idx] = res;
    }
  });

  await Promise.all(workers);
  return results;
}

export type DirtyRecordMapLike = Record<string, string[]>;

export const getPendingDirtyQueueStorageKey = (
  userId: string | null | undefined,
): string => (userId ? `lawyerBusinessManagementData_${userId}_pending_dirty_queue` : "lawyerBusinessManagementData_pending_dirty_queue");

export const hasDirtyRecordsInMap = (
  map?: DirtyRecordMapLike | null,
): boolean => {
  if (!map) return false;
  return Object.values(map).some((ids) => Array.isArray(ids) && ids.length > 0);
};

export const mergeDirtyRecordMaps = (
  base?: DirtyRecordMapLike | null,
  extra?: DirtyRecordMapLike | null,
): DirtyRecordMapLike => {
  const result: DirtyRecordMapLike = {};
  const append = (src?: DirtyRecordMapLike | null) => {
    if (!src) return;
    for (const [tbl, ids] of Object.entries(src)) {
      if (!Array.isArray(ids) || ids.length === 0) continue;
      const set = new Set(result[tbl] || []);
      ids.forEach((id) => {
        if (id !== undefined && id !== null && String(id) !== "") {
          set.add(String(id));
        }
      });
      if (set.size > 0) {
        result[tbl] = Array.from(set);
      }
    }
  };
  append(base);
  append(extra);
  return result;
};

export const removeClearedDirtyRecords = (
  current: DirtyRecordMapLike | null | undefined,
  clearedByTable?: DirtyRecordMapLike,
): DirtyRecordMapLike => {
  if (!clearedByTable) return {};
  if (!current) return {};
  const next: DirtyRecordMapLike = { ...current };
  for (const [tbl, clearedIds] of Object.entries(clearedByTable)) {
    if (!next[tbl]) continue;
    const clearedSet = new Set(clearedIds.map(String));
    const remaining = next[tbl].filter((id) => !clearedSet.has(String(id)));
    if (remaining.length > 0) next[tbl] = remaining;
    else delete next[tbl];
  }
  return next;
};

export type SyncTriggerSource =
  | "app_open"
  | "idle_timer"
  | "local_mutation"
  | "realtime_event"
  | "reconnect"
  | "realtime_reconnect"
  | "foreground_resume"
  | "manual_button";

export interface EventDrivenTriggerInput {
  trigger: SyncTriggerSource;
  isOnline: boolean;
  isAuthenticated: boolean;
  isSyncPaused?: boolean;
  isAutoSyncEnabled?: boolean;
  isAdminViewingOtherUser?: boolean;
  cursor: SyncCursorState | null;
  isLocalEffectivelyEmpty?: boolean;
  hasPendingLocalChanges: boolean;
  realtimeHealthy?: boolean;
  hadMissedOfflineGap?: boolean;
  hasRealtimeHint?: boolean;
}

export interface EventDrivenTriggerDecision {
  shouldSync: boolean;
  direction: "bidirectional" | "push" | "pull" | "none";
  mode: SyncExecutionMode | "none";
  reason: string;
}

export const decideEventDrivenTrigger = (
  input: EventDrivenTriggerInput,
): EventDrivenTriggerDecision => {
  if (!input.isAuthenticated) {
    return { shouldSync: false, direction: "none", mode: "none", reason: "unauthenticated" };
  }

  if (input.trigger === "idle_timer") {
    return { shouldSync: false, direction: "none", mode: "none", reason: "periodic_sync_disabled" };
  }

  if (input.trigger === "manual_button") {
    if (!input.isOnline) {
      return { shouldSync: false, direction: "none", mode: "none", reason: "offline" };
    }
    return {
      shouldSync: true,
      direction: "bidirectional",
      mode: decideSyncExecutionMode({
        cursor: input.cursor,
        isLocalEffectivelyEmpty: input.isLocalEffectivelyEmpty,
      }),
      reason: "manual_user_request",
    };
  }

  if (input.isSyncPaused) {
    return { shouldSync: false, direction: "none", mode: "none", reason: "sync_paused" };
  }

  if (!input.isOnline) {
    return { shouldSync: false, direction: "none", mode: "none", reason: "offline_queued_locally" };
  }

  if (input.trigger === "local_mutation") {
    if (input.isAutoSyncEnabled === false) {
      return { shouldSync: false, direction: "none", mode: "none", reason: "auto_sync_disabled" };
    }
    if (!input.hasPendingLocalChanges) {
      return { shouldSync: false, direction: "none", mode: "none", reason: "no_local_changes" };
    }
    return {
      shouldSync: true,
      direction: "push",
      mode: decideSyncExecutionMode({
        cursor: input.cursor,
        isLocalEffectivelyEmpty: input.isLocalEffectivelyEmpty,
      }),
      reason: "local_mutation_push",
    };
  }

  if (input.trigger === "realtime_event") {
    if (!input.hasRealtimeHint) {
      return { shouldSync: false, direction: "none", mode: "none", reason: "empty_realtime_hint" };
    }
    return {
      shouldSync: true,
      direction: "pull",
      mode: decideSyncExecutionMode({
        cursor: input.cursor,
        isLocalEffectivelyEmpty: input.isLocalEffectivelyEmpty,
      }),
      reason: "realtime_record_change",
    };
  }

  if (input.trigger === "reconnect" || input.trigger === "realtime_reconnect") {
    const mode = decideSyncExecutionMode({
      cursor: input.cursor,
      isLocalEffectivelyEmpty: input.isLocalEffectivelyEmpty,
    });
    if (input.hasPendingLocalChanges) {
      return {
        shouldSync: true,
        direction: "bidirectional",
        mode,
        reason: "reconnect_with_pending_changes",
      };
    }
    return {
      shouldSync: true,
      direction: "pull",
      mode,
      reason: "reconnect_catchup",
    };
  }

  if (input.trigger === "foreground_resume") {
    if (input.hasPendingLocalChanges && input.isAutoSyncEnabled !== false) {
      return {
        shouldSync: true,
        direction: "push",
        mode: decideSyncExecutionMode({
          cursor: input.cursor,
          isLocalEffectivelyEmpty: input.isLocalEffectivelyEmpty,
        }),
        reason: "foreground_pending_local_push",
      };
    }
    if (!input.realtimeHealthy || input.hadMissedOfflineGap) {
      return {
        shouldSync: true,
        direction: "pull",
        mode: decideSyncExecutionMode({
          cursor: input.cursor,
          isLocalEffectivelyEmpty: input.isLocalEffectivelyEmpty,
        }),
        reason: "foreground_realtime_catchup",
      };
    }
    return {
      shouldSync: false,
      direction: "none",
      mode: "none",
      reason: "foreground_realtime_healthy_skip",
    };
  }

  // app_open
  if (input.isAdminViewingOtherUser) {
    return {
      shouldSync: true,
      direction: "pull",
      mode: "full",
      reason: "admin_viewing_office",
    };
  }
  if (!input.cursor?.fullSyncCompletedAt || input.isLocalEffectivelyEmpty) {
    return {
      shouldSync: true,
      direction: "pull",
      mode: "full",
      reason: "initial_device_bootstrap",
    };
  }
  if (input.hasPendingLocalChanges && input.isAutoSyncEnabled !== false) {
    return {
      shouldSync: true,
      direction: "push",
      mode: "incremental",
      reason: "app_open_pending_local_push",
    };
  }
  return {
    shouldSync: false,
    direction: "none",
    mode: "none",
    reason: "app_open_no_changes",
  };
};

export interface RealtimeEventHintInput {
  recordId?: string;
  eventType?: "INSERT" | "UPDATE" | "DELETE" | string;
  newRecord?: any;
  oldRecord?: any;
}

export interface RealtimeFlushDetails {
  hintedTables: string[];
  hintedRecordIdsByTable: Record<string, string[]>;
  deletionHints: SyncDeletion[];
}

export interface RealtimeSchedulerOptions {
  debounceMs?: number;
  onFlush: (hintedTables: string[], details?: RealtimeFlushDetails) => Promise<void> | void;
  isSyncRunning: () => boolean;
}

export interface RealtimeSyncScheduler {
  notifyEvent: (tableName?: string, hint?: RealtimeEventHintInput) => void;
  notifySyncFinished: (wasCancelled: boolean) => void;
  cancel: () => void;
  getStats: () => {
    eventsReceived: number;
    flushesTriggered: number;
    preventedDuplicateSyncs: number;
    coalescedRecordsCount: number;
    pendingFollowUp: boolean;
  };
}

export const createRealtimeSyncScheduler = ({
  debounceMs = SYNC_CONFIG.REALTIME_DEBOUNCE_MS,
  onFlush,
  isSyncRunning,
}: RealtimeSchedulerOptions): RealtimeSyncScheduler => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingFollowUp = false;
  const hintedTables = new Set<string>();
  const fullTableHints = new Set<string>();
  const recordIdsByTable = new Map<string, Set<string>>();
  const deletionHintsByKey = new Map<string, SyncDeletion>();
  let eventsReceived = 0;
  let flushesTriggered = 0;
  let preventedDuplicateSyncs = 0;
  let coalescedRecordsCount = 0;

  const scheduleFlush = () => {
    if (timer) {
      clearTimeout(timer);
      preventedDuplicateSyncs += 1;
    }
    timer = setTimeout(() => {
      timer = null;
      if (isSyncRunning()) {
        pendingFollowUp = true;
        preventedDuplicateSyncs += 1;
        return;
      }
      const tables = Array.from(hintedTables);
      const hintedRecordIdsByTable: Record<string, string[]> = {};
      for (const [tbl, idSet] of recordIdsByTable.entries()) {
        if (!fullTableHints.has(tbl) && idSet.size > 0) {
          hintedRecordIdsByTable[tbl] = Array.from(idSet);
        }
      }
      const deletionHints = Array.from(deletionHintsByKey.values());

      hintedTables.clear();
      fullTableHints.clear();
      recordIdsByTable.clear();
      deletionHintsByKey.clear();
      pendingFollowUp = false;
      flushesTriggered += 1;
      void onFlush(tables, {
        hintedTables: tables,
        hintedRecordIdsByTable,
        deletionHints,
      });
    }, debounceMs);
  };

  return {
    notifyEvent: (tableName?: string, hint?: RealtimeEventHintInput) => {
      eventsReceived += 1;
      if (tableName) {
        if (tableName === "sync_deletions" && hint?.newRecord) {
          const rec = hint.newRecord;
          const delTable = String(rec.table_name || "");
          const delId = String(rec.record_id || "");
          if (delTable && delId) {
            hintedTables.add("sync_deletions");
            const delKey = `${delTable}:${delId}`;
            if (deletionHintsByKey.has(delKey)) {
              coalescedRecordsCount += 1;
            }
            deletionHintsByKey.set(delKey, {
              id: typeof rec.id === "number" ? rec.id : 0,
              table_name: delTable,
              record_id: delId,
              user_id: rec.user_id || "",
              deleted_at: rec.deleted_at || new Date().toISOString(),
            });
          } else {
            hintedTables.add("sync_deletions");
            fullTableHints.add("sync_deletions");
          }
        } else if (hint?.eventType === "DELETE") {
          const deletedRec = hint.oldRecord || hint.newRecord;
          const recId =
            hint.recordId ||
            (deletedRec ? getRecordEntityId(tableName, deletedRec) : "");
          hintedTables.add("sync_deletions");
          if (recId) {
            const delKey = `${tableName}:${recId}`;
            if (deletionHintsByKey.has(delKey)) {
              coalescedRecordsCount += 1;
            }
            deletionHintsByKey.set(delKey, {
              id: 0,
              table_name: tableName,
              record_id: recId,
              user_id: deletedRec?.user_id || "",
              deleted_at: new Date().toISOString(),
            });
          } else {
            fullTableHints.add("sync_deletions");
          }
        } else {
          hintedTables.add(tableName);
          const rawRec = hint?.newRecord ?? hint?.oldRecord;
          const recId =
            hint?.recordId ||
            (rawRec ? getRecordEntityId(tableName, rawRec) : "");
          if (recId) {
            let idSet = recordIdsByTable.get(tableName);
            if (!idSet) {
              idSet = new Set<string>();
              recordIdsByTable.set(tableName, idSet);
            }
            if (idSet.has(recId)) {
              coalescedRecordsCount += 1;
            } else {
              idSet.add(recId);
            }
          } else {
            fullTableHints.add(tableName);
          }
        }
      }
      if (isSyncRunning()) {
        pendingFollowUp = true;
        preventedDuplicateSyncs += 1;
        return;
      }
      scheduleFlush();
    },
    notifySyncFinished: (wasCancelled: boolean) => {
      if (wasCancelled) {
        pendingFollowUp = false;
        hintedTables.clear();
        fullTableHints.clear();
        recordIdsByTable.clear();
        deletionHintsByKey.clear();
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        return;
      }
      if (pendingFollowUp && !isSyncRunning()) {
        pendingFollowUp = false;
        scheduleFlush();
      }
    },
    cancel: () => {
      pendingFollowUp = false;
      hintedTables.clear();
      fullTableHints.clear();
      recordIdsByTable.clear();
      deletionHintsByKey.clear();
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    getStats: () => ({
      eventsReceived,
      flushesTriggered,
      preventedDuplicateSyncs,
      coalescedRecordsCount,
      pendingFollowUp,
    }),
  };
};

export interface SyncMetricsSnapshot {
  mode: SyncExecutionMode;
  supabaseRequests: number;
  recordsDownloaded: number;
  recordsUploaded: number;
  deletionsFetched: number;
  documentsUploaded: number;
  documentsDownloaded: number;
  durationMs: number;
  bytesTransferredApprox: number;
  duplicateSyncsPrevented: number;
}

export interface SyncCycleDiagnostics {
  cycleId: number;
  reason: string;
  mode: SyncExecutionMode;
  direction: "bidirectional" | "push" | "pull";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  scannedLocalCount: number;
  newRecordsCount: number;
  modifiedRecordsCount: number;
  unchangedRecordsCount: number;
  plannedUploadCount: number;
  confirmedUploadedCount: number;
  failedUploadCount: number;
  downloadedCount: number;
  deletionsFetchedCount: number;
  confirmedDeletedCount: number;
  outcome: "completed" | "partial" | "cancelled" | "skipped" | "error";
}

export const formatSyncDiagnosticsSummary = (d: SyncCycleDiagnostics): string =>
  `دورة #${d.cycleId} (${d.reason}) | مفحوص: ${d.scannedLocalCount} (جديد: ${d.newRecordsCount}، معدّل: ${d.modifiedRecordsCount}، غير متغير: ${d.unchangedRecordsCount}) | مرفوع مؤكد: ${d.confirmedUploadedCount}/${d.plannedUploadCount} (فشل: ${d.failedUploadCount}) | مجلوب: ${d.downloadedCount} | حذوفات: ${d.confirmedDeletedCount} | المدة: ${d.durationMs}ms`;

export const calculateBackoffWithJitter = (
  attempt: number,
  baseMs: number = 400,
  maxMs: number = 8000,
): number => {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, attempt));
  const jitter = Math.random() * (exp * 0.3);
  return Math.floor(exp + jitter);
};

export interface LookupCacheEntry<T> {
  data: T;
  timestamp: number;
}

export class SmartLookupCache {
  private cache = new Map<string, LookupCacheEntry<any>>();

  get<T>(key: string, ttlMs: number = 10 * 60 * 1000): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > ttlMs) {
      this.cache.delete(key);
      return null;
    }
    return entry.data as T;
  }

  set<T>(key: string, data: T): void {
    this.cache.set(key, {
      data,
      timestamp: Date.now(),
    });
  }

  invalidate(key?: string): void {
    if (key) this.cache.delete(key);
    else this.cache.clear();
  }
}

export const globalLookupCache = new SmartLookupCache();

export class CrossTabSyncMutex {
  private inMemoryLocked = false;
  private activeToken = 0;

  async runExclusive<T>(
    lockName: string,
    operation: () => Promise<T>,
    timeoutMs: number = SYNC_CONFIG.SYNC_MUTEX_TIMEOUT_MS,
    onTimeout?: () => void,
  ): Promise<{ acquired: boolean; result?: T; error?: any }> {
    if (this.inMemoryLocked) {
      return { acquired: false };
    }

    this.inMemoryLocked = true;
    const myToken = ++this.activeToken;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const opPromise = Promise.resolve().then(() => operation());
    // Ensure late rejection after timeout or race settlement never triggers an unhandledrejection
    opPromise.catch(() => {});

    try {
      const res = await Promise.race([
        opPromise,
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            try {
              onTimeout?.();
            } catch {
              // Ignore cleanup errors on timeout
            }
            reject(new Error(`Sync mutex timeout after ${timeoutMs}ms`));
          }, timeoutMs);
        }),
      ]);
      return { acquired: true, result: res };
    } catch (err) {
      return { acquired: true, error: err };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (this.activeToken === myToken) {
        this.inMemoryLocked = false;
      }
    }
  }

  isLocked(): boolean {
    return this.inMemoryLocked;
  }

  releaseLock(): void {
    this.activeToken += 1;
    this.inMemoryLocked = false;
  }
}

export const globalSyncMutex = new CrossTabSyncMutex();

