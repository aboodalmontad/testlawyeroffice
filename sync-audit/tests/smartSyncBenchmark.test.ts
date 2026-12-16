import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  get_initial_deleted_ids,
  type AppData,
  type DeletedIds,
  type SyncDeletion,
} from "../types";
import {
  check_supabase_schema,
  delete_data_from_supabase,
  fetch_data_from_supabase,
  fetch_deletions_from_supabase,
  transform_remote_to_local,
  upsert_data_to_supabase,
} from "../hooks/useOnlineData";
import {
  executeSmartSyncCycle,
  flattenAppDataForSync,
} from "../hooks/useSync";
import { diffFlatTableForSync } from "../utils/syncSessionUtils";
import {
  buildSyncedLedgerEntriesForTable,
  classifyLocalRecordSyncState,
  computeSyncRecordHash,
  createEmptySyncCursor,
  createRealtimeSyncScheduler,
  CrossTabSyncMutex,
  CursorStorageAdapter,
  decideEventDrivenTrigger,
  getPendingDirtyQueueStorageKey,
  hasDirtyRecordsInMap,
  loadSyncCursor,
  mergeDirtyRecordMaps,
  removeClearedDirtyRecords,
  resetRuntimeTableCapabilities,
  saveSyncCursor,
  SYNC_CONFIG,
  SyncCursorState,
} from "../utils/smartSync";

interface MetricsCounter {
  httpRequests: number;
  rowsDownloaded: number;
  rowsUploaded: number;
  deletionsFetched: number;
  bytesTransferred: number;
  rpcCalls: number;
}

class MemoryCursorStorage implements CursorStorageAdapter {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

interface MockDbTables {
  [table: string]: any[];
}

function createMockSupabase(options: {
  sessionUser: { id: string; email?: string };
  initialTables: MockDbTables;
  simulateMissingUpdatedAtTables?: Set<string>;
  dropUpsertedIdsFromResponse?: Set<string>;
  simulateRpcDeletionLogFailureTables?: Set<string>;
  simulateRpcDeleteRowFailureTables?: Set<string>;
  simulateFetchFailureTables?: Set<string>;
  simulateDeletionFetchFailure?: boolean;
  simulateUpsertFailureTables?: Set<string>;
  simulateUpsertFailureRecordIds?: Set<string>;
  deferredDeletionRows?: any[];
}) {
  const db: MockDbTables = {};
  for (const [k, v] of Object.entries(options.initialTables)) {
    db[k] = v.map((item) => ({ ...item }));
  }

  const metrics: MetricsCounter = {
    httpRequests: 0,
    rowsDownloaded: 0,
    rowsUploaded: 0,
    deletionsFetched: 0,
    bytesTransferred: 0,
    rpcCalls: 0,
  };

  let deletionAutoId =
    Math.max(
      (db.sync_deletions || []).reduce(
        (max, r) => (typeof r.id === "number" && r.id > max ? r.id : max),
        0,
      ),
      (options.deferredDeletionRows || []).reduce(
        (max, r) => (typeof r.id === "number" && r.id > max ? r.id : max),
        0,
      ),
    ) + 1;

  const missingUpdatedAt = options.simulateMissingUpdatedAtTables || new Set<string>();
  const droppedUpsertIds = options.dropUpsertedIdsFromResponse || new Set<string>();
  const failRpcLogTables = options.simulateRpcDeletionLogFailureTables || new Set<string>();
  const failRpcDeleteTables = options.simulateRpcDeleteRowFailureTables || new Set<string>();
  const failFetchTables = options.simulateFetchFailureTables || new Set<string>();
  const failUpsertTables = options.simulateUpsertFailureTables || new Set<string>();
  const failUpsertRecordIds = options.simulateUpsertFailureRecordIds || new Set<string>();
  let failDeletionsFetch = Boolean(options.simulateDeletionFetchFailure);
  let pendingDeferredDeletions: any[] = (options.deferredDeletionRows || []).map((r) => ({ ...r }));
  let currentSessionUser = { ...options.sessionUser };

  const splitTopLevelComma = (expr: string): string[] => {
    const parts: string[] = [];
    let current = "";
    let depth = 0;
    let inQuotes = false;
    for (let i = 0; i < expr.length; i++) {
      const ch = expr[i];
      if (ch === '"' && expr[i - 1] !== "\\") {
        inQuotes = !inQuotes;
        current += ch;
      } else if (!inQuotes && ch === "(") {
        depth++;
        current += ch;
      } else if (!inQuotes && ch === ")") {
        depth = Math.max(0, depth - 1);
        current += ch;
      } else if (!inQuotes && depth === 0 && ch === ",") {
        if (current.trim()) parts.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
  };

  const unquotePostgrestVal = (v: string): string => {
    const t = v.trim();
    if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) {
      return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    return t;
  };

  const compareFilterValues = (rv: any, rawVal: string, op: "eq" | "gt" | "gte"): boolean => {
    const target = unquotePostgrestVal(rawVal);
    if (rv === null || rv === undefined) return false;
    const isDateLike =
      /^\d{4}-\d{2}-\d{2}[T ]/.test(target) &&
      (typeof rv === "string" || rv instanceof Date);
    if (isDateLike) {
      const rMs = new Date(rv).getTime();
      const tMs = new Date(target).getTime();
      if (Number.isFinite(rMs) && Number.isFinite(tMs)) {
        if (op === "eq") return rMs === tMs;
        if (op === "gt") return rMs > tMs;
        if (op === "gte") return rMs >= tMs;
      }
    }
    if (typeof rv === "number" && /^-?\d+(\.\d+)?$/.test(target)) {
      const rn = rv;
      const tn = Number(target);
      if (op === "eq") return rn === tn;
      if (op === "gt") return rn > tn;
      return rn >= tn;
    }
    const rs = String(rv);
    if (op === "eq") return rs === target;
    if (op === "gt") return rs > target;
    return rs >= target;
  };

  const evalPostgrestClause = (
    row: any,
    clause: string,
    checkedCols?: string[],
  ): boolean => {
    const trimmed = clause.trim();
    if (trimmed.startsWith("and(") && trimmed.endsWith(")")) {
      const inner = trimmed.slice(4, -1);
      return splitTopLevelComma(inner).every((sub) =>
        evalPostgrestClause(row, sub, checkedCols),
      );
    }
    if (trimmed.startsWith("or(") && trimmed.endsWith(")")) {
      const inner = trimmed.slice(3, -1);
      return splitTopLevelComma(inner).some((sub) =>
        evalPostgrestClause(row, sub, checkedCols),
      );
    }
    if (trimmed.endsWith(".is.null")) {
      const col = trimmed.slice(0, -".is.null".length);
      checkedCols?.push(col);
      return row[col] === null || row[col] === undefined;
    }
    const opMatch = trimmed.match(/^([a-zA-Z0-9_]+)\.(gte|gt|eq)\.(.*)$/);
    if (opMatch) {
      const [, col, op, val] = opMatch;
      checkedCols?.push(col);
      return compareFilterValues(row[col], val, op as "eq" | "gt" | "gte");
    }
    return false;
  };

  const matchesOrCondition = (
    row: any,
    orExpr: string,
    checkedCols?: string[],
  ): boolean => {
    return splitTopLevelComma(orExpr).some((part) =>
      evalPostgrestClause(row, part, checkedCols),
    );
  };

  const makeQueryBuilder = (table: string) => {
    const state = {
      op: "select" as "select" | "upsert" | "update" | "delete" | "insert",
      filters: [] as Array<(row: any) => boolean>,
      checkedCols: [] as string[],
      orderCols: [] as Array<{ col: string; ascending: boolean }>,
      rangeFrom: 0,
      rangeTo: Infinity,
      limitCount: Infinity,
      headOnly: false,
      singleRow: false,
      payload: null as any,
      onConflict: undefined as string | undefined,
    };

    const builder: any = {
      select(_cols = "*", opts?: { head?: boolean }) {
        if (opts?.head) state.headOnly = true;
        return builder;
      },
      eq(col: string, val: any) {
        state.filters.push((r) => String(r?.[col]) === String(val));
        return builder;
      },
      neq(col: string, val: any) {
        state.filters.push((r) => String(r?.[col] ?? "") !== String(val));
        return builder;
      },
      not(col: string, op: string, val: any) {
        if (op === "is" && val === null) {
          state.filters.push((r) => r?.[col] !== null && r?.[col] !== undefined);
        }
        return builder;
      },
      in(col: string, vals: any[]) {
        const set = new Set((vals || []).map((v) => String(v)));
        state.filters.push((r) => set.has(String(r?.[col])));
        return builder;
      },
      or(expr: string) {
        // Record any referenced column in checkedCols once at query build time
        splitTopLevelComma(expr).forEach((part) => {
          const matches = part.match(/\b([a-zA-Z0-9_]+)\.(?:gte|gt|eq|is)\./g) || [];
          matches.forEach((m) => {
            const col = m.split(".")[0];
            state.checkedCols.push(col);
          });
        });
        state.filters.push((r) => matchesOrCondition(r, expr));
        return builder;
      },
      gt(col: string, val: any) {
        state.checkedCols.push(col);
        state.filters.push((r) => {
          const rv = r?.[col];
          if (rv === null || rv === undefined) return false;
          if (typeof val === "number" || typeof rv === "number") {
            return Number(rv) > Number(val);
          }
          return new Date(rv).getTime() > new Date(val).getTime();
        });
        return builder;
      },
      gte(col: string, val: any) {
        state.checkedCols.push(col);
        state.filters.push((r) => {
          const rv = r?.[col];
          if (rv === null || rv === undefined) return false;
          if (typeof val === "number" || typeof rv === "number") {
            return Number(rv) >= Number(val);
          }
          return new Date(rv).getTime() >= new Date(val).getTime();
        });
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        state.checkedCols.push(col);
        state.orderCols.push({
          col,
          ascending: opts?.ascending !== false,
        });
        return builder;
      },
      range(from: number, to: number) {
        state.rangeFrom = from;
        state.rangeTo = to;
        return builder;
      },
      limit(count: number) {
        state.limitCount = count;
        return builder;
      },
      maybeSingle() {
        state.singleRow = true;
        return builder;
      },
      upsert(rows: any[], opts?: { onConflict?: string }) {
        state.op = "upsert";
        state.payload = rows || [];
        state.onConflict = opts?.onConflict;
        return builder;
      },
      update(patch: Record<string, any>) {
        state.op = "update";
        state.payload = patch || {};
        return builder;
      },
      insert(rows: any | any[]) {
        state.op = "insert";
        state.payload = Array.isArray(rows) ? rows : [rows];
        return builder;
      },
      delete() {
        state.op = "delete";
        return builder;
      },
      async then(resolve: (val: any) => void, reject?: (err: any) => void) {
        try {
          metrics.httpRequests += 1;

          if (
            missingUpdatedAt.has(table) &&
            state.checkedCols.includes("updated_at")
          ) {
            resolve({
              data: null,
              error: {
                code: "42703",
                message: `column ${table}.updated_at does not exist`,
              },
            });
            return;
          }

          if (state.op === "select" && failFetchTables.has(table)) {
            resolve({
              data: null,
              error: {
                code: "500",
                message: `Simulated database fetch failure on ${table}`,
              },
            });
            return;
          }

          if (state.op === "select" && table === "sync_deletions" && failDeletionsFetch) {
            resolve({
              data: null,
              error: {
                code: "500",
                message: "Simulated sync_deletions fetch failure",
              },
            });
            return;
          }

          if (state.op === "upsert" && failUpsertTables.has(table)) {
            resolve({
              data: null,
              error: {
                code: "500",
                message: `Simulated upsert failure on ${table}`,
              },
            });
            return;
          }

          if (!db[table]) db[table] = [];

          if (state.op === "select") {
            if (state.headOnly) {
              resolve({ data: null, error: null, count: db[table].length });
              return;
            }
            let rows = db[table].filter((r) =>
              state.filters.every((fn) => fn(r)),
            );
            if (state.orderCols.length > 0) {
              rows = [...rows].sort((a, b) => {
                for (const { col, ascending } of state.orderCols) {
                  const av = a?.[col] ?? "";
                  const bv = b?.[col] ?? "";
                  if (av < bv) return ascending ? -1 : 1;
                  if (av > bv) return ascending ? 1 : -1;
                }
                return 0;
              });
            }
            const sliceEnd = Math.min(
              rows.length,
              state.rangeTo === Infinity ? rows.length : state.rangeTo + 1,
              state.limitCount === Infinity ? rows.length : state.limitCount,
            );
            const resultRows = rows
              .slice(state.rangeFrom, sliceEnd)
              .map((r) => ({ ...r }));

            if (table === "sync_deletions") {
              metrics.deletionsFetched += resultRows.length;
            } else {
              metrics.rowsDownloaded += resultRows.length;
            }
            metrics.bytesTransferred += Buffer.byteLength(
              JSON.stringify(resultRows),
              "utf8",
            );

            resolve({
              data: state.singleRow ? resultRows[0] || null : resultRows,
              error: null,
            });
            return;
          }

          if (state.op === "upsert") {
            const incoming = state.payload as any[];
            const pk = table === "assistants" ? "name" : "id";
            const failingRow = incoming.find((row) =>
              failUpsertRecordIds.has(String(row?.[pk])),
            );
            if (failingRow) {
              resolve({
                data: null,
                error: {
                  code: "500",
                  message: `Simulated per-record upsert failure on ${table}:${failingRow[pk]}`,
                },
              });
              return;
            }
            const returned: any[] = [];
            metrics.bytesTransferred += Buffer.byteLength(
              JSON.stringify(incoming),
              "utf8",
            );
            for (const row of incoming) {
              const copy = { ...row };
              const idx = db[table].findIndex((existing) =>
                table === "assistants"
                  ? existing.name === copy.name &&
                    existing.user_id === copy.user_id
                  : String(existing[pk]) === String(copy[pk]),
              );
              if (idx >= 0) db[table][idx] = copy;
              else db[table].push(copy);

              if (!droppedUpsertIds.has(String(copy[pk]))) {
                returned.push({ ...copy });
              }
            }
            metrics.rowsUploaded += incoming.length;
            metrics.bytesTransferred += Buffer.byteLength(
              JSON.stringify(returned),
              "utf8",
            );
            resolve({ data: returned, error: null });
            return;
          }

          if (state.op === "insert") {
            const incoming = state.payload as any[];
            const inserted: any[] = [];
            for (const row of incoming) {
              const copy = { ...row };
              if (table === "sync_deletions" && copy.id === undefined) {
                copy.id = deletionAutoId++;
              }
              db[table].push(copy);
              inserted.push(copy);
            }
            metrics.rowsUploaded += incoming.length;
            metrics.bytesTransferred += Buffer.byteLength(
              JSON.stringify(incoming),
              "utf8",
            );
            resolve({ data: inserted, error: null });
            return;
          }

          if (state.op === "update") {
            const patch = state.payload as Record<string, any>;
            const updated: any[] = [];
            db[table] = db[table].map((r) => {
              if (state.filters.every((fn) => fn(r))) {
                const next = { ...r, ...patch };
                updated.push({ ...next });
                return next;
              }
              return r;
            });
            metrics.rowsUploaded += updated.length;
            resolve({ data: updated, error: null });
            return;
          }

          if (state.op === "delete") {
            db[table] = db[table].filter(
              (r) => !state.filters.every((fn) => fn(r)),
            );
            resolve({ data: [], error: null });
            return;
          }
        } catch (err) {
          if (reject) reject(err);
        }
      },
    };
    return builder;
  };

  const atomicDeleteRpc = async (params: {
    p_table_name: string;
    p_record_id: string;
    p_user_id?: string | null;
  }) => {
    metrics.httpRequests += 1;
    metrics.rpcCalls += 1;

    const table = params?.p_table_name;
    const recordId = params?.p_record_id;
    const allowedTables = new Set([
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
      "assistants",
      "site_finances",
      "voice_tasks",
      "voice_task_recipients",
      "profiles",
    ]);

    if (!allowedTables.has(table)) {
      return {
        data: null,
        error: { message: `Table ${table} is not allowed for sync deletion` },
      };
    }

    const caller = (db.profiles || []).find((p) => p.id === currentSessionUser.id);
    const isAdmin = caller?.role === "admin";
    const isAssistant = !isAdmin && Boolean(caller?.lawyer_id);
    const effectiveOfficeId = caller?.lawyer_id || currentSessionUser.id;

    if (
      !isAdmin &&
      params?.p_user_id &&
      params.p_user_id !== effectiveOfficeId &&
      params.p_user_id !== currentSessionUser.id
    ) {
      return {
        data: null,
        error: { message: "Unauthorized deletion attempt across office boundaries" },
      };
    }

    if (isAssistant) {
      const perms = caller?.permissions || {};
      if (!caller?.is_approved || caller?.is_active === false || perms.office_approved === false) {
        return { data: null, error: { message: "Assistant is not approved or active" } };
      }
      const permByTable: Record<string, boolean> = {
        clients: Boolean(perms.can_delete_client),
        cases: Boolean(perms.can_delete_case && perms.can_view_clients),
        stages: Boolean(perms.can_delete_case && perms.can_view_clients),
        sessions: Boolean(perms.can_delete_session),
        admin_tasks: Boolean(perms.can_delete_admin_task),
        case_documents: Boolean(perms.can_delete_document),
        accounting_entries: Boolean(perms.can_delete_financial_entry),
        invoices: Boolean(perms.can_manage_invoices),
        invoice_items: Boolean(perms.can_manage_invoices),
        appointments: Boolean(perms.can_view_agenda),
      };
      if (table in permByTable && !permByTable[table]) {
        return { data: null, error: { message: `Assistant lacks delete permission for ${table}` } };
      }
      if (table === "assistants" || table === "profiles" || table === "site_finances") {
        return { data: null, error: { message: `Assistants cannot delete ${table}` } };
      }
    }

    const targetOfficeId = isAdmin
      ? params?.p_user_id || effectiveOfficeId
      : effectiveOfficeId;
    const pkCol = table === "assistants" ? "name" : "id";
    if (!db[table]) db[table] = [];
    if (!db.sync_deletions) db.sync_deletions = [];

    const matchIdx = db[table].findIndex((r) => {
      if (String(r[pkCol]) !== String(recordId)) return false;
      if (table === "profiles" || table === "site_finances") return isAdmin || r.id === targetOfficeId;
      if (table === "voice_tasks") return isAdmin || r.sender_id === currentSessionUser.id;
      if (table === "voice_task_recipients") return isAdmin || r.recipient_id === currentSessionUser.id;
      return r.user_id === targetOfficeId;
    });

    if (matchIdx < 0) {
      const otherOfficeExists = db[table].some(
        (r) => String(r[pkCol]) === String(recordId),
      );
      if (!isAdmin && otherOfficeExists) {
        return {
          data: null,
          error: { message: "Unauthorized deletion attempt: record belongs to another office" },
        };
      }
      return {
        data: {
          success: true,
          table_name: table,
          record_id: recordId,
          deleted: false,
          logged: false,
          already_deleted: true,
          logged_count: 0,
        },
        error: null,
      };
    }

    const targetRow = db[table][matchIdx];
    if (
      isAssistant &&
      caller?.permissions?.only_assigned_tasks_and_sessions &&
      (table === "sessions" || table === "admin_tasks")
    ) {
      const assignee = String(targetRow.assignee || "").trim().toLowerCase();
      const myName = String(caller.full_name || "").trim().toLowerCase();
      if (!assignee || assignee === "بدون تخصيص" || assignee === "الجميع" || assignee !== myName) {
        return {
          data: null,
          error: { message: "Unauthorized: assistant can only delete assigned records" },
        };
      }
    }

    // Begin simulated atomic transaction: snapshot rollback buffers
    const deletionsSnapshot = db.sync_deletions.map((r) => ({ ...r }));
    const deletedAt = new Date().toISOString();

    if (failRpcLogTables.has(table)) {
      db.sync_deletions = deletionsSnapshot;
      return {
        data: null,
        error: { message: `Simulated sync_deletions insert failure for ${table}` },
      };
    }

    // Insert tombstone (single authoritative path)
    if (table !== "profiles") {
      db.sync_deletions.push({
        id: deletionAutoId++,
        table_name: table,
        record_id: String(recordId),
        user_id: targetOfficeId,
        deleted_at: deletedAt,
      });
    }

    if (failRpcDeleteTables.has(table)) {
      // Atomic rollback: remove tombstone inserted above!
      db.sync_deletions = deletionsSnapshot;
      return {
        data: null,
        error: { message: `Simulated target row DELETE failure on ${table}` },
      };
    }

    db[table].splice(matchIdx, 1);

    return {
      data: {
        success: true,
        table_name: table,
        record_id: String(recordId),
        user_id: targetOfficeId,
        deleted: true,
        logged: table !== "profiles",
        already_deleted: false,
        logged_count: table === "profiles" ? 0 : 1,
        deleted_at: deletedAt,
      },
      error: null,
    };
  };

  return {
    db,
    metrics,
    setFailDeletionsFetch: (val: boolean) => {
      failDeletionsFetch = val;
    },
    setSessionUser: (user: { id: string; email?: string }) => {
      currentSessionUser = { ...user };
    },
    commitDeferredDeletions: () => {
      if (!db.sync_deletions) db.sync_deletions = [];
      db.sync_deletions.push(...pendingDeferredDeletions);
      pendingDeferredDeletions = [];
    },
    resetMetrics: () => {
      metrics.httpRequests = 0;
      metrics.rowsDownloaded = 0;
      metrics.rowsUploaded = 0;
      metrics.deletionsFetched = 0;
      metrics.bytesTransferred = 0;
      metrics.rpcCalls = 0;
    },
    client: {
      auth: {
        getSession: async () => ({
          data: {
            session: {
              user: currentSessionUser,
            },
          },
          error: null,
        }),
      },
      from: (table: string) => makeQueryBuilder(table),
      rpc: async (fnName: string, params: any) => {
        if (fnName === "atomic_delete_sync_record") {
          return atomicDeleteRpc(params);
        }
        return { data: null, error: { message: `Unknown RPC ${fnName}` } };
      },
      storage: {
        listBuckets: async () => ({ data: [{ name: "voice_tasks" }], error: null }),
        from: () => ({
          upload: async () => ({ error: null }),
          remove: async () => ({ error: null }),
          download: async () => ({ data: null, error: null }),
        }),
      },
    },
  };
}

function generate5000RecordDataset(userId = "lawyer-1"): {
  tables: MockDbTables;
  appData: AppData;
} {
  const baseTs = "2026-12-01T10:00:00.000Z";
  const baseMs = new Date(baseTs).getTime();
  const staggeredTs = (idx: number, total: number) =>
    new Date(baseMs - (total - 1 - idx) * 60_000).toISOString();

  const profile = {
    id: userId,
    full_name: "أ. عبد الله النحوي",
    role: "user",
    is_approved: true,
    is_active: true,
    updated_at: baseTs,
  };

  // 5,000 total domain records with realistic staggered historical timestamps:
  // 500 clients + 1,000 cases + 1,000 stages + 1,500 sessions + 600 admin_tasks + 400 accounting_entries
  const clients: any[] = [];
  const cases: any[] = [];
  const stages: any[] = [];
  const sessions: any[] = [];
  const admin_tasks: any[] = [];
  const accounting_entries: any[] = [];

  for (let i = 0; i < 500; i++) {
    clients.push({
      id: `client-${i}`,
      name: `موكل رقم ${i}`,
      contact_info: `0999${String(i).padStart(6, "0")}`,
      user_id: userId,
      updated_at: staggeredTs(i, 500),
    });
  }
  for (let i = 0; i < 1000; i++) {
    cases.push({
      id: `case-${i}`,
      client_id: `client-${i % 500}`,
      subject: `قضية رقم ${i}`,
      client_name: `موكل رقم ${i % 500}`,
      opponent_name: `خصم رقم ${i}`,
      fee_agreement: "100000",
      status: "active",
      tasks: [],
      notes: [],
      user_id: userId,
      updated_at: staggeredTs(i, 1000),
    });
  }
  for (let i = 0; i < 1000; i++) {
    stages.push({
      id: `stage-${i}`,
      case_id: `case-${i}`,
      court: "البداية المدنية",
      case_number: `${i + 1}/2026`,
      user_id: userId,
      updated_at: staggeredTs(i, 1000),
    });
  }
  for (let i = 0; i < 1500; i++) {
    sessions.push({
      id: `session-${i}`,
      stage_id: `stage-${i % 1000}`,
      court: "البداية المدنية",
      case_number: `${(i % 1000) + 1}/2026`,
      date: "2026-12-20",
      client_name: `موكل رقم ${i % 500}`,
      opponent_name: `خصم رقم ${i % 1000}`,
      is_postponed: false,
      user_id: userId,
      updated_at: staggeredTs(i, 1500),
    });
  }
  for (let i = 0; i < 600; i++) {
    admin_tasks.push({
      id: `task-${i}`,
      task: `مهمة إدارية رقم ${i}`,
      due_date: "2026-12-22T00:00:00.000Z",
      completed: false,
      importance: "normal",
      assignee: "بدون تخصيص",
      location: "المحكمة",
      order_index: i,
      task_type: "admin",
      user_id: userId,
      updated_at: staggeredTs(i, 600),
    });
  }
  for (let i = 0; i < 400; i++) {
    accounting_entries.push({
      id: `acc-${i}`,
      type: "income",
      amount: 50000 + i,
      date: "2026-12-01",
      description: `دفعة رقم ${i}`,
      client_id: `client-${i % 500}`,
      case_id: `case-${i % 1000}`,
      client_name: `موكل رقم ${i % 500}`,
      user_id: userId,
      updated_at: staggeredTs(i, 400),
    });
  }

  const tables: MockDbTables = {
    profiles: [profile],
    clients,
    cases,
    stages,
    sessions,
    admin_tasks,
    appointments: [],
    accounting_entries,
    assistants: [{ name: "بدون تخصيص", user_id: userId, updated_at: baseTs }],
    invoices: [],
    invoice_items: [],
    case_documents: [],
    site_finances: [],
    sync_deletions: [],
    voice_tasks: [],
    voice_task_recipients: [],
  };

  // Build hierarchical AppData
  const stageMap = new Map<string, any>();
  for (const st of stages) {
    stageMap.set(st.id, { ...st, sessions: [] });
  }
  for (const s of sessions) {
    stageMap.get(s.stage_id).sessions.push({ ...s });
  }
  const caseMap = new Map<string, any>();
  for (const cs of cases) {
    caseMap.set(cs.id, { ...cs, stages: [] });
  }
  for (const st of stageMap.values()) {
    caseMap.get(st.case_id).stages.push(st);
  }
  const clientList = clients.map((c) => ({ ...c, cases: [] as any[] }));
  const clientById = new Map(clientList.map((c) => [c.id, c]));
  for (const cs of caseMap.values()) {
    clientById.get(cs.client_id)!.cases.push(cs);
  }

  const appData: AppData = {
    clients: clientList,
    admin_tasks,
    appointments: [],
    accounting_entries,
    invoices: [],
    assistants: ["بدون تخصيص"],
    documents: [],
    profiles: [profile as any],
    site_finances: [],
    audit_logs: [],
    voice_tasks: [],
    voice_task_recipients: [],
  };

  return { tables, appData };
}

async function runLegacyFullSyncBaseline(params: {
  supabaseClient: any;
  user: any;
  localData: AppData;
  deletedIds: DeletedIds;
}) {
  await check_supabase_schema(params.supabaseClient);
  const [remoteRaw, remoteDeletions] = await Promise.all([
    fetch_data_from_supabase(params.user.id, {
      mode: "full",
      supabaseClient: params.supabaseClient,
    }),
    fetch_deletions_from_supabase(params.user.id, {
      mode: "full",
      supabaseClient: params.supabaseClient,
    }),
  ]);
  const remoteFlat = transform_remote_to_local(remoteRaw);
  const localFlat = flattenAppDataForSync(params.localData, params.user.id);
  const remoteDelSet = new Set(remoteDeletions.map((d) => d.record_id));
  const upserts: any = {};
  let upsertCount = 0;

  for (const key of Object.keys(localFlat) as (keyof typeof localFlat)[]) {
    if (key === "sync_deletions" || key === "audit_logs") continue;
    const { itemsToUpsert } = diffFlatTableForSync({
      key,
      localItems: (localFlat as any)[key] || [],
      remoteItems: (remoteFlat as any)[key] || [],
      remoteDeletionIdsSet: remoteDelSet,
      syncMode: "full",
    });
    upserts[key] = itemsToUpsert;
    upsertCount += itemsToUpsert.length;
  }

  if (upsertCount > 0) {
    await upsert_data_to_supabase(upserts, params.user, params.user.id, {
      supabaseClient: params.supabaseClient,
    });
  }
}

const emptyAppData = (): AppData => ({
  clients: [],
  admin_tasks: [],
  appointments: [],
  accounting_entries: [],
  invoices: [],
  assistants: [],
  documents: [],
  profiles: [],
  site_finances: [],
  audit_logs: [],
  voice_tasks: [],
  voice_task_recipients: [],
});

test("1) المزامنة الأولية على جهاز جديد تسترد 5000 سجل وتنشئ SyncCursorState موثوقاً", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let persistedData: AppData = emptyAppData();

  const outcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData: emptyAppData(),
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (merged) => {
        persistedData = merged;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "bidirectional" },
  );

  assert.equal(outcome.result, "completed");
  assert.equal(outcome.mode, "full");
  assert.equal(persistedData.clients.length, 500);
  assert.equal(persistedData.admin_tasks.length, 600);
  assert.ok(outcome.cursor?.fullSyncCompletedAt);
  assert.ok(outcome.cursor?.syncedVersions["clients:client-0"]);
  assert.ok(outcome.cursor?.syncedVersions["sessions:session-1499"]);
});

test("2) المزامنة اللاحقة مع 0 تغييرات تستهلك 0 صفوف منزّلة و0 صفوف مرفوعة", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (merged) => {
      localData = merged;
    },
    onDeletionsSynced: () => {},
  });

  mock.resetMetrics();

  const second = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (merged) => {
        localData = merged;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "bidirectional" },
  );

  assert.equal(second.result, "completed");
  assert.equal(second.mode, "incremental");
  // Safety overlap window (5s) re-checks only the boundary rows at cursor timestamp (<= 10 out of 5,000), 0 uploads
  assert.ok(second.fetchedRowCount <= 10);
  assert.equal(second.uploadedRowCount, 0);
  assert.ok(mock.metrics.rowsDownloaded <= 10);
  assert.equal(mock.metrics.rowsUploaded, 0);
  assert.equal(localData.clients.length, 500);
});

test("3) تعديل موكل واحد محلياً ثم المزامنة (Push) يرفع سجلاً واحداً فقط دون إرسال 5000 سجل", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (merged) => {
      localData = merged;
    },
    onDeletionsSynced: () => {},
  });

  mock.resetMetrics();

  // Edit single client locally
  const editedTime = "2026-12-02T12:00:00.000Z";
  localData = {
    ...localData,
    clients: localData.clients.map((c) =>
      c.id === "client-42"
        ? { ...c, name: "موكل معدّل محلياً", updated_at: editedTime }
        : c,
    ),
  };

  const pushOutcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: { clients: ["client-42"] },
      isDirty: true,
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (merged) => {
        localData = merged;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "push" },
  );

  assert.equal(pushOutcome.result, "completed");
  assert.equal(pushOutcome.mode, "incremental");
  assert.equal(pushOutcome.uploadedRowCount, 1);
  assert.equal(mock.metrics.rowsUploaded, 1);
  // Pre-push conflict check queries only the 1 dirty table within its 5s safety overlap (<= 1 boundary row)
  assert.ok(mock.metrics.rowsDownloaded <= 1);
  const remoteUpdated = mock.db.clients.find((c) => c.id === "client-42");
  assert.equal(remoteUpdated.name, "موكل معدّل محلياً");
});

test("4) تعديل جلسة على الخادم من جهاز آخر يُسحب تفاضلياً مع الحفاظ على الترابط الهرمي بالكامل", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (merged) => {
      localData = merged;
    },
    onDeletionsSynced: () => {},
  });

  mock.resetMetrics();

  // Remote device edits ONLY session-10
  const targetIdx = mock.db.sessions.findIndex((s) => s.id === "session-10");
  mock.db.sessions[targetIdx] = {
    ...mock.db.sessions[targetIdx],
    postponement_reason: "تعديل من جهاز آخر",
    updated_at: "2026-12-05T09:00:00.000Z",
  };

  const pullOutcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (merged) => {
        localData = merged;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "pull", hintedTables: ["sessions"] },
  );

  assert.equal(pullOutcome.result, "completed");
  assert.equal(pullOutcome.mode, "incremental");
  // Pulls session-10 update (+ at most 1 boundary row inside 5s overlap out of 1,500 sessions)
  assert.ok(pullOutcome.fetchedRowCount <= 2);
  assert.ok(mock.metrics.rowsDownloaded <= 2);
  assert.equal(localData.clients.length, 500);

  // Verify hierarchy intact (client-10 -> case-10 -> stage-10 -> session-10 has update)
  const allSessions = localData.clients.flatMap((c) =>
    c.cases.flatMap((cs) => cs.stages.flatMap((st) => st.sessions)),
  );
  assert.equal(allSessions.length, 1500);
  const pulledSession = allSessions.find((s) => s.id === "session-10");
  assert.equal(pulledSession?.postponement_reason, "تعديل من جهاز آخر");
});

test("5) مزامنة الحذف التفاضلية تجلب الحذوفات الجديدة فقط وتطبّق الحذف المتسلسل دون إعادة إحياء", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  dataset.tables.sync_deletions = [
    {
      id: 10,
      table_name: "admin_tasks",
      record_id: "very-old-task-outside-lookback",
      user_id: "lawyer-1",
      deleted_at: "2026-11-10T10:00:00.000Z",
    },
    {
      id: 300,
      table_name: "admin_tasks",
      record_id: "old-task-deleted-earlier",
      user_id: "lawyer-1",
      deleted_at: "2026-11-20T10:00:00.000Z",
    },
  ];
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  const initial = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (merged) => {
      localData = merged;
    },
    onDeletionsSynced: () => {},
  });
  assert.equal(initial.cursor?.deletions.lastDeletionRowId, 300);

  mock.resetMetrics();

  // Remote deletes client-5 and logs tombstone row id=301
  mock.db.clients = mock.db.clients.filter((c) => c.id !== "client-5");
  mock.db.sync_deletions.push({
    id: 301,
    table_name: "clients",
    record_id: "client-5",
    user_id: "lawyer-1",
    deleted_at: "2026-12-06T08:00:00.000Z",
  });

  const delPull = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (merged) => {
        localData = merged;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "pull" },
  );

  // Bounded lookback window fetches id=300..301 only, skipping old id=10 outside lookback
  assert.equal(mock.metrics.deletionsFetched, 2);
  assert.equal(delPull.cursor?.deletions.lastDeletionRowId, 301);
  assert.equal(localData.clients.some((c) => c.id === "client-5"), false);
  // Cascading check: cases belonging to client-5 must also be gone
  const orphanCases = localData.clients
    .flatMap((c) => c.cases)
    .filter((cs) => cs.client_id === "client-5");
  assert.equal(orphanCases.length, 0);
});

test("6) عدم حذف أي سجل محلي نتيجة غيابه من الاستعلام التفاضلي الجزئي وعدم إعادة رفعه", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (merged) => {
      localData = merged;
    },
    onDeletionsSynced: () => {},
  });

  // Update only client-1 remotely so client-0 and clients 2..499 are omitted from partial fetch
  mock.db.clients[1].name = "تحديث موكل 1";
  mock.db.clients[1].updated_at = "2026-12-07T10:00:00.000Z";
  mock.resetMetrics();

  const res = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (merged) => {
        localData = merged;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "bidirectional" },
  );

  assert.ok(res.fetchedRowCount <= 10);
  assert.equal(res.uploadedRowCount, 0);
  assert.equal(localData.clients.length, 500);
  assert.equal(
    localData.clients.find((c) => c.id === "client-1")?.name,
    "تحديث موكل 1",
  );
});

test("7) تساوي التوقيت updated_at عند نقطة المتابعة لا يضيّع أي سجل ومعالجة تعارض التساوي عبر Hash", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (merged) => {
      localData = merged;
    },
    onDeletionsSynced: () => {},
  });

  // Simulate another record inserted with EXACT same updated_at as the cursor max (within safety overlap)
  const exactTieTs = "2026-12-01T10:00:00.000Z";
  mock.db.admin_tasks.push({
    id: "task-zzz-tie",
    task: "مهمة بنفس التوقيت تماماً",
    due_date: "2026-12-22T00:00:00.000Z",
    completed: false,
    importance: "normal",
    assignee: "بدون تخصيص",
    location: "المحكمة",
    order_index: 999,
    task_type: "admin",
    user_id: "lawyer-1",
    updated_at: exactTieTs,
  });

  await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (merged) => {
        localData = merged;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "pull", hintedTables: ["admin_tasks"] },
  );

  assert.equal(
    localData.admin_tasks.some((t) => t.id === "task-zzz-tie"),
    true,
  );
});

test("8) تجميع أحداث Realtime وتأجيل حدث منتصف المزامنة لدورة متابعة واحدة بدون تكرار متوازٍ", async () => {
  let flushCalls: string[][] = [];
  let syncRunning = false;

  const scheduler = createRealtimeSyncScheduler({
    debounceMs: 30,
    isSyncRunning: () => syncRunning,
    onFlush: async (tables) => {
      flushCalls.push(tables);
    },
  });

  // 6 rapid bursts coalesce into 1 flush containing unique hinted tables
  scheduler.notifyEvent("clients");
  scheduler.notifyEvent("sessions");
  scheduler.notifyEvent("clients");
  scheduler.notifyEvent("sessions");
  scheduler.notifyEvent("admin_tasks");

  await new Promise((r) => setTimeout(r, 70));
  assert.equal(flushCalls.length, 1);
  assert.deepEqual(
    flushCalls[0].sort(),
    ["admin_tasks", "clients", "sessions"].sort(),
  );

  // Events arriving mid-sync are queued and trigger exactly 1 follow-up cycle
  flushCalls = [];
  syncRunning = true;
  scheduler.notifyEvent("cases");
  scheduler.notifyEvent("cases");
  scheduler.notifyEvent("invoices");
  assert.equal(scheduler.getStats().pendingFollowUp, true);

  syncRunning = false;
  scheduler.notifySyncFinished(false);
  await new Promise((r) => setTimeout(r, 70));

  assert.equal(flushCalls.length, 1);
  assert.deepEqual(flushCalls[0].sort(), ["cases", "invoices"].sort());
  assert.ok(scheduler.getStats().preventedDuplicateSyncs >= 5);
});

test("9) إيقاف المزامنة يدوياً (Cancel Mid-Sync) لا يحدّث SyncCursorState", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let active = true;

  // Trigger cancellation as soon as local persist check runs
  const outcome = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: emptyAppData(),
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    isActiveRun: () => active,
    onDataSynced: () => {
      active = false;
    },
    onDeletionsSynced: () => {},
  });

  assert.equal(outcome.result, "cancelled");
  assert.equal(loadSyncCursor("lawyer-1", "lawyer-1", storage), null);
});

test("10) فشل الحفظ المحلي في IndexedDB يمنع تقديم SyncCursorState", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();

  await assert.rejects(async () => {
    await executeSmartSyncCycle({
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData: emptyAppData(),
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: async () => {
        throw new Error("QuotaExceededError in IndexedDB");
      },
      onDeletionsSynced: () => {},
    });
  });

  assert.equal(loadSyncCursor("lawyer-1", "lawyer-1", storage), null);
});

test("11) عدم اعتبار إرسال الطلب دليلاً على الحفظ ما لم يُرجِع الخادم السجل ضمن نتيجة upsert", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  // Simulate server omitting client-99 from returned upsert select()
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
    dropUpsertedIdsFromResponse: new Set(["client-99"]),
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (merged) => {
      localData = merged;
    },
    onDeletionsSynced: () => {},
  });

  localData = {
    ...localData,
    clients: localData.clients.map((c) =>
      c.id === "client-99"
        ? { ...c, name: "تعديل غير مؤكد", updated_at: "2026-12-08T10:00:00.000Z" }
        : c,
    ),
  };

  let commitPreserveDirty = false;
  const pushOutcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: { clients: ["client-99"] },
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (merged, opts) => {
        localData = merged;
        commitPreserveDirty = Boolean(opts?.preserveDirty);
      },
      onDeletionsSynced: () => {},
    },
    { direction: "push" },
  );

  assert.equal(commitPreserveDirty, true);
  assert.notEqual(
    pushOutcome.cursor?.syncedVersions["clients:client-99"]?.hash,
    computeSyncRecordHash(
      "clients",
      localData.clients.find((c) => c.id === "client-99"),
    ),
  );
});

test("12) عزل المؤشرات لكل مستخدم ومكتب + إعادة المزامنة تلقائياً عند توسيع صلاحيات المساعد", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const assistantProfile = {
    id: "assistant-1",
    lawyer_id: "lawyer-1",
    full_name: "المساعد الأول",
    role: "user",
    is_approved: true,
    is_active: true,
    permissions: {
      office_approved: true,
      can_view_clients: true,
      can_view_cases: true,
      can_view_sessions: true,
      can_view_finance: false,
      only_assigned_tasks_and_sessions: true,
    },
    updated_at: baseTs,
  };
  const ownerProfile = {
    id: "lawyer-1",
    full_name: "المحامي المدير",
    role: "user",
    is_approved: true,
    is_active: true,
    updated_at: baseTs,
  };
  const tables: MockDbTables = {
    profiles: [ownerProfile, assistantProfile],
    clients: [
      { id: "c1", name: "موكل", user_id: "lawyer-1", updated_at: baseTs },
    ],
    cases: [
      { id: "cs1", client_id: "c1", subject: "قضية", user_id: "lawyer-1", updated_at: baseTs },
    ],
    stages: [
      { id: "st1", case_id: "cs1", court: "صلح", user_id: "lawyer-1", updated_at: baseTs },
    ],
    sessions: [
      {
        id: "s-assigned",
        stage_id: "st1",
        date: "2026-12-20",
        assignee: "المساعد الأول",
        user_id: "lawyer-1",
        updated_at: baseTs,
      },
      {
        id: "s-other",
        stage_id: "st1",
        date: "2026-12-21",
        assignee: "محامٍ آخر",
        user_id: "lawyer-1",
        updated_at: baseTs,
      },
    ],
    accounting_entries: [
      {
        id: "acc1",
        type: "income",
        amount: 500,
        date: "2026-12-01",
        description: "أتعاب",
        user_id: "lawyer-1",
        updated_at: baseTs,
      },
    ],
  };

  const mock = createMockSupabase({
    sessionUser: { id: "assistant-1" },
    initialTables: tables,
  });
  const storage = new MemoryCursorStorage();
  let assistantData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "assistant-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: assistantData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      assistantData = m;
    },
    onDeletionsSynced: () => {},
  });

  // Initially finance hidden
  assert.equal(assistantData.accounting_entries.length, 0);

  // Manager grants finance & full office visibility
  mock.db.profiles[1] = {
    ...assistantProfile,
    permissions: {
      ...assistantProfile.permissions,
      can_view_finance: true,
      only_assigned_tasks_and_sessions: false,
    },
    updated_at: "2026-12-02T10:00:00.000Z",
  };

  const escalated = await executeSmartSyncCycle(
    {
      user: { id: "assistant-1" } as any,
      effectiveUserId: "lawyer-1",
      localData: assistantData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        assistantData = m;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "pull" },
  );

  // Auto-upgraded to full sync cleanly so old finance records are backfilled!
  assert.equal(escalated.mode, "full");
  assert.equal(assistantData.accounting_entries.length, 1);
  assert.equal(
    loadSyncCursor("lawyer-other", "lawyer-other", storage),
    null,
  );
});

test("13) تراكم التعديلات Offline ثم استئناف الاتصال يرفع التعديلات المتراكمة فقط", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // Simulate offline edits (2 tasks updated + 1 appointment added)
  const offlineTs = "2026-12-10T11:00:00.000Z";
  localData = {
    ...localData,
    admin_tasks: localData.admin_tasks.map((t) =>
      t.id === "task-1" || t.id === "task-2"
        ? { ...t, completed: true, updated_at: offlineTs }
        : t,
    ),
    appointments: [
      {
        id: "apt-offline-1",
        title: "موعد أوفلاين",
        time: "10:00",
        date: "2026-12-25",
        importance: "normal",
        completed: false,
        user_id: "lawyer-1",
        updated_at: offlineTs,
      },
    ],
  };

  mock.resetMetrics();

  // Reconnect triggers push_local_changes
  const reconnectOutcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "push" },
  );

  assert.equal(reconnectOutcome.uploadedRowCount, 3);
  assert.equal(mock.metrics.rowsUploaded, 3);
  assert.ok(mock.metrics.rowsDownloaded <= 2);
});

test("14) حالة local_state في case_documents لا تسبب إعادة رفع + fallback آمن عند غياب updated_at", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const docRemote = {
    id: "doc-1",
    case_id: "case-0",
    user_id: "lawyer-1",
    name: "contract.pdf",
    type: "application/pdf",
    size: 1024,
    added_at: baseTs,
    storage_path: "lawyer-1/case-0/doc-1.pdf",
    updated_at: baseTs,
  };
  const docDownloadedLocally = { ...docRemote, local_state: "synced" as const };
  const docPendingDownload = {
    ...docRemote,
    local_state: "pending_download" as const,
  };
  assert.equal(
    computeSyncRecordHash("case_documents", docDownloadedLocally),
    computeSyncRecordHash("case_documents", docPendingDownload),
  );

  // Fallback test when legacy DB table `appointments` lacks `updated_at`
  const dataset = generate5000RecordDataset("lawyer-1");
  dataset.tables.appointments = [
    {
      id: "apt-legacy-1",
      title: "موعد قديم",
      date: "2026-12-20",
      time: "09:00",
      importance: "normal",
      user_id: "lawyer-1",
    },
  ];
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
    simulateMissingUpdatedAtTables: new Set(["appointments"]),
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // Incremental run must succeed gracefully despite missing updated_at on appointments
  const incOutcome = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  assert.equal(incOutcome.result, "completed");
  assert.equal(localData.appointments.length, 1);
  resetRuntimeTableCapabilities();
});

test("BENCHMARK: قياس فعلي Before (Legacy Full Sync) vs After (Smart Incremental Sync) على 5000 سجل", async () => {
  resetRuntimeTableCapabilities();
  const scenarios = ["zero_changes", "single_edit", "batch_changes"] as const;
  const results: Array<{
    scenario: string;
    legacy: MetricsCounter & { durationMs: number };
    smart: MetricsCounter & { durationMs: number };
  }> = [];

  for (const scenario of scenarios) {
    // --- LEGACY FULL SYNC ---
    const legacyDs = generate5000RecordDataset("lawyer-1");
    const legacyMock = createMockSupabase({
      sessionUser: { id: "lawyer-1" },
      initialTables: legacyDs.tables,
    });
    let legacyLocal = structuredClone(legacyDs.appData);
    if (scenario === "single_edit") {
      legacyLocal.clients[0].name = "تعديل عميل واحد";
      legacyLocal.clients[0].updated_at = "2026-12-03T10:00:00.000Z";
    } else if (scenario === "batch_changes") {
      for (let i = 0; i < 5; i++) {
        legacyLocal.clients[i].name = `موكل محدث ${i}`;
        legacyLocal.clients[i].updated_at = "2026-12-03T10:00:00.000Z";
      }
      for (let i = 0; i < 10; i++) {
        legacyMock.db.sessions[i].postponement_reason = `مؤجلة ${i}`;
        legacyMock.db.sessions[i].updated_at = "2026-12-03T11:00:00.000Z";
      }
      legacyMock.db.sync_deletions.push(
        {
          id: 1,
          table_name: "admin_tasks",
          record_id: "task-0",
          user_id: "lawyer-1",
          deleted_at: "2026-12-03T11:30:00.000Z",
        },
        {
          id: 2,
          table_name: "admin_tasks",
          record_id: "task-1",
          user_id: "lawyer-1",
          deleted_at: "2026-12-03T11:30:00.000Z",
        },
        {
          id: 3,
          table_name: "admin_tasks",
          record_id: "task-2",
          user_id: "lawyer-1",
          deleted_at: "2026-12-03T11:30:00.000Z",
        },
      );
    }

    legacyMock.resetMetrics();
    const lStart = performance.now();
    await runLegacyFullSyncBaseline({
      supabaseClient: legacyMock.client,
      user: { id: "lawyer-1" },
      localData: legacyLocal,
      deletedIds: get_initial_deleted_ids(),
    });
    const lEnd = performance.now();
    const legacyMetrics = {
      ...legacyMock.metrics,
      durationMs: Number((lEnd - lStart).toFixed(2)),
    };

    // --- SMART INCREMENTAL SYNC ---
    const smartDs = generate5000RecordDataset("lawyer-1");
    const smartMock = createMockSupabase({
      sessionUser: { id: "lawyer-1" },
      initialTables: smartDs.tables,
    });
    const storage = new MemoryCursorStorage();
    let smartLocal: AppData = emptyAppData();

    // Establish initial cursor baseline first (prior sync already finished)
    await executeSmartSyncCycle({
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData: smartLocal,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: smartMock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        smartLocal = m;
      },
      onDeletionsSynced: () => {},
    });

    if (scenario === "single_edit") {
      smartLocal = {
        ...smartLocal,
        clients: smartLocal.clients.map((c, idx) =>
          idx === 0
            ? {
                ...c,
                name: "تعديل عميل واحد",
                updated_at: "2026-12-03T10:00:00.000Z",
              }
            : c,
        ),
      };
    } else if (scenario === "batch_changes") {
      smartLocal = {
        ...smartLocal,
        clients: smartLocal.clients.map((c, idx) =>
          idx < 5
            ? {
                ...c,
                name: `موكل محدث ${idx}`,
                updated_at: "2026-12-03T10:00:00.000Z",
              }
            : c,
        ),
      };
      for (let i = 0; i < 10; i++) {
        smartMock.db.sessions[i].postponement_reason = `مؤجلة ${i}`;
        smartMock.db.sessions[i].updated_at = "2026-12-03T11:00:00.000Z";
      }
      smartMock.db.sync_deletions.push(
        {
          id: 1,
          table_name: "admin_tasks",
          record_id: "task-0",
          user_id: "lawyer-1",
          deleted_at: "2026-12-03T11:30:00.000Z",
        },
        {
          id: 2,
          table_name: "admin_tasks",
          record_id: "task-1",
          user_id: "lawyer-1",
          deleted_at: "2026-12-03T11:30:00.000Z",
        },
        {
          id: 3,
          table_name: "admin_tasks",
          record_id: "task-2",
          user_id: "lawyer-1",
          deleted_at: "2026-12-03T11:30:00.000Z",
        },
      );
    }

    smartMock.resetMetrics();
    const sStart = performance.now();
    await executeSmartSyncCycle(
      {
        user: { id: "lawyer-1" } as any,
        effectiveUserId: "lawyer-1",
        localData: smartLocal,
        deletedIds: get_initial_deleted_ids(),
        dirtyRecordsByTable:
          scenario === "single_edit"
            ? { clients: [smartLocal.clients[0].id] }
            : scenario === "batch_changes"
              ? {
                  clients: smartLocal.clients.slice(0, 5).map((c) => c.id),
                }
              : undefined,
        cursorStorage: storage,
        supabaseClient: smartMock.client,
        skipFileUploadsAndDb: true,
        onDataSynced: (m) => {
          smartLocal = m;
        },
        onDeletionsSynced: () => {},
      },
      { direction: scenario === "single_edit" ? "push" : "bidirectional" },
    );
    const sEnd = performance.now();
    const smartMetrics = {
      ...smartMock.metrics,
      durationMs: Number((sEnd - sStart).toFixed(2)),
    };

    assert.ok(smartMetrics.httpRequests < legacyMetrics.httpRequests);
    assert.ok(smartMetrics.rowsDownloaded < legacyMetrics.rowsDownloaded);
    assert.ok(smartMetrics.bytesTransferred < legacyMetrics.bytesTransferred);

    results.push({
      scenario,
      legacy: legacyMetrics,
      smart: smartMetrics,
    });
  }

  console.log("BENCHMARK_SUMMARY_JSON=" + JSON.stringify(results));
});

test("15) ربط الحذف بـ atomic_delete_sync_record RPC ومنع حذف السجل أو تفريغ deletedIds عند فشل تسجيل الحذف", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const tables: MockDbTables = {
    profiles: [
      { id: "lawyer-1", full_name: "المحامي المدير", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
    ],
    clients: [
      { id: "client-1", name: "موكل 1", user_id: "lawyer-1", updated_at: baseTs },
      { id: "client-2", name: "موكل 2", user_id: "lawyer-1", updated_at: baseTs },
    ],
    sync_deletions: [],
  };

  // Happy path via atomic_delete_sync_record RPC
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: tables,
  });
  const delRes = await delete_data_from_supabase(
    { clients: [{ id: "client-1" } as any] },
    { id: "lawyer-1" } as any,
    "lawyer-1",
    { supabaseClient: mock.client },
  );
  assert.equal(mock.metrics.rpcCalls, 1);
  assert.deepEqual(delRes.confirmedByTable.clients, ["client-1"]);
  assert.equal(mock.db.clients.some((c) => c.id === "client-1"), false);
  assert.equal(
    mock.db.sync_deletions.filter(
      (d) => d.table_name === "clients" && d.record_id === "client-1",
    ).length,
    1,
  );

  // Simulated failure during sync_deletions write inside RPC -> row MUST remain intact & error thrown
  const failLogMock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: tables,
    simulateRpcDeletionLogFailureTables: new Set(["clients"]),
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = {
    ...emptyAppData(),
    clients: [
      { id: "client-1", name: "موكل 1", user_id: "lawyer-1", updated_at: baseTs, cases: [] } as any,
    ],
    profiles: tables.profiles as any,
  };
  let syncedClearedCount = 0;

  await assert.rejects(async () => {
    await executeSmartSyncCycle({
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: { ...get_initial_deleted_ids(), clients: ["client-2"] },
      cursorStorage: storage,
      supabaseClient: failLogMock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {
        syncedClearedCount++;
      },
    });
  });

  assert.equal(failLogMock.db.clients.some((c) => c.id === "client-2"), true);
  assert.equal(failLogMock.db.sync_deletions.length, 0);
  assert.equal(syncedClearedCount, 0);
  assert.equal(loadSyncCursor("lawyer-1", "lawyer-1", storage), null);
});

test("16) فشل حذف السجل الفعلي داخل RPC يتراجع ذرياً بدون ترك tombstone وهمي ويُبقي السجل في deletedIds", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [
        { id: "lawyer-1", full_name: "المحامي المدير", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
      ],
      admin_tasks: [
        {
          id: "task-atomic-1",
          task: "مهمة ذرية",
          due_date: "2026-12-20T00:00:00.000Z",
          completed: false,
          importance: "normal",
          assignee: "بدون تخصيص",
          location: "المكتب",
          order_index: 1,
          user_id: "lawyer-1",
          updated_at: baseTs,
        },
      ],
      sync_deletions: [],
    },
    simulateRpcDeleteRowFailureTables: new Set(["admin_tasks"]),
  });

  const storage = new MemoryCursorStorage();
  let localData: AppData = {
    ...emptyAppData(),
    profiles: mock.db.profiles as any,
    admin_tasks: [mock.db.admin_tasks[0]],
  };

  // Establish initial baseline
  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // Delete task-atomic-1 locally, then sync while DB row DELETE fails inside RPC
  localData = { ...localData, admin_tasks: [] };
  const clearedDeletions: Partial<DeletedIds>[] = [];

  await assert.rejects(async () => {
    await executeSmartSyncCycle({
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: { ...get_initial_deleted_ids(), admin_tasks: ["task-atomic-1"] },
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: (cleared) => {
        clearedDeletions.push(cleared);
      },
    });
  });

  // Atomic rollback: zero phantom tombstones left in sync_deletions!
  assert.equal(mock.db.sync_deletions.length, 0);
  assert.equal(mock.db.admin_tasks.length, 1);
  assert.equal(clearedDeletions.length, 0);
});

test("17) تكرار المزامنة للحذف لا ينشئ صفوفاً مكررة في sync_deletions (آلية RPC موحدة واحدة فقط)", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [
        { id: "lawyer-1", full_name: "المحامي", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
      ],
      clients: [
        { id: "client-dup-test", name: "موكل", user_id: "lawyer-1", updated_at: baseTs },
      ],
      sync_deletions: [],
    },
  });

  const first = await delete_data_from_supabase(
    { clients: [{ id: "client-dup-test" } as any] },
    { id: "lawyer-1" } as any,
    "lawyer-1",
    { supabaseClient: mock.client },
  );
  const second = await delete_data_from_supabase(
    { clients: [{ id: "client-dup-test" } as any] },
    { id: "lawyer-1" } as any,
    "lawyer-1",
    { supabaseClient: mock.client },
  );

  assert.equal(first.results[0].deleted, true);
  assert.equal(first.results[0].logged, true);
  assert.equal(second.results[0].alreadyDeleted, true);
  assert.equal(second.results[0].logged, false);
  const tombstones = mock.db.sync_deletions.filter(
    (d) => d.table_name === "clients" && d.record_id === "client-dup-test",
  );
  assert.equal(tombstones.length, 1);
});

test("18) الحذوفات المتأخرة وخارج الترتيب (BIGSERIAL out-of-order commit) تُلتقط بالنافذة التداخلية ولا تضيع", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const deferredRow = {
    id: 250,
    table_name: "sessions",
    record_id: "session-ooo-250",
    user_id: "lawyer-1",
    deleted_at: "2026-12-01T09:59:58.000Z",
  };
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [
        { id: "lawyer-1", full_name: "المحامي", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
      ],
      clients: [
        { id: "c1", name: "موكل", user_id: "lawyer-1", updated_at: baseTs },
      ],
      cases: [
        { id: "cs1", client_id: "c1", subject: "قضية", user_id: "lawyer-1", updated_at: baseTs },
      ],
      stages: [
        { id: "st1", case_id: "cs1", court: "صلح", user_id: "lawyer-1", updated_at: baseTs },
      ],
      sessions: [
        {
          id: "session-ooo-250",
          stage_id: "st1",
          date: "2026-12-20",
          user_id: "lawyer-1",
          updated_at: baseTs,
        },
        {
          id: "session-keep",
          stage_id: "st1",
          date: "2026-12-21",
          user_id: "lawyer-1",
          updated_at: baseTs,
        },
      ],
      sync_deletions: [
        {
          id: 1,
          table_name: "admin_tasks",
          record_id: "very-old-1",
          user_id: "lawyer-1",
          deleted_at: "2026-11-01T00:00:00.000Z",
        },
      ],
    },
    deferredDeletionRows: [deferredRow],
  });

  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  // Baseline initial sync
  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // Tx id=251 commits BEFORE tx id=250!
  mock.db.sync_deletions.push({
    id: 251,
    table_name: "sessions",
    record_id: "session-other-251",
    user_id: "lawyer-1",
    deleted_at: "2026-12-01T10:00:05.000Z",
  });

  const cycle1 = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "pull" },
  );
  assert.equal(cycle1.cursor?.deletions.lastDeletionRowId, 251);
  // Delayed session-ooo-250 hasn't committed yet -> still in localData
  assert.equal(
    localData.clients[0].cases[0].stages[0].sessions.some((s) => s.id === "session-ooo-250"),
    true,
  );

  // Now delayed tx id=250 commits out of order (id < 251 AND deleted_at < lastDeletedAt)
  mock.commitDeferredDeletions();
  mock.db.sessions = mock.db.sessions.filter((s) => s.id !== "session-ooo-250");
  mock.resetMetrics();

  const cycle2 = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "pull" },
  );

  assert.equal(cycle2.result, "completed");
  // Bounded lookback caught id=250 while skipping id=1!
  assert.equal(
    localData.clients[0].cases[0].stages[0].sessions.some((s) => s.id === "session-ooo-250"),
    false,
  );
  assert.equal(
    localData.clients[0].cases[0].stages[0].sessions.some((s) => s.id === "session-keep"),
    true,
  );
});

test("19) طابور الحذف Offline مع إخفاق جزئي يفرّغ المؤكد فقط في deletedIds ولا يقدّم المؤشر", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [
        { id: "lawyer-1", full_name: "المحامي", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
      ],
      clients: [
        { id: "client-ok", name: "موكل مؤكد حذفه", user_id: "lawyer-1", updated_at: baseTs },
      ],
      admin_tasks: [
        {
          id: "task-fail",
          task: "مهمة سيفشل حذفها",
          due_date: "2026-12-20T00:00:00.000Z",
          completed: false,
          importance: "normal",
          assignee: "بدون تخصيص",
          location: "المكتب",
          order_index: 1,
          user_id: "lawyer-1",
          updated_at: baseTs,
        },
      ],
      sync_deletions: [],
    },
    // admin_tasks runs before clients in deletion_order; loop continues so clients confirms while admin_tasks fails
    simulateRpcDeleteRowFailureTables: new Set(["admin_tasks"]),
  });

  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  const baseOutcome = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // Offline user deletes both client-ok and task-fail
  localData = { ...localData, clients: [], admin_tasks: [] };
  const clearedEvents: Array<Partial<DeletedIds>> = [];

  await assert.rejects(async () => {
    await executeSmartSyncCycle({
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: {
        ...get_initial_deleted_ids(),
        clients: ["client-ok"],
        admin_tasks: ["task-fail"],
      },
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: (cleared) => {
        clearedEvents.push(cleared);
      },
    });
  });

  // Only confirmed client-ok was passed to onDeletionsSynced; failed task-fail remains pending
  assert.equal(clearedEvents.length, 1);
  assert.deepEqual(clearedEvents[0].clients, ["client-ok"]);
  assert.equal(clearedEvents[0].admin_tasks, undefined);
  assert.equal(mock.db.clients.length, 0);
  assert.equal(mock.db.admin_tasks.length, 1);
  assert.equal(mock.db.sync_deletions.filter((d) => d.record_id === "client-ok").length, 1);
  assert.equal(mock.db.sync_deletions.filter((d) => d.record_id === "task-fail").length, 0);
  // Cursor did not advance on partial failure
  const storedCursor = loadSyncCursor("lawyer-1", "lawyer-1", storage);
  assert.equal(storedCursor?.lastSuccessfulSyncAt, baseOutcome.cursor?.lastSuccessfulSyncAt);
});

test("20) نافذة الأمان التداخلية للجداول العادية + حماية السجل المحلي الأحدث من النسخة الأقدم + حفظ تأجيل الجلسة المتساوي التوقيت", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [
        { id: "lawyer-1", full_name: "المحامي", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
      ],
      clients: [
        { id: "client-zzz", name: "موكل مبدئي", user_id: "lawyer-1", updated_at: baseTs },
      ],
      sync_deletions: [],
    },
  });

  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // 1) Delayed concurrent remote insert 3s BEFORE cursor.updatedAt with smaller lexical id "client-000-delayed"
  mock.db.clients.push({
    id: "client-000-delayed",
    name: "موكل متزامن متأخر",
    user_id: "lawyer-1",
    updated_at: "2026-12-01T09:59:57.000Z",
  });

  await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "pull", hintedTables: ["clients"] },
  );

  assert.equal(
    localData.clients.some((c) => c.id === "client-000-delayed"),
    true,
  );

  // 2) Stale older remote copy must NEVER overwrite newer local record
  const staleCheck = diffFlatTableForSync({
    key: "clients",
    localItems: [
      { id: "c-newer", name: "تعديل الجوال الأحدث", user_id: "lawyer-1", updated_at: "2026-12-05T12:00:00.000Z" },
    ],
    remoteItems: [
      { id: "c-newer", name: "نسخة قديمة من السحابة", user_id: "lawyer-1", updated_at: "2026-12-01T10:00:00.000Z" },
    ],
    remoteDeletionIdsSet: new Set(),
    syncMode: "incremental",
  });
  assert.equal(staleCheck.mergedItems[0].name, "تعديل الجوال الأحدث");

  // 3) Equal timestamp session postponement from mobile must NOT be wiped by clean local non-postponed session
  const equalTs = "2026-12-05T15:00:00.000Z";
  const postponeCheck = diffFlatTableForSync({
    key: "sessions",
    localItems: [
      {
        id: "s-tie",
        stage_id: "st1",
        date: "2026-12-20",
        is_postponed: false,
        user_id: "lawyer-1",
        updated_at: equalTs,
      },
    ],
    remoteItems: [
      {
        id: "s-tie",
        stage_id: "st1",
        date: "2026-12-20",
        is_postponed: true,
        postponement_reason: "تأجيل من الجوال",
        user_id: "lawyer-1",
        updated_at: equalTs,
      },
    ],
    remoteDeletionIdsSet: new Set(),
    syncMode: "incremental",
  });
  assert.equal(postponeCheck.mergedItems[0].is_postponed, true);
  assert.equal(postponeCheck.mergedItems[0].postponement_reason, "تأجيل من الجوال");
});

test("21) حماية التعديل المحلي غير المرفوع (Dirty) أثناء السحب والمزامنة الثنائية وعدم الكتابة فوقه", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [
        { id: "lawyer-1", full_name: "المحامي", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
      ],
      clients: [
        {
          id: "client-dirty",
          name: "الاسم الأصلي",
          contact_info: "0911111111",
          user_id: "lawyer-1",
          updated_at: baseTs,
        },
      ],
      sync_deletions: [],
    },
  });

  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // Remote updated contact_info concurrently inside overlap window; local device updated name and is dirty
  mock.db.clients[0] = {
    ...mock.db.clients[0],
    contact_info: "0922222222",
    updated_at: "2026-12-02T10:00:00.000Z",
  };
  localData = {
    ...localData,
    clients: localData.clients.map((c) =>
      c.id === "client-dirty"
        ? { ...c, name: "تعديل محلي غير مرفوع", updated_at: "2026-12-02T10:05:00.000Z" }
        : c,
    ),
  };

  const biOutcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: { clients: ["client-dirty"] },
      isDirty: true,
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "bidirectional" },
  );

  assert.equal(biOutcome.result, "completed");
  assert.equal(localData.clients[0].name, "تعديل محلي غير مرفوع");
  assert.equal(mock.db.clients[0].name, "تعديل محلي غير مرفوع");
});

test("22) عزل المكاتب وصلاحيات المساعدين في atomic_delete_sync_record (منع حذف مكتب آخر ومنع غير المصرح)", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-2" },
    initialTables: {
      profiles: [
        { id: "lawyer-1", full_name: "المحامي الأول", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
        { id: "lawyer-2", full_name: "المحامي الثاني", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
        {
          id: "assistant-restricted",
          lawyer_id: "lawyer-1",
          full_name: "المساعد المقيد",
          role: "user",
          is_approved: true,
          is_active: true,
          permissions: {
            office_approved: true,
            can_view_clients: true,
            can_delete_client: false,
            can_view_sessions: true,
            can_delete_session: true,
            only_assigned_tasks_and_sessions: true,
          },
          updated_at: baseTs,
        },
      ],
      clients: [
        { id: "c-office-1", name: "موكل المكتب الأول", user_id: "lawyer-1", updated_at: baseTs },
      ],
      cases: [
        { id: "cs-1", client_id: "c-office-1", subject: "قضية", user_id: "lawyer-1", updated_at: baseTs },
      ],
      stages: [
        { id: "st-1", case_id: "cs-1", court: "صلح", user_id: "lawyer-1", updated_at: baseTs },
      ],
      sessions: [
        { id: "s-assigned", stage_id: "st-1", date: "2026-12-20", assignee: "المساعد المقيد", user_id: "lawyer-1", updated_at: baseTs },
        { id: "s-unassigned", stage_id: "st-1", date: "2026-12-21", assignee: "محامٍ آخر", user_id: "lawyer-1", updated_at: baseTs },
      ],
      sync_deletions: [],
    },
  });

  // 1) Cross-office delete attempt by lawyer-2 targeting lawyer-1's client must fail
  await assert.rejects(async () => {
    await delete_data_from_supabase(
      { clients: [{ id: "c-office-1" } as any] },
      { id: "lawyer-2" } as any,
      "lawyer-1",
      { supabaseClient: mock.client },
    );
  });
  await assert.rejects(async () => {
    await delete_data_from_supabase(
      { clients: [{ id: "c-office-1" } as any] },
      { id: "lawyer-2" } as any,
      "lawyer-2",
      { supabaseClient: mock.client },
    );
  });
  assert.equal(mock.db.clients.length, 1);

  // 2) Restricted assistant cannot delete client (can_delete_client: false)
  mock.setSessionUser({ id: "assistant-restricted" });
  await assert.rejects(async () => {
    await delete_data_from_supabase(
      { clients: [{ id: "c-office-1" } as any] },
      { id: "assistant-restricted" } as any,
      "lawyer-1",
      { supabaseClient: mock.client },
    );
  });
  assert.equal(mock.db.clients.length, 1);

  // 3) Restricted assistant with only_assigned_tasks_and_sessions cannot delete unassigned session
  await assert.rejects(async () => {
    await delete_data_from_supabase(
      { sessions: [{ id: "s-unassigned" } as any] },
      { id: "assistant-restricted" } as any,
      "lawyer-1",
      { supabaseClient: mock.client },
    );
  });
  assert.equal(mock.db.sessions.some((s) => s.id === "s-unassigned"), true);

  // 4) Restricted assistant CAN delete session assigned to them, and tombstone logs under office owner lawyer-1
  const okDel = await delete_data_from_supabase(
    { sessions: [{ id: "s-assigned" } as any] },
    { id: "assistant-restricted" } as any,
    "lawyer-1",
    { supabaseClient: mock.client },
  );
  assert.deepEqual(okDel.confirmedByTable.sessions, ["s-assigned"]);
  assert.equal(mock.db.sessions.some((s) => s.id === "s-assigned"), false);
  assert.equal(mock.db.sync_deletions[0].user_id, "lawyer-1");
  assert.equal(mock.db.sync_deletions[0].record_id, "s-assigned");
});

test("23) منع تقدم SyncCursorState عند فشل جلب sync_deletions أو فشل fetch أو فشل upsert والتعافي عند إعادة المحاولة", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [
        { id: "lawyer-1", full_name: "المحامي", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
      ],
      clients: [
        { id: "client-1", name: "موكل مبدئي", user_id: "lawyer-1", updated_at: baseTs },
      ],
      sync_deletions: [],
    },
  });

  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  const initialCursor = (
    await executeSmartSyncCycle({
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    })
  ).cursor;

  // Remote adds client-2; simulate sync_deletions fetch failure
  mock.db.clients.push({
    id: "client-2",
    name: "موكل جديد",
    user_id: "lawyer-1",
    updated_at: "2026-12-05T10:00:00.000Z",
  });
  mock.setFailDeletionsFetch(true);

  await assert.rejects(async () => {
    await executeSmartSyncCycle({
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    });
  });

  // Cursor must NOT have advanced while deletions fetch failed!
  assert.deepEqual(
    loadSyncCursor("lawyer-1", "lawyer-1", storage)?.tables.clients,
    initialCursor?.tables.clients,
  );
  assert.equal(localData.clients.some((c) => c.id === "client-2"), false);

  // Recover & retry -> now client-2 is pulled and cursor advances cleanly
  mock.setFailDeletionsFetch(false);
  const recovered = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });
  assert.equal(recovered.result, "completed");
  assert.equal(localData.clients.some((c) => c.id === "client-2"), true);
  assert.equal(recovered.cursor?.tables.clients.updatedAt, "2026-12-05T10:00:00.000Z");

  // Fail table fetch -> throws & keeps cursor unchanged
  const fetchFailMock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: mock.db,
    simulateFetchFailureTables: new Set(["clients"]),
  });
  await assert.rejects(async () => {
    await executeSmartSyncCycle({
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: fetchFailMock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    });
  });
  assert.equal(
    loadSyncCursor("lawyer-1", "lawyer-1", storage)?.lastSuccessfulSyncAt,
    recovered.cursor?.lastSuccessfulSyncAt,
  );

  // Fail upsert -> throws & keeps dirty record from being marked synced in ledger
  const upsertFailMock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: mock.db,
    simulateUpsertFailureTables: new Set(["clients"]),
  });
  localData = {
    ...localData,
    clients: localData.clients.map((c) =>
      c.id === "client-1"
        ? { ...c, name: "تعديل فشل رفعه", updated_at: "2026-12-06T10:00:00.000Z" }
        : c,
    ),
  };
  await assert.rejects(async () => {
    await executeSmartSyncCycle(
      {
        user: { id: "lawyer-1" } as any,
        effectiveUserId: "lawyer-1",
        localData,
        deletedIds: get_initial_deleted_ids(),
        dirtyRecordsByTable: { clients: ["client-1"] },
        cursorStorage: storage,
        supabaseClient: upsertFailMock.client,
        skipFileUploadsAndDb: true,
        onDataSynced: (m) => {
          localData = m;
        },
        onDeletionsSynced: () => {},
      },
      { direction: "push" },
    );
  });
  assert.equal(
    loadSyncCursor("lawyer-1", "lawyer-1", storage)?.lastSuccessfulSyncAt,
    recovered.cursor?.lastSuccessfulSyncAt,
  );
  assert.notEqual(mock.db.clients.find((c) => c.id === "client-1")?.name, "تعديل فشل رفعه");
});

function generate414CanonicalDataset(userId = "lawyer-1"): {
  remoteTables: MockDbTables;
  localAppData: AppData;
} {
  const baseTs = "2026-12-01T10:00:00.000Z";
  // 414 domain records matching realistic legal office mix:
  // 50 clients + 80 cases + 80 stages + 100 sessions + 60 admin_tasks + 44 accounting_entries = 414
  const remoteClients: any[] = [];
  const remoteCases: any[] = [];
  const remoteStages: any[] = [];
  const remoteSessions: any[] = [];
  const remoteAdminTasks: any[] = [];
  const remoteAccounting: any[] = [];

  for (let i = 0; i < 50; i++) {
    remoteClients.push({
      id: `cl-${i}`,
      name: `موكل ${i}`,
      contact_info: null, // Postgres NULL vs local ""
      user_id: userId,
      created_at: "2026-11-01 08:00:00+00:00", // Extra created_at on table without created_at select
      updated_at: "2026-12-01T10:00:00+00:00", // Postgres +00:00 vs .000Z
    });
  }

  for (let i = 0; i < 80; i++) {
    remoteCases.push({
      id: `cs-${i}`,
      client_id: `cl-${i % 50}`,
      subject: `قضية ${i}`,
      client_name: `موكل ${i % 50}`,
      opponent_name: null,
      fee_agreement: null,
      status: null, // Defaults to "active" in UI
      tasks: [],
      notes: null,
      user_id: userId,
      updated_at: baseTs,
    });
  }

  for (let i = 0; i < 80; i++) {
    remoteStages.push({
      id: `st-${i}`,
      case_id: `cs-${i}`,
      court: "محكمة البداية",
      case_number: String(1000 + i),
      first_session_date: "2026-12-20T00:00:00+00:00", // TIMESTAMPTZ midnight vs YYYY-MM-DD
      decision_date: null,
      decision_number: null,
      decision_summary: null,
      decision_notes: null,
      user_id: userId,
      updated_at: baseTs,
    });
  }

  for (let i = 0; i < 100; i++) {
    remoteSessions.push({
      id: `ss-${i}`,
      stage_id: `st-${i % 80}`,
      court: "محكمة البداية",
      case_number: String(1000 + (i % 80)),
      date: "2026-12-22T00:00:00.000Z",
      client_name: `موكل ${i % 50}`,
      opponent_name: null,
      postponement_reason: null,
      next_postponement_reason: null,
      is_postponed: null, // boolean false default
      next_session_date: null,
      assignee: null,
      stage_decision_date: "2026-12-28",
      user_id: userId,
      updated_at: baseTs,
    });
  }

  for (let i = 0; i < 60; i++) {
    remoteAdminTasks.push({
      id: `at-${i}`,
      task: `مهمة إدارية ${i}<!--NO_DUE_DATE-->`,
      due_date: null,
      completed: false,
      importance: null, // UI defaults to "normal"
      assignee: null,
      location: null,
      image_url: null,
      order_index: 0,
      task_type: null, // UI defaults to "admin"
      user_id: userId,
      updated_at: baseTs,
    });
  }

  for (let i = 0; i < 44; i++) {
    remoteAccounting.push({
      id: `ac-${i}`,
      type: "income",
      amount: "1500.00" as any, // Postgres NUMERIC returned as string vs JS number 1500
      date: "2026-12-10T00:00:00+00:00",
      description: `دفعة ${i}`,
      client_id: `cl-${i % 50}`,
      case_id: `cs-${i % 80}`,
      client_name: `موكل ${i % 50}`,
      user_id: userId,
      updated_at: baseTs,
    });
  }

  const remoteTables: MockDbTables = {
    profiles: [
      {
        id: userId,
        full_name: "أ. مكتب المحامي",
        role: "user",
        is_approved: true,
        is_active: true,
        updated_at: baseTs,
      },
    ],
    clients: remoteClients,
    cases: remoteCases,
    stages: remoteStages,
    sessions: remoteSessions,
    admin_tasks: remoteAdminTasks,
    accounting_entries: remoteAccounting,
    sync_deletions: [],
  };

  // Build local AppData matching IndexedDB post-migration state ("" instead of null, YYYY-MM-DD, numbers, etc.)
  const casesByClient = new Map<string, any[]>();
  const stagesByCase = new Map<string, any[]>();
  const sessionsByStage = new Map<string, any[]>();

  for (const s of remoteSessions) {
    const arr = sessionsByStage.get(s.stage_id) || [];
    arr.push({
      id: s.id,
      court: s.court,
      case_number: s.case_number,
      date: "2026-12-22",
      client_name: s.client_name,
      opponent_name: "",
      postponement_reason: "",
      next_postponement_reason: "",
      is_postponed: false,
      assignee: "",
      stage_decision_date: "2026-12-28",
      updated_at: "2026-12-01T10:00:00Z", // missing .000Z
    });
    sessionsByStage.set(s.stage_id, arr);
  }

  for (const st of remoteStages) {
    const arr = stagesByCase.get(st.case_id) || [];
    arr.push({
      id: st.id,
      court: st.court,
      case_number: st.case_number,
      first_session_date: "2026-12-20",
      decision_date: undefined,
      decision_number: "",
      decision_summary: "",
      decision_notes: "",
      sessions: sessionsByStage.get(st.id) || [],
      updated_at: baseTs,
    });
    stagesByCase.set(st.case_id, arr);
  }

  for (const c of remoteCases) {
    const arr = casesByClient.get(c.client_id) || [];
    arr.push({
      id: c.id,
      subject: c.subject,
      client_name: c.client_name,
      opponent_name: "",
      fee_agreement: "",
      status: "active",
      tasks: [],
      notes: [],
      stages: stagesByCase.get(c.id) || [],
      updated_at: baseTs,
    });
    casesByClient.set(c.client_id, arr);
  }

  const localAppData: AppData = {
    ...emptyAppData(),
    profiles: [{ ...remoteTables.profiles[0] }],
    clients: remoteClients.map((cl) => ({
      id: cl.id,
      name: cl.name,
      contact_info: "",
      cases: casesByClient.get(cl.id) || [],
      updated_at: "2026-12-01T10:00:00.000Z",
    })) as any[],
    admin_tasks: remoteAdminTasks.map((at) => ({
      id: at.id,
      task: at.task.replace("<!--NO_DUE_DATE-->", ""),
      due_date: undefined,
      completed: false,
      importance: "normal",
      assignee: "",
      location: "",
      order_index: 0,
      task_type: "admin",
      updated_at: baseTs,
    })) as any[],
    accounting_entries: remoteAccounting.map((ac) => ({
      id: ac.id,
      type: "income",
      amount: 1500,
      date: "2026-12-10",
      description: ac.description,
      client_id: ac.client_id,
      case_id: ac.case_id,
      client_name: ac.client_name,
      updated_at: baseTs,
    })) as any[],
  };

  return { remoteTables, localAppData };
}

test("24) 414 سجل متزامن مسبقاً (مع اختلافات null/undefined وTIMESTAMPTZ وDECIMAL) -> 0 سجلات مرفوعة", async () => {
  resetRuntimeTableCapabilities();
  const { remoteTables, localAppData } = generate414CanonicalDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: remoteTables,
  });

  const storage = new MemoryCursorStorage();
  const logs: Array<{ type: string; message: string; details?: string }> = [];

  // First clean pull sets syncedVersions using exact canonical hashes of remote rows
  let syncedLocal = emptyAppData();
  const firstRun = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: syncedLocal,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      syncedLocal = m;
    },
    onDeletionsSynced: () => {},
  });
  assert.equal(firstRun.result, "completed");

  // Now simulate local IndexedDB post-migration representation of those exact 414 records
  // WITHOUT modifying anything by the user. Verify incremental bidirectional cycle uploads 0 rows!
  mock.resetMetrics();
  const outcome = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: localAppData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      syncedLocal = m;
    },
    onDeletionsSynced: () => {},
    log: (type, message, details) => {
      logs.push({ type, message, details });
    },
  });

  assert.equal(outcome.result, "completed");
  assert.equal(mock.metrics.rowsUploaded, 0);
  assert.equal(outcome.uploadedRowCount, 0);
  assert.equal(outcome.diagnostics.plannedUploadCount, 0);
  assert.equal(outcome.diagnostics.newRecordsCount, 0);
  assert.equal(outcome.diagnostics.modifiedRecordsCount, 0);
  assert.ok(outcome.diagnostics.scannedLocalCount >= 414);
  assert.ok(outcome.diagnostics.unchangedRecordsCount >= 414);
  assert.equal(logs[logs.length - 1]?.message, "تمت المزامنة بنجاح.");
  assert.equal(logs[logs.length - 1]?.type, "success");
});

test("25) 414 سجل + 1 سجل معدّل -> يرفع 1 سجل فقط ويُصنفه كمعدّل في التشخيص", async () => {
  resetRuntimeTableCapabilities();
  const { remoteTables, localAppData } = generate414CanonicalDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: remoteTables,
  });

  const storage = new MemoryCursorStorage();
  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: emptyAppData(),
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: () => {},
    onDeletionsSynced: () => {},
  });

  // Modify 1 client out of the 414 records
  const modifiedData: AppData = {
    ...localAppData,
    clients: localAppData.clients.map((c, idx) =>
      idx === 0
        ? {
            ...c,
            name: "موكل معدل واحد فقط",
            updated_at: "2026-12-03T10:00:00.000Z",
          }
        : c,
    ),
  };

  mock.resetMetrics();
  const outcome = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: modifiedData,
    deletedIds: get_initial_deleted_ids(),
    dirtyRecordsByTable: { clients: ["cl-0"] },
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: () => {},
    onDeletionsSynced: () => {},
  });

  assert.equal(outcome.result, "completed");
  assert.equal(mock.metrics.rowsUploaded, 1);
  assert.equal(outcome.uploadedRowCount, 1);
  assert.equal(outcome.diagnostics.plannedUploadCount, 1);
  assert.equal(outcome.diagnostics.confirmedUploadedCount, 1);
  assert.equal(outcome.diagnostics.modifiedRecordsCount, 1);
  assert.equal(outcome.diagnostics.newRecordsCount, 0);
  assert.ok(outcome.diagnostics.unchangedRecordsCount >= 413);
  assert.equal(mock.db.clients.find((c) => c.id === "cl-0")?.name, "موكل معدل واحد فقط");
});

test("26) 414 سجل + 10 سجلات جديدة -> يرفع 10 سجلات فقط ويُصنفها كجديدة", async () => {
  resetRuntimeTableCapabilities();
  const { remoteTables, localAppData } = generate414CanonicalDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: remoteTables,
  });

  const storage = new MemoryCursorStorage();
  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: emptyAppData(),
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: () => {},
    onDeletionsSynced: () => {},
  });

  const addedClients = Array.from({ length: 10 }, (_, idx) => ({
    id: `cl-new-${idx}`,
    name: `موكل جديد ${idx}`,
    contactInfo: `098800000${idx}`,
    cases: [],
    updated_at: "2026-12-04T10:00:00.000Z",
  }));

  const with10NewData: AppData = {
    ...localAppData,
    clients: [...localAppData.clients, ...(addedClients as any[])],
  };

  mock.resetMetrics();
  const outcome = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: with10NewData,
    deletedIds: get_initial_deleted_ids(),
    dirtyRecordsByTable: { clients: addedClients.map((c) => c.id) },
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: () => {},
    onDeletionsSynced: () => {},
  });

  assert.equal(outcome.result, "completed");
  assert.equal(mock.metrics.rowsUploaded, 10);
  assert.equal(outcome.uploadedRowCount, 10);
  assert.equal(outcome.diagnostics.plannedUploadCount, 10);
  assert.equal(outcome.diagnostics.confirmedUploadedCount, 10);
  assert.equal(outcome.diagnostics.newRecordsCount, 10);
  assert.equal(outcome.diagnostics.modifiedRecordsCount, 0);
  assert.ok(outcome.diagnostics.unchangedRecordsCount >= 414);
});

test("27) فشل جزئي في رفع السجلات -> لا يُعلن نجاح كامل ويحتفظ بالسجل الفاشل لإعادة المحاولة", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [{ id: "lawyer-1", full_name: "المحامي", role: "user", is_approved: true, is_active: true, updated_at: baseTs }],
      clients: [
        { id: "c-ok", name: "عميل أول", user_id: "lawyer-1", updated_at: baseTs },
        { id: "c-fail", name: "عميل ثان", user_id: "lawyer-1", updated_at: baseTs },
      ],
      sync_deletions: [],
    },
    simulateUpsertFailureRecordIds: new Set(["c-fail"]),
  });

  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  const updatedLocal: AppData = {
    ...localData,
    clients: localData.clients.map((c) => ({
      ...c,
      name: `${c.name} - معدل`,
      updated_at: "2026-12-06T12:00:00.000Z",
    })),
  };

  const logs: Array<{ type: string; message: string }> = [];
  const clearedBuckets: Array<Record<string, string[]> | undefined> = [];
  let lastStatus: { status: string; err: string | null } | null = null;

  const partialOutcome = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: updatedLocal,
    deletedIds: get_initial_deleted_ids(),
    dirtyRecordsByTable: { clients: ["c-ok", "c-fail"] },
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
    onDirtyRecordsCleared: (cleared) => {
      clearedBuckets.push(cleared);
    },
    setStatus: (status, err) => {
      lastStatus = { status, err };
    },
    log: (type, message) => {
      logs.push({ type, message });
    },
  });

  // Must NEVER report full success
  assert.equal(partialOutcome.result, "error");
  assert.equal(partialOutcome.partialSuccess, true);
  assert.equal(partialOutcome.diagnostics.confirmedUploadedCount, 1);
  assert.equal(partialOutcome.diagnostics.failedUploadCount, 1);
  assert.equal(partialOutcome.diagnostics.outcome, "partial");
  assert.equal(logs.some((l) => l.message === "تمت المزامنة بنجاح."), false);
  assert.equal(logs.some((l) => l.type === "warning"), true);
  assert.equal(lastStatus?.status, "error");

  // Only c-ok should be cleared from dirty tracking; c-fail stays dirty
  assert.deepEqual(clearedBuckets[0], { clients: ["c-ok"] });
  const savedCursor = loadSyncCursor("lawyer-1", "lawyer-1", storage)!;
  assert.equal(
    classifyLocalRecordSyncState(
      "clients",
      { id: "c-fail", name: "عميل ثان - معدل", user_id: "lawyer-1", updated_at: "2026-12-06T12:00:00.000Z" },
      savedCursor.syncedVersions,
    ),
    "modified",
  );
});

test("28) فشل الشبكة أو الأوفلاين أثناء الرفع -> يحتفظ بالتعديلات محلياً ولا يعلن نجاحاً ثم يرفعها عند عودة الاتصال", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const initialDb: MockDbTables = {
    profiles: [{ id: "lawyer-1", full_name: "المحامي", role: "user", is_approved: true, is_active: true, updated_at: baseTs }],
    clients: [{ id: "c-1", name: "اسم أصلي", user_id: "lawyer-1", updated_at: baseTs }],
    sync_deletions: [],
  };

  const onlineMock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: initialDb,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: onlineMock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // User edits locally while offline / server unreachable
  const editedLocal: AppData = {
    ...localData,
    clients: [
      {
        ...localData.clients[0],
        name: "تعديل أثناء انقطاع الإنترنت",
        updated_at: "2026-12-07T09:00:00.000Z",
      },
    ],
  };

  const offlineMock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: onlineMock.db,
    simulateUpsertFailureTables: new Set(["clients"]),
  });

  const failedLogs: string[] = [];
  await assert.rejects(async () => {
    await executeSmartSyncCycle({
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData: editedLocal,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: { clients: ["c-1"] },
      cursorStorage: storage,
      supabaseClient: offlineMock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
      log: (_t, message) => failedLogs.push(message),
    });
  });

  assert.equal(failedLogs.includes("تمت المزامنة بنجاح."), false);
  // Local state untouched
  assert.equal(editedLocal.clients[0].name, "تعديل أثناء انقطاع الإنترنت");

  // Network recovers: retry completes & confirms upload
  const recoveryLogs: Array<{ type: string; message: string }> = [];
  const recovered = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: editedLocal,
    deletedIds: get_initial_deleted_ids(),
    dirtyRecordsByTable: { clients: ["c-1"] },
    cursorStorage: storage,
    supabaseClient: onlineMock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
    log: (type, message) => recoveryLogs.push({ type, message }),
  });

  assert.equal(recovered.result, "completed");
  assert.equal(recovered.diagnostics.confirmedUploadedCount, 1);
  assert.equal(onlineMock.db.clients[0].name, "تعديل أثناء انقطاع الإنترنت");
  assert.equal(recoveryLogs[recoveryLogs.length - 1]?.message, "تمت المزامنة بنجاح.");
});

test("29) الترتيب الصارم للرسائل (نجاح المزامنة بعد تأكيد الرفع والحفظ) + منع التداخل في الدورات المتزامنة", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [{ id: "lawyer-1", full_name: "المحامي", role: "user", is_approved: true, is_active: true, updated_at: baseTs }],
      clients: [
        { id: "c-remote", name: "عميل من السحابة", user_id: "lawyer-1", updated_at: "2026-12-05T10:00:00.000Z" },
      ],
      sync_deletions: [],
    },
  });

  const storage = new MemoryCursorStorage();
  const timeline: string[] = [];

  const localWithPendingEdit: AppData = {
    ...emptyAppData(),
    profiles: [{ ...mock.db.profiles[0] }],
    clients: [
      {
        id: "c-local-new",
        name: "تعديل محلي للرفع",
        contactInfo: "",
        cases: [],
        updated_at: "2026-12-05T12:00:00.000Z",
      } as any,
    ],
  };

  // First verify pull-only with pending local edit does NOT claim full success
  const pullLogs: Array<{ type: string; message: string }> = [];
  const pullOutcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData: localWithPendingEdit,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: { clients: ["c-local-new"] },
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: () => {},
      onDeletionsSynced: () => {},
      log: (type, message) => pullLogs.push({ type, message }),
    },
    { direction: "pull" },
  );
  assert.equal(pullOutcome.result, "completed");
  assert.equal(pullLogs.some((l) => l.message === "تمت المزامنة بنجاح."), false);
  assert.equal(
    pullLogs.some((l) => l.message.includes("توجد تعديلات محلية بانتظار الرفع")),
    true,
  );

  // Now run full bidirectional cycle and trace strict order of events & logs
  const outcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData: localWithPendingEdit,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: { clients: ["c-local-new"] },
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: () => {
        timeline.push("onDataSynced");
      },
      onDeletionsSynced: () => {
        timeline.push("onDeletionsSynced");
      },
      onDirtyRecordsCleared: () => {
        timeline.push("onDirtyRecordsCleared");
      },
      setStatus: (s) => {
        if (s === "synced") timeline.push("setStatus:synced");
      },
      log: (_type, message) => {
        timeline.push(`log:${message}`);
      },
    },
    { direction: "bidirectional", cycleId: 7, reason: "اختبار الترتيب" },
  );

  assert.equal(outcome.result, "completed");
  const uploadLogIdx = timeline.findIndex((e) => e.startsWith("log:جاري رفع "));
  const confirmLogIdx = timeline.findIndex((e) => e.startsWith("log:تم استلام تأكيد الخادم"));
  const dataSyncedIdx = timeline.indexOf("onDataSynced");
  const dirtyClearedIdx = timeline.indexOf("onDirtyRecordsCleared");
  const successIdx = timeline.indexOf("log:تمت المزامنة بنجاح.");

  assert.ok(uploadLogIdx >= 0);
  assert.ok(confirmLogIdx > uploadLogIdx);
  assert.ok(dataSyncedIdx > confirmLogIdx);
  assert.ok(dirtyClearedIdx > dataSyncedIdx);
  assert.equal(successIdx, timeline.length - 1);

  // Verify mutex rejects overlapping parallel sync AND cancelled token cannot corrupt a newer lock
  const mutex = new CrossTabSyncMutex();
  let releaseFirst!: () => void;
  const firstPromise = mutex.runExclusive(
    "sync_test",
    () =>
      new Promise<string>((resolve) => {
        releaseFirst = () => resolve("first_done");
      }),
  );
  const overlapping = await mutex.runExclusive("sync_test", async () => "second");
  assert.equal(overlapping.acquired, false);
  // Simulate manual cancel releasing lock while old run settles later
  mutex.releaseLock();
  const thirdPromise = mutex.runExclusive("sync_test", async () => {
    assert.equal(mutex.isLocked(), true);
    return "third_done";
  });
  releaseFirst();
  const [r1, r3] = await Promise.all([firstPromise, thirdPromise]);
  assert.equal(r1.result, "first_done");
  assert.equal(r3.result, "third_done");
  assert.equal(mutex.isLocked(), false);

  // Verify RealtimeSyncScheduler queues burst events into sequential non-overlapping cycle
  let syncActive = true;
  let flushes = 0;
  const flushedHints: string[][] = [];
  const scheduler = createRealtimeSyncScheduler({
    debounceMs: 25,
    isSyncRunning: () => syncActive,
    onFlush: (hints) => {
      flushes += 1;
      flushedHints.push(hints);
    },
  });
  scheduler.notifyEvent("clients");
  scheduler.notifyEvent("cases");
  assert.equal(flushes, 0);
  assert.equal(scheduler.getStats().pendingFollowUp, true);

  syncActive = false;
  scheduler.notifySyncFinished(false);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(flushes, 1);
  assert.deepEqual(flushedHints[0].sort(), ["cases", "clients"]);
});

test("30) دورة مزامنة بدون أي تعديلات (0 تغييرات) -> 0 رفع وإكمال نظيف بدون أخطاء", async () => {
  resetRuntimeTableCapabilities();
  const { remoteTables, localAppData } = generate414CanonicalDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: remoteTables,
  });

  const storage = new MemoryCursorStorage();
  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData: emptyAppData(),
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: () => {},
    onDeletionsSynced: () => {},
  });

  mock.resetMetrics();
  const logs: Array<{ type: string; message: string }> = [];
  const outcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData: localAppData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: () => {},
      onDeletionsSynced: () => {},
      log: (type, message) => logs.push({ type, message }),
    },
    { direction: "bidirectional", cycleId: 99, reason: "دورة فارغة نظيفة" },
  );

  assert.equal(outcome.result, "completed");
  assert.equal(mock.metrics.rowsUploaded, 0);
  assert.equal(outcome.uploadedRowCount, 0);
  assert.equal(outcome.diagnostics.plannedUploadCount, 0);
  assert.equal(outcome.diagnostics.confirmedUploadedCount, 0);
  assert.equal(outcome.diagnostics.failedUploadCount, 0);
  assert.equal(outcome.diagnostics.newRecordsCount, 0);
  assert.equal(outcome.diagnostics.modifiedRecordsCount, 0);
  assert.equal(outcome.diagnostics.cycleId, 99);
  assert.equal(outcome.diagnostics.reason, "دورة فارغة نظيفة");
  assert.equal(logs[logs.length - 1]?.message, "تمت المزامنة بنجاح.");
});

test("31) حماية جدول profiles كجدول سحب مرجعي من الخادم وعدم فشل المزامنة بسبب قيود RLS على INSERT/UPSERT", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  // Simulate strict Postgres RLS rejecting ANY upsert on profiles with exact Supabase 42501 error
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1", email: "anahwi@syriaaccountability.org" },
    initialTables: {
      profiles: [
        {
          id: "lawyer-1",
          full_name: "أ. مكتب المحامي",
          mobile_number: "0999000111",
          role: "user",
          is_approved: true,
          is_active: true,
          subscription_end_date: "2027-06-01",
          updated_at: "2026-12-10T10:00:00.000Z",
        },
      ],
      clients: [
        { id: "c-1", name: "عميل أول", user_id: "lawyer-1", updated_at: baseTs },
      ],
      sync_deletions: [],
    },
    simulateUpsertFailureTables: new Set(["profiles"]),
  });

  const storage = new MemoryCursorStorage();
  // Local device has stale/different profile fields (e.g. from offline cache / migration) + 1 edited client
  let localData: AppData = {
    ...emptyAppData(),
    profiles: [
      {
        id: "lawyer-1",
        full_name: "اسم قديم محلياً",
        mobile_number: "",
        role: "user",
        is_approved: true,
        is_active: true,
        admin_tasks_layout: "horizontal",
        subscription_start_date: null,
        subscription_end_date: "2026-12-20",
        updated_at: "2026-12-11T10:00:00.000Z", // newer local timestamp must NOT trigger profile upsert
      } as any,
    ],
    clients: [
      {
        id: "c-1",
        name: "عميل معدل بنجاح",
        contact_info: "",
        cases: [],
        user_id: "lawyer-1",
        updated_at: "2026-12-12T10:00:00.000Z",
      } as any,
    ],
  };

  const logs: Array<{ type: string; message: string }> = [];
  const outcome = await executeSmartSyncCycle({
    user: { id: "lawyer-1", email: "anahwi@syriaaccountability.org" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    dirtyRecordsByTable: { clients: ["c-1"] },
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
    log: (type, message) => logs.push({ type, message }),
  });

  // Must succeed completely: only client c-1 uploaded, profiles pulled authoritatively from server
  assert.equal(outcome.result, "completed");
  assert.equal(outcome.uploadedRowCount, 1);
  assert.equal(mock.db.clients[0].name, "عميل معدل بنجاح");
  assert.equal(localData.profiles[0].subscription_end_date, "2027-06-01");
  assert.equal(localData.profiles[0].full_name, "أ. مكتب المحامي");
  assert.equal(logs[logs.length - 1]?.message, "تمت المزامنة بنجاح.");

  // Even calling upsert_data_to_supabase directly with profiles + clients updates profiles via .update() without throwing RLS upsert error
  const directRes = await upsert_data_to_supabase(
    {
      clients: [{ id: "c-1", name: "عميل مباشر", user_id: "lawyer-1", updated_at: "2026-12-13T10:00:00.000Z" }],
      profiles: [{ id: "lawyer-1", full_name: "تحديث مباشر", admin_tasks_layout: "vertical", updated_at: "2026-12-13T10:00:00.000Z" }],
    } as any,
    { id: "lawyer-1", email: "anahwi@syriaaccountability.org" } as any,
    "lawyer-1",
    { supabaseClient: mock.client },
  );
  assert.equal(directRes.clients?.[0]?.name, "عميل مباشر");
  assert.equal(directRes.profiles?.[0]?.full_name, "تحديث مباشر");
});

test("32) انتهاء مهلة القفل (Sync mutex timeout) يستدعي onTimeout ويفك القفل بدون Unhandled Promise Rejection", async () => {
  const mutex = new CrossTabSyncMutex();
  let timeoutCleanupCalled = false;
  let rejectHung!: (err: Error) => void;

  const res = await mutex.runExclusive(
    "timeout_test_lock",
    () =>
      new Promise<string>((_resolve, reject) => {
        rejectHung = reject;
      }),
    30,
    () => {
      timeoutCleanupCalled = true;
    },
  );

  assert.equal(res.acquired, true);
  assert.equal(timeoutCleanupCalled, true);
  assert.match(String(res.error?.message || ""), /Sync mutex timeout after 30ms/);
  assert.equal(mutex.isLocked(), false);

  // Late rejection after timeout must NOT trigger an unhandledRejection
  rejectHung(new Error("late failure after timeout"));
  await new Promise((r) => setTimeout(r, 20));
});

test("33) التراجع الآمن للحذف المباشر مع تسجيل sync_deletions عند غياب دالة atomic_delete_sync_record عن كاش PostgREST (PGRST202)", async () => {
  resetRuntimeTableCapabilities();
  const baseTs = "2026-12-01T10:00:00.000Z";
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: {
      profiles: [
        { id: "lawyer-1", full_name: "المحامي الأول", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
        { id: "lawyer-2", full_name: "المحامي الثاني", role: "user", is_approved: true, is_active: true, updated_at: baseTs },
      ],
      clients: [
        { id: "c-own-1", name: "موكل المكتب", user_id: "lawyer-1", updated_at: baseTs },
        { id: "c-own-2", name: "موكل ثاني", user_id: "lawyer-1", updated_at: baseTs },
        { id: "c-other-1", name: "موكل مكتب آخر", user_id: "lawyer-2", updated_at: baseTs },
      ],
      sync_deletions: [],
    },
  });

  // Simulate live Supabase project where migration SQL hasn't been executed yet (PGRST202)
  let rpcInvocations = 0;
  mock.client.rpc = async () => {
    rpcInvocations++;
    return {
      data: null,
      error: {
        code: "PGRST202",
        message:
          "Could not find the function public.atomic_delete_sync_record(p_record_id, p_table_name, p_user_id) in the schema cache",
      },
    };
  };

  const res = await delete_data_from_supabase(
    { clients: [{ id: "c-own-1" } as any, { id: "c-own-2" } as any] },
    { id: "lawyer-1" } as any,
    "lawyer-1",
    { supabaseClient: mock.client },
  );

  // Only one RPC probe before switching to legacy fallback for the rest of the batch
  assert.equal(rpcInvocations, 1);
  assert.deepEqual(res.confirmedByTable.clients, ["c-own-1", "c-own-2"]);
  assert.equal(mock.db.clients.some((c) => c.id === "c-own-1"), false);
  assert.equal(mock.db.clients.some((c) => c.id === "c-own-2"), false);
  // Other office's row remains intact
  assert.equal(mock.db.clients.some((c) => c.id === "c-other-1"), true);
  // Tombstones recorded cleanly without duplicates
  assert.equal(mock.db.sync_deletions.length, 2);

  // Genuine non-missing RPC errors (e.g., 42501 permission denied) must NOT silently bypass RPC
  mock.client.rpc = async () => ({
    data: null,
    error: { code: "42501", message: "permission denied for function atomic_delete_sync_record" },
  });
  await assert.rejects(async () => {
    await delete_data_from_supabase(
      { clients: [{ id: "c-own-1" } as any] },
      { id: "lawyer-1" } as any,
      "lawyer-1",
      { supabaseClient: mock.client },
    );
  });
});

test("34) Event-Driven [1]: فتح التطبيق دون أي تغييرات -> 0 عمليات رفع أو تنزيل", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();

  // Bootstrap completed in a prior session
  let localData: AppData = emptyAppData();
  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  const cursor = loadSyncCursor("lawyer-1", "lawyer-1", storage);
  mock.resetMetrics();

  // Re-opening app with established cursor and 0 pending local changes
  const openDecision = decideEventDrivenTrigger({
    trigger: "app_open",
    isOnline: true,
    isAuthenticated: true,
    isSyncPaused: false,
    isAutoSyncEnabled: true,
    isAdminViewingOtherUser: false,
    cursor,
    isLocalEffectivelyEmpty: false,
    hasPendingLocalChanges: false,
    realtimeHealthy: true,
  });

  assert.equal(openDecision.shouldSync, false);
  assert.equal(openDecision.direction, "none");
  assert.equal(openDecision.reason, "app_open_no_changes");
  // Confirm zero HTTP requests / uploads / downloads executed on idle app open
  assert.equal(mock.metrics.httpRequests, 0);
  assert.equal(mock.metrics.rowsUploaded, 0);
  assert.equal(mock.metrics.rowsDownloaded, 0);
});

test("35) Event-Driven [2]: بقاء التطبيق مفتوحاً لمدة ساعة دون تغييرات -> 0 مزامنة دورية", async () => {
  assert.equal(SYNC_CONFIG.ENABLE_PERIODIC_POLLING, false);
  const cursor = {
    ...createEmptySyncCursor("lawyer-1", "lawyer-1"),
    fullSyncCompletedAt: "2026-12-01T10:00:00.000Z",
    lastSuccessfulSyncAt: "2026-12-01T10:00:00.000Z",
  };

  let triggeredCycles = 0;
  // Simulate 1 hour (20 cycles of 3 minutes) while idle
  for (let minute = 3; minute <= 60; minute += 3) {
    const decision = decideEventDrivenTrigger({
      trigger: "idle_timer",
      isOnline: true,
      isAuthenticated: true,
      isSyncPaused: false,
      isAutoSyncEnabled: true,
      cursor,
      isLocalEffectivelyEmpty: false,
      hasPendingLocalChanges: false,
      realtimeHealthy: true,
    });
    if (decision.shouldSync) triggeredCycles += 1;
  }

  // Healthy foreground resume without offline gap also stays at 0 syncs
  const resumeDecision = decideEventDrivenTrigger({
    trigger: "foreground_resume",
    isOnline: true,
    isAuthenticated: true,
    isSyncPaused: false,
    isAutoSyncEnabled: true,
    cursor,
    isLocalEffectivelyEmpty: false,
    hasPendingLocalChanges: false,
    realtimeHealthy: true,
    hadMissedOfflineGap: false,
  });

  assert.equal(triggeredCycles, 0);
  assert.equal(resumeDecision.shouldSync, false);
  assert.equal(resumeDecision.reason, "foreground_realtime_healthy_skip");
});

test("36) Event-Driven [3]: إضافة سجل واحد -> مزامنة هذا السجل الجديد فقط دون مسح أو رفع السجلات الأخرى", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // Add 1 single admin task
  const addTs = "2026-12-15T12:00:00.000Z";
  localData = {
    ...localData,
    admin_tasks: [
      ...localData.admin_tasks,
      {
        id: "task-event-new-1",
        task: "مهمة جديدة واحدة",
        due_date: "2026-12-20",
        completed: false,
        importance: "normal",
        user_id: "lawyer-1",
        updated_at: addTs,
      } as any,
    ],
  };

  mock.resetMetrics();
  const outcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: { admin_tasks: ["task-event-new-1"] },
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "push", explicitDirtyOnly: true },
  );

  assert.equal(outcome.result, "completed");
  assert.equal(outcome.diagnostics.scannedLocalCount, 1);
  assert.equal(outcome.diagnostics.newRecordsCount, 1);
  assert.equal(outcome.uploadedRowCount, 1);
  assert.equal(mock.metrics.rowsUploaded, 1);
  assert.equal(mock.metrics.rowsDownloaded, 0);
  assert.equal(
    mock.db.admin_tasks.some((t) => t.id === "task-event-new-1"),
    true,
  );
});

test("37) Event-Driven [4]: تعديل سجل واحد -> مزامنة السجل المعدّل فقط", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // Edit only client-10
  const editTs = "2026-12-15T12:05:00.000Z";
  localData = {
    ...localData,
    clients: localData.clients.map((c) =>
      c.id === "client-10" ? { ...c, name: "موكل 10 معدل", updated_at: editTs } : c,
    ),
  };

  mock.resetMetrics();
  const outcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: { clients: ["client-10"] },
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "push", explicitDirtyOnly: true },
  );

  assert.equal(outcome.result, "completed");
  assert.equal(outcome.diagnostics.scannedLocalCount, 1);
  assert.equal(outcome.diagnostics.modifiedRecordsCount, 1);
  assert.equal(outcome.uploadedRowCount, 1);
  assert.equal(mock.metrics.rowsUploaded, 1);
  // Targeted push conflict check downloaded at most that 1 row
  assert.ok(mock.metrics.rowsDownloaded <= 1);
  assert.equal(
    mock.db.clients.find((c) => c.id === "client-10")?.name,
    "موكل 10 معدل",
  );
});

test("38) Event-Driven [5]: حذف سجل واحد -> حذفه وتسجيله مرة واحدة فقط دون تكرار", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  const targetSessionId = mock.db.sessions[0].id;
  localData = {
    ...localData,
    clients: localData.clients.map((c) => ({
      ...c,
      cases: c.cases.map((cs) => ({
        ...cs,
        stages: cs.stages.map((st) => ({
          ...st,
          sessions: st.sessions.filter((s) => s.id !== targetSessionId),
        })),
      })),
    })),
  };

  let syncedDeletions: Partial<DeletedIds> | null = null;
  mock.resetMetrics();

  const outcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: { ...get_initial_deleted_ids(), sessions: [targetSessionId] },
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: (del) => {
        syncedDeletions = del;
      },
    },
    { direction: "push", explicitDirtyOnly: true },
  );

  assert.equal(outcome.result, "completed");
  assert.equal(outcome.diagnostics.confirmedDeletedCount, 1);
  assert.equal(mock.metrics.rpcCalls, 1);
  assert.equal(mock.db.sessions.some((s) => s.id === targetSessionId), false);
  assert.equal(
    mock.db.sync_deletions.filter(
      (d) => d.table_name === "sessions" && d.record_id === targetSessionId,
    ).length,
    1,
  );
  assert.deepEqual((syncedDeletions as any)?.sessions, [targetSessionId]);
});

test("39) Event-Driven [6]: 10 تغييرات متتالية -> تجميعها في دفعة واحدة وليس 10 دورات كاملة", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // 10 consecutive local edits coalesced into dirty queue BEFORE a single push cycle fires
  let pendingQueue = {};
  const batchTs = "2026-12-15T12:15:00.000Z";
  for (let i = 0; i < 10; i++) {
    const taskId = `task-${i % 5}`; // includes rapid repeated edits on the same tasks
    localData = {
      ...localData,
      admin_tasks: localData.admin_tasks.map((t) =>
        t.id === taskId ? { ...t, task: `مهمة مجمعة ${i}`, updated_at: batchTs } : t,
      ),
    };
    pendingQueue = mergeDirtyRecordMaps(pendingQueue, { admin_tasks: [taskId] });
  }

  mock.resetMetrics();
  const batchOutcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: pendingQueue,
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "push", explicitDirtyOnly: true },
  );

  // Coalesced into 1 cycle uploading only the 5 unique tasks (instead of 10 cycles / 5000 rows)
  assert.equal(batchOutcome.result, "completed");
  assert.equal(batchOutcome.uploadedRowCount, 5);
  assert.equal(batchOutcome.diagnostics.scannedLocalCount, 5);
  assert.equal(mock.metrics.rowsUploaded, 5);

  // Also verify 10 consecutive Realtime events on same record coalesce into 1 targeted flush
  const flushedPayloads: Array<{ tables: string[]; ids?: Record<string, string[]> }> = [];
  const scheduler = createRealtimeSyncScheduler({
    debounceMs: 30,
    isSyncRunning: () => false,
    onFlush: (tables, details) => {
      flushedPayloads.push({ tables, ids: details?.hintedRecordIdsByTable });
    },
  });

  for (let i = 0; i < 10; i++) {
    scheduler.notifyEvent("clients", {
      eventType: "UPDATE",
      newRecord: { id: i < 8 ? "client-42" : "client-43" },
    });
  }
  await new Promise((r) => setTimeout(r, 70));

  assert.equal(flushedPayloads.length, 1);
  assert.deepEqual(flushedPayloads[0].tables, ["clients"]);
  assert.deepEqual(flushedPayloads[0].ids?.clients?.sort(), ["client-42", "client-43"]);
  assert.equal(scheduler.getStats().coalescedRecordsCount, 8);
});

test("40) Event-Driven [7]: العمل Offline + حفظ قائمة الانتظار محلياً + المزامنة عند عودة الاتصال", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });

  // 1) User goes offline -> decision rejects sync and keeps work locally
  const offlineTrigger = decideEventDrivenTrigger({
    trigger: "local_mutation",
    isOnline: false,
    isAuthenticated: true,
    cursor: loadSyncCursor("lawyer-1", "lawyer-1", storage),
    hasPendingLocalChanges: true,
  });
  assert.equal(offlineTrigger.shouldSync, false);
  assert.equal(offlineTrigger.reason, "offline_queued_locally");

  // 2) Edit offline + persist dirty queue using same IndexedDB storage key helper
  const storageKey = getPendingDirtyQueueStorageKey("lawyer-1");
  let persistedQueue = mergeDirtyRecordMaps({}, { clients: ["client-5"] });
  storage.setItem(storageKey, JSON.stringify(persistedQueue));

  localData = {
    ...localData,
    clients: localData.clients.map((c) =>
      c.id === "client-5"
        ? { ...c, name: "تعديل أوفلاين محفوظ", updated_at: "2026-12-15T12:20:00.000Z" }
        : c,
    ),
  };

  // Remote peer meanwhile added 1 client while this device was offline
  mock.db.clients.push({
    id: "client-remote-while-offline",
    name: "موكل مضاف أثناء الانقطاع",
    user_id: "lawyer-1",
    updated_at: "2026-12-15T12:21:00.000Z",
  });

  // Simulate app reload restoring queue from persisted IndexedDB key before reconnect
  const reloadedQueue = JSON.parse(storage.getItem(storageKey) || "{}");
  assert.equal(hasDirtyRecordsInMap(reloadedQueue), true);

  // 3) Reconnect decision runs bidirectional incremental sync
  const reconnectDecision = decideEventDrivenTrigger({
    trigger: "reconnect",
    isOnline: true,
    isAuthenticated: true,
    cursor: loadSyncCursor("lawyer-1", "lawyer-1", storage),
    hasPendingLocalChanges: hasDirtyRecordsInMap(reloadedQueue),
    hadMissedOfflineGap: true,
  });
  assert.equal(reconnectDecision.shouldSync, true);
  assert.equal(reconnectDecision.direction, "bidirectional");

  mock.resetMetrics();
  const outcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: reloadedQueue,
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
      onDirtyRecordsCleared: (cleared) => {
        persistedQueue = removeClearedDirtyRecords(persistedQueue, cleared);
      },
    },
    { direction: "bidirectional" },
  );

  assert.equal(outcome.result, "completed");
  assert.equal(outcome.uploadedRowCount, 1);
  assert.equal(mock.metrics.rowsUploaded, 1);
  assert.equal(mock.db.clients.find((c) => c.id === "client-5")?.name, "تعديل أوفلاين محفوظ");
  assert.equal(
    localData.clients.some((c) => c.id === "client-remote-while-offline"),
    true,
  );
  assert.equal(hasDirtyRecordsInMap(persistedQueue), false);
});

test("41) Event-Driven [8]: تغيير من جهاز آخر عبر Realtime يجلب ويدمج السجل المتغير فقط دون مسح بقية السجلات", async () => {
  resetRuntimeTableCapabilities();
  const dataset = generate5000RecordDataset("lawyer-1");
  const mock = createMockSupabase({
    sessionUser: { id: "lawyer-1" },
    initialTables: dataset.tables,
  });
  const storage = new MemoryCursorStorage();
  let localData: AppData = emptyAppData();

  const initialOutcome = await executeSmartSyncCycle({
    user: { id: "lawyer-1" } as any,
    effectiveUserId: "lawyer-1",
    localData,
    deletedIds: get_initial_deleted_ids(),
    cursorStorage: storage,
    supabaseClient: mock.client,
    skipFileUploadsAndDb: true,
    onDataSynced: (m) => {
      localData = m;
    },
    onDeletionsSynced: () => {},
  });
  const initialClientCursor = initialOutcome.cursor?.tables?.clients?.updatedAt;

  // Device B updates ONLY client-77 on server
  const remoteEditTs = "2026-12-15T12:30:00.000Z";
  mock.db.clients = mock.db.clients.map((c) =>
    c.id === "client-77"
      ? { ...c, name: "موكل 77 محدث من جهاز آخر", updated_at: remoteEditTs }
      : c,
  );

  let flushedDetails: {
    tables: string[];
    recordIdsByTable?: Record<string, string[]>;
  } | null = null;

  const scheduler = createRealtimeSyncScheduler({
    debounceMs: 25,
    isSyncRunning: () => false,
    onFlush: (tables, details) => {
      flushedDetails = {
        tables,
        recordIdsByTable: details?.hintedRecordIdsByTable,
      };
    },
  });

  scheduler.notifyEvent("clients", {
    eventType: "UPDATE",
    newRecord: { id: "client-77", updated_at: remoteEditTs },
  });
  await new Promise((r) => setTimeout(r, 60));

  assert.ok(flushedDetails);
  assert.deepEqual((flushedDetails as any).tables, ["clients"]);
  assert.deepEqual((flushedDetails as any).recordIdsByTable, { clients: ["client-77"] });

  mock.resetMetrics();
  const rtOutcome = await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1" } as any,
      effectiveUserId: "lawyer-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: storage,
      supabaseClient: mock.client,
      skipFileUploadsAndDb: true,
      onDataSynced: (m) => {
        localData = m;
      },
      onDeletionsSynced: () => {},
    },
    {
      direction: "pull",
      hintedTables: (flushedDetails as any).tables,
      recordIdsByTable: (flushedDetails as any).recordIdsByTable,
    },
  );

  assert.equal(rtOutcome.result, "completed");
  // Zero clean local rows scanned/re-hashed, ONLY 1 row downloaded, 0 uploaded
  assert.equal(rtOutcome.diagnostics.scannedLocalCount, 0);
  assert.equal(rtOutcome.fetchedRowCount, 1);
  assert.equal(mock.metrics.rowsDownloaded, 1);
  assert.equal(mock.metrics.rowsUploaded, 0);
  assert.equal(
    localData.clients.find((c) => c.id === "client-77")?.name,
    "موكل 77 محدث من جهاز آخر",
  );
  // Targeted Realtime fetch MUST NOT advance chronological tableCursor.updatedAt!
  assert.equal(rtOutcome.cursor?.tables?.clients?.updatedAt, initialClientCursor);
});


