import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  get_initial_deleted_ids,
  type AppData,
  type CaseDocument,
} from "../types";
import { delete_data_from_supabase } from "../hooks/useOnlineData";
import {
  cleanup_expired_cloud_documents,
  executeSmartSyncCycle,
} from "../hooks/useSync";
import {
  buildSyncedLedgerEntriesForTable,
  CLOUD_DOCUMENT_RETENTION_DAYS,
  CLOUD_DOCUMENT_RETENTION_MS,
  DOC_DELIVERY_AUDIT_ACTION,
  DOC_DELIVERY_AUDIT_ENTITY,
  isDocumentDeliveredToAllUsers,
  isDocumentExpiredForCloud,
  isDocumentPendingCloudUpload,
  recordDocumentDeliveryReceipt,
  resetRecordedDeliveryCache,
  resetRuntimeTableCapabilities,
  SYNC_CONFIG,
  type CursorStorageAdapter,
} from "../utils/smartSync";
import { diffFlatTableForSync } from "../utils/syncSessionUtils";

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

function createRetentionMockSupabase(tables: Record<string, any[]>) {
  const deleteCalls: Array<{ table: string; ids?: any[] }> = [];
  const updateCalls: Array<{ table: string; ids: any[]; patch: any }> = [];
  const upsertCalls: Array<{ table: string; ids: any[] }> = [];
  const storageRemoveCalls: string[][] = [];
  const storageUploadCalls: string[] = [];
  const rpcCalls: Array<{ fn: string; params: any }> = [];

  const makeQuery = (table: string) => {
    let rows = (tables[table] || []).map((r) => ({ ...r }));
    const filters: Array<(row: any) => boolean> = [];
    let isSingle = false;
    let isMaybeSingle = false;
    let orderBy: { col: string; asc: boolean } | null = null;
    let limitN: number | null = null;
    let isDelete = false;
    let updatePatch: any = null;

    const apply = () => {
      let out = rows.filter((r) => filters.every((f) => f(r)));
      if (orderBy) {
        const { col, asc } = orderBy;
        out.sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          if (av === bv) return 0;
          return av > bv ? (asc ? 1 : -1) : asc ? -1 : 1;
        });
      }
      if (limitN !== null) {
        out = out.slice(0, limitN);
      }
      return out;
    };

    const builder: any = {
      select() {
        return builder;
      },
      eq(col: string, val: any) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      neq(col: string, val: any) {
        filters.push((r) => r[col] !== val);
        return builder;
      },
      in(col: string, vals: any[]) {
        const s = new Set(vals);
        filters.push((r) => s.has(r[col]));
        return builder;
      },
      gt(col: string, val: any) {
        filters.push((r) => r[col] > val);
        return builder;
      },
      gte(col: string, val: any) {
        filters.push((r) => r[col] >= val);
        return builder;
      },
      lt(col: string, val: any) {
        filters.push((r) => r[col] < val);
        return builder;
      },
      lte(col: string, val: any) {
        filters.push((r) => r[col] <= val);
        return builder;
      },
      or(expr: string) {
        const parts = expr.split(",").map((p) => p.trim());
        filters.push((r) =>
          parts.some((part) => {
            const [col, op, val] = part.split(".");
            if (op === "eq") return String(r[col]) === val;
            return false;
          }),
        );
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderBy = { col, asc: opts?.ascending !== false };
        return builder;
      },
      range() {
        return builder;
      },
      limit(n: number) {
        limitN = n;
        return builder;
      },
      single() {
        isSingle = true;
        return builder;
      },
      maybeSingle() {
        isMaybeSingle = true;
        return builder;
      },
      insert(payload: any) {
        const items = Array.isArray(payload) ? payload : [payload];
        tables[table] = [...(tables[table] || []), ...items];
        rows = tables[table].map((r) => ({ ...r }));
        return Promise.resolve({ data: items, error: null });
      },
      update(patch: any) {
        updatePatch = patch;
        return builder;
      },
      upsert(payload: any) {
        const items = Array.isArray(payload) ? payload : [payload];
        upsertCalls.push({ table, ids: items.map((i) => i.id) });
        const existing = tables[table] || [];
        const byId = new Map(existing.map((r) => [r.id, r]));
        for (const item of items) {
          byId.set(item.id, { ...(byId.get(item.id) || {}), ...item });
        }
        tables[table] = Array.from(byId.values());
        return Promise.resolve({ data: items, error: null });
      },
      delete() {
        isDelete = true;
        return builder;
      },
      then(resolve: any, reject: any) {
        try {
          if (isDelete) {
            const matched = apply();
            deleteCalls.push({ table, ids: matched.map((m) => m.id) });
            const matchedIds = new Set(matched.map((m) => m.id));
            tables[table] = (tables[table] || []).filter(
              (r) => !matchedIds.has(r.id),
            );
            return Promise.resolve({ data: matched, error: null }).then(
              resolve,
              reject,
            );
          }
          if (updatePatch) {
            const matched = apply();
            const matchedIds = new Set(matched.map((m) => m.id));
            updateCalls.push({
              table,
              ids: matched.map((m) => m.id),
              patch: updatePatch,
            });
            tables[table] = (tables[table] || []).map((r) =>
              matchedIds.has(r.id) ? { ...r, ...updatePatch } : r,
            );
            return Promise.resolve({ data: matched, error: null }).then(
              resolve,
              reject,
            );
          }
          const out = apply();
          if (isSingle || isMaybeSingle) {
            return Promise.resolve({ data: out[0] ?? null, error: null }).then(
              resolve,
              reject,
            );
          }
          return Promise.resolve({ data: out, error: null }).then(
            resolve,
            reject,
          );
        } catch (err) {
          return Promise.reject(err).then(resolve, reject);
        }
      },
    };
    return builder;
  };

  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "owner-1", email: "lawyer@test.sy" } } },
        error: null,
      }),
    },
    from: (table: string) => makeQuery(table),
    rpc: async (fn: string, params: any) => {
      rpcCalls.push({ fn, params });
      if (fn === "atomic_delete_sync_record") {
        deleteCalls.push({
          table: params.p_table_name,
          ids: [params.p_record_id],
        });
        return {
          data: { success: true, deleted: true, logged: true },
          error: null,
        };
      }
      return { data: null, error: null };
    },
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          storageRemoveCalls.push(paths);
          return { data: paths, error: null };
        },
        upload: async (p: string) => {
          storageUploadCalls.push(p);
          return { data: { path: p }, error: null };
        },
        getPublicUrl: () => ({ data: { publicUrl: "https://mock/doc" } }),
      }),
    },
  };

  return {
    client,
    deleteCalls,
    updateCalls,
    upsertCalls,
    storageRemoveCalls,
    storageUploadCalls,
    rpcCalls,
  };
}

test("1. Retention policy is strictly 30 days and delivery check requires >= 2 eligible users", () => {
  assert.equal(CLOUD_DOCUMENT_RETENTION_DAYS, 30);
  assert.equal(CLOUD_DOCUMENT_RETENTION_MS, 30 * 24 * 60 * 60 * 1000);

  const now = Date.now();
  assert.equal(
    isDocumentExpiredForCloud(
      { added_at: new Date(now - 20 * 24 * 60 * 60 * 1000).toISOString() },
      now,
    ),
    false,
  );
  assert.equal(
    isDocumentExpiredForCloud(
      { added_at: new Date(now - 31 * 24 * 60 * 60 * 1000).toISOString() },
      now,
    ),
    true,
  );

  // Single-user office must NOT immediately delete on upload (keeps for 30 days for other devices)
  assert.equal(
    isDocumentDeliveredToAllUsers(["owner-1"], new Set(["owner-1"])),
    false,
  );
  // Multi-user office deletes only when EVERY eligible user has received it
  assert.equal(
    isDocumentDeliveredToAllUsers(["owner-1", "asst-1"], new Set(["owner-1"])),
    false,
  );
  assert.equal(
    isDocumentDeliveredToAllUsers(
      ["owner-1", "asst-1"],
      new Set(["owner-1", "asst-1"]),
    ),
    true,
  );
});

test("2. Multi-user office deletes cloud copy immediately once delivered to ALL eligible users (ignoring ineligible assistants), never touching local/DB rows", async () => {
  resetRecordedDeliveryCache();
  const twoDaysAgoIso = new Date(
    Date.now() - 2 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const docPartial: CaseDocument = {
    id: "doc-partial-del",
    case_id: "case-1",
    user_id: "owner-1",
    name: "بانتظار_المساعد.pdf",
    type: "application/pdf",
    size: 1024,
    added_at: twoDaysAgoIso,
    storage_path: "owner-1/case-1/doc-partial-del.pdf",
    local_state: "synced",
    updated_at: twoDaysAgoIso,
  };

  const docAllDelivered: CaseDocument = {
    id: "doc-all-del",
    case_id: "case-1",
    user_id: "owner-1",
    name: "تم_التسليم_للجميع.pdf",
    type: "application/pdf",
    size: 2048,
    added_at: twoDaysAgoIso,
    storage_path: "owner-1/case-1/doc-all-del.pdf",
    local_state: "synced",
    updated_at: twoDaysAgoIso,
  };

  const tables: Record<string, any[]> = {
    profiles: [
      {
        id: "owner-1",
        full_name: "المحامي",
        role: "lawyer",
        is_approved: true,
        is_active: true,
      },
      {
        id: "asst-1",
        full_name: "مساعد مخول",
        role: "assistant",
        lawyer_id: "owner-1",
        is_approved: true,
        is_active: true,
        permissions: { can_view_documents: true, can_view_cases: true },
      },
      {
        id: "asst-no-docs",
        full_name: "مساعد بلا وثائق",
        role: "assistant",
        lawyer_id: "owner-1",
        is_approved: true,
        is_active: true,
        permissions: { can_view_documents: false, can_view_cases: true },
      },
    ],
    case_documents: [docPartial, docAllDelivered],
    audit_logs: [],
    sync_deletions: [],
  };

  const { client, deleteCalls, storageRemoveCalls } =
    createRetentionMockSupabase(tables);

  // Record delivery for owner on both docs
  await recordDocumentDeliveryReceipt({
    supabase: client,
    officeOwnerId: "owner-1",
    userId: "owner-1",
    docId: "doc-partial-del",
  });
  await recordDocumentDeliveryReceipt({
    supabase: client,
    officeOwnerId: "owner-1",
    userId: "owner-1",
    docId: "doc-all-del",
  });

  // First check: asst-1 hasn't downloaded either -> NOTHING removed from cloud
  let cleared = await cleanup_expired_cloud_documents(client, "owner-1");
  assert.equal(cleared.length, 0);
  assert.equal(storageRemoveCalls.length, 0);

  // Now asst-1 downloads doc-all-del (deduplicated receipt check)
  await recordDocumentDeliveryReceipt({
    supabase: client,
    officeOwnerId: "owner-1",
    userId: "asst-1",
    docId: "doc-all-del",
  });
  await recordDocumentDeliveryReceipt({
    supabase: client,
    officeOwnerId: "owner-1",
    userId: "asst-1",
    docId: "doc-all-del",
  });

  cleared = await cleanup_expired_cloud_documents(client, "owner-1");
  assert.equal(cleared.length, 1);
  assert.equal(cleared[0].id, "doc-all-del");
  assert.deepEqual(storageRemoveCalls, [["owner-1/case-1/doc-all-del.pdf"]]);
  assert.equal(deleteCalls.length, 0);
  assert.equal(tables.sync_deletions.length, 0);
  assert.equal(
    tables.case_documents.find((d) => d.id === "doc-all-del").storage_path,
    "",
  );
  assert.equal(
    tables.case_documents.find((d) => d.id === "doc-partial-del").storage_path,
    "owner-1/case-1/doc-partial-del.pdf",
  );
  // Receipts are written with the expected action & entity_type
  assert.equal(
    tables.audit_logs.filter(
      (l) =>
        l.action === DOC_DELIVERY_AUDIT_ACTION &&
        l.entity_type === DOC_DELIVERY_AUDIT_ENTITY,
    ).length,
    3,
  );
});

test("3. Sync deletes ONLY cloud files older than 30 days (not 20 days), keeps metadata & local copies intact, never writes sync_deletions", async () => {
  resetRuntimeTableCapabilities();
  resetRecordedDeliveryCache();
  const thirtyOneDaysAgoIso = new Date(
    Date.now() - 31 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const twentyDaysAgoIso = new Date(
    Date.now() - 20 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const expiredDoc: CaseDocument = {
    id: "doc-old-31d",
    case_id: "case-1",
    user_id: "owner-1",
    name: "صك_ملكية_قديم.pdf",
    type: "application/pdf",
    size: 2048,
    added_at: thirtyOneDaysAgoIso,
    storage_path: "owner-1/case-1/doc-old-31d.pdf",
    local_state: "synced",
    updated_at: thirtyOneDaysAgoIso,
  };

  const recentDoc: CaseDocument = {
    id: "doc-recent-20d",
    case_id: "case-1",
    user_id: "owner-1",
    name: "مذكرة_حديثة.pdf",
    type: "application/pdf",
    size: 1024,
    added_at: twentyDaysAgoIso,
    storage_path: "owner-1/case-1/doc-recent-20d.pdf",
    local_state: "synced",
    updated_at: twentyDaysAgoIso,
  };

  const tables: Record<string, any[]> = {
    profiles: [
      {
        id: "owner-1",
        full_name: "الأستاذ طارق",
        role: "lawyer",
        is_approved: true,
        is_active: true,
        updated_at: thirtyOneDaysAgoIso,
      },
    ],
    clients: [
      {
        id: "client-1",
        user_id: "owner-1",
        name: "أحمد محمد",
        contact_info: "0911000000",
        updated_at: thirtyOneDaysAgoIso,
      },
    ],
    cases: [
      {
        id: "case-1",
        client_id: "client-1",
        user_id: "owner-1",
        subject: "دعوى تثبيت بيع",
        opponent_name: "خالد",
        fee_agreement: "100000",
        status: "active",
        updated_at: thirtyOneDaysAgoIso,
      },
    ],
    stages: [],
    sessions: [],
    admin_tasks: [],
    appointments: [],
    accounting_entries: [],
    invoices: [],
    invoice_items: [],
    assistants: [],
    case_documents: [expiredDoc, recentDoc],
    site_finances: [],
    audit_logs: [
      // Even though solo owner has a receipt for recentDoc, solo accounts keep docs 30 days
      {
        office_id: "owner-1",
        user_id: "owner-1",
        action: DOC_DELIVERY_AUDIT_ACTION,
        entity_type: DOC_DELIVERY_AUDIT_ENTITY,
        entity_id: "doc-recent-20d",
      },
    ],
    voice_tasks: [],
    voice_task_recipients: [],
    stage_rollovers: [],
    sync_deletions: [],
  };

  const { client, deleteCalls, updateCalls, storageRemoveCalls } =
    createRetentionMockSupabase(tables);

  let syncedResult: AppData | null = null;
  const localData: AppData = {
    clients: [
      {
        id: "client-1",
        name: "أحمد محمد",
        contact_info: "0911000000",
        cases: [
          {
            id: "case-1",
            client_id: "client-1",
            client_name: "أحمد محمد",
            subject: "دعوى تثبيت بيع",
            opponent_name: "خالد",
            fee_agreement: "100000",
            status: "active",
            stages: [],
          },
        ],
      },
    ],
    admin_tasks: [],
    appointments: [],
    accounting_entries: [],
    invoices: [],
    assistants: [],
    documents: [expiredDoc, recentDoc],
    profiles: tables.profiles,
    site_finances: [],
    audit_logs: [],
    voice_tasks: [],
    voice_task_recipients: [],
  };

  const outcome = await executeSmartSyncCycle(
    {
      user: { id: "owner-1", email: "lawyer@test.sy" } as any,
      effectiveUserId: "owner-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: new MemoryCursorStorage(),
      supabaseClient: client,
      onDataSynced: (merged) => {
        syncedResult = merged;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "bidirectional", forceFull: true },
  );

  assert.equal(outcome.result, "completed");
  assert.deepEqual(storageRemoveCalls, [["owner-1/case-1/doc-old-31d.pdf"]]);
  assert.equal(deleteCalls.length, 0);
  assert.equal(tables.sync_deletions.length, 0);
  assert.equal(updateCalls.length, 1);
  assert.deepEqual(updateCalls[0].ids, ["doc-old-31d"]);

  const localDocs = (syncedResult as unknown as AppData).documents;
  assert.equal(localDocs.length, 2);
  assert.equal(localDocs.find((d) => d.id === "doc-old-31d")!.local_state, "synced");
  assert.equal(localDocs.find((d) => d.id === "doc-old-31d")!.storage_path, "");
  assert.equal(
    localDocs.find((d) => d.id === "doc-recent-20d")!.storage_path,
    "owner-1/case-1/doc-recent-20d.pdf",
  );
});

test("4. Expired local document missing on remote is preserved locally and NEVER re-uploaded during full sync", async () => {
  resetRuntimeTableCapabilities();
  const oldIso = new Date(
    Date.now() - 120 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const orphanExpiredDoc: CaseDocument = {
    id: "doc-partial-1",
    case_id: "case-missing-in-partial",
    user_id: "owner-1",
    name: "وكالة_خاصة.pdf",
    type: "application/pdf",
    size: 4096,
    added_at: oldIso,
    storage_path: "",
    local_state: "synced",
    updated_at: oldIso,
  };

  const tables: Record<string, any[]> = {
    profiles: [
      {
        id: "owner-1",
        full_name: "الأستاذ طارق",
        role: "lawyer",
        is_approved: true,
        is_active: true,
        updated_at: oldIso,
      },
    ],
    clients: [],
    cases: [],
    stages: [],
    sessions: [],
    admin_tasks: [],
    appointments: [],
    accounting_entries: [],
    invoices: [],
    invoice_items: [],
    assistants: [],
    case_documents: [],
    site_finances: [],
    audit_logs: [],
    voice_tasks: [],
    voice_task_recipients: [],
    stage_rollovers: [],
    sync_deletions: [],
  };

  const { client, deleteCalls, upsertCalls, storageUploadCalls } =
    createRetentionMockSupabase(tables);

  let syncedResult: AppData | null = null;
  const localData: AppData = {
    clients: [],
    admin_tasks: [],
    appointments: [],
    accounting_entries: [],
    invoices: [],
    assistants: [],
    documents: [orphanExpiredDoc],
    profiles: tables.profiles,
    site_finances: [],
    audit_logs: [],
    voice_tasks: [],
    voice_task_recipients: [],
  };

  await executeSmartSyncCycle(
    {
      user: { id: "owner-1", email: "lawyer@test.sy" } as any,
      effectiveUserId: "owner-1",
      localData,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: new MemoryCursorStorage(),
      supabaseClient: client,
      onDataSynced: (merged) => {
        syncedResult = merged;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "bidirectional", forceFull: true },
  );

  assert.equal(deleteCalls.length, 0);
  assert.equal(storageUploadCalls.length, 0);
  assert.equal(
    upsertCalls.some((c) => c.table === "case_documents"),
    false,
  );
  assert.equal(
    (syncedResult as unknown as AppData).documents.some(
      (d) => d.id === "doc-partial-1",
    ),
    true,
  );
});

test("5. Unauthorized assistant is blocked from deleting case_documents and appointments; authorized assistant succeeds", async () => {
  const assistantProfile = {
    id: "assistant-1",
    full_name: "المساعدة ريم",
    role: "assistant",
    lawyer_id: "owner-1",
    is_approved: true,
    is_active: true,
    permissions: {
      can_view_clients: true,
      can_view_agenda: true,
      can_delete_document: false,
      can_delete_admin_task: false,
    },
  };
  const authorizedAssistant = {
    id: "assistant-2",
    full_name: "المساعد عمر",
    role: "assistant",
    lawyer_id: "owner-1",
    is_approved: true,
    is_active: true,
    permissions: {
      can_view_clients: true,
      can_view_agenda: true,
      can_delete_document: true,
      can_delete_admin_task: true,
    },
  };

  const tables: Record<string, any[]> = {
    profiles: [assistantProfile, authorizedAssistant],
    case_documents: [{ id: "doc-1", user_id: "owner-1", case_id: "case-1" }],
    appointments: [{ id: "apt-1", user_id: "owner-1", title: "موعد" }],
  };

  const { client, rpcCalls } = createRetentionMockSupabase(tables);

  await assert.rejects(
    () =>
      delete_data_from_supabase(
        { case_documents: [{ id: "doc-1" } as any] },
        { id: "assistant-1", email: "assistant@test.sy" } as any,
        "owner-1",
        { supabaseClient: client, knownRequesterProfile: assistantProfile },
      ),
    /ليس لديك صلاحية حذف سجلات جدول case_documents/,
  );

  await assert.rejects(
    () =>
      delete_data_from_supabase(
        { appointments: [{ id: "apt-1" } as any] },
        { id: "assistant-1", email: "assistant@test.sy" } as any,
        "owner-1",
        { supabaseClient: client, knownRequesterProfile: assistantProfile },
      ),
    /ليس لديك صلاحية حذف سجلات جدول appointments/,
  );

  assert.equal(rpcCalls.length, 0);

  const res = await delete_data_from_supabase(
    {
      case_documents: [{ id: "doc-1" } as any],
      appointments: [{ id: "apt-1" } as any],
    },
    { id: "assistant-2", email: "omar@test.sy" } as any,
    "owner-1",
    { supabaseClient: client, knownRequesterProfile: authorizedAssistant },
  );

  assert.equal(rpcCalls.length, 2);
  assert.deepEqual(res.confirmedByTable.case_documents, ["doc-1"]);
  assert.deepEqual(res.confirmedByTable.appointments, ["apt-1"]);
});

test("6. Source verification confirms activity logs hide internal delivery receipts and all manual deletion guards exist", () => {
  const root = process.cwd();
  const useSyncSrc = fs.readFileSync(path.join(root, "hooks/useSync.ts"), "utf8");
  const activitySrc = fs.readFileSync(
    path.join(root, "pages/ActivityLogsPage.tsx"),
    "utf8",
  );
  const adminActivitySrc = fs.readFileSync(
    path.join(root, "pages/AdminActivityLogsPage.tsx"),
    "utf8",
  );
  const modalActivitySrc = fs.readFileSync(
    path.join(root, "components/ActivityLogsModal.tsx"),
    "utf8",
  );
  const useSupabaseSrc = fs.readFileSync(
    path.join(root, "hooks/useSupabaseData.ts"),
    "utf8",
  );

  assert.equal(useSyncSrc.includes("cleanup_expired_documents"), false);
  assert.equal(useSyncSrc.includes("cleanup_expired_cloud_documents"), true);
  assert.equal(activitySrc.includes('"document_delivery"'), true);
  assert.equal(adminActivitySrc.includes('"document_delivery"'), true);
  assert.equal(modalActivitySrc.includes('"document_delivery"'), true);
  assert.equal(
    useSupabaseSrc.includes("if (!current_user_permissions.can_delete_document)"),
    true,
  );
});

test("7. isDocumentPendingCloudUpload ignores document age and selects pending_upload, error, and unexpected incomplete states", () => {
  assert.equal(
    isDocumentPendingCloudUpload({
      id: "old-pending",
      local_state: "pending_upload",
      size: 1024,
    }),
    true,
  );
  assert.equal(
    isDocumentPendingCloudUpload({
      id: "old-error",
      local_state: "error",
      size: 1024,
    }),
    true,
  );
  assert.equal(
    isDocumentPendingCloudUpload({
      id: "unexpected-state",
      local_state: "queued_offline",
      size: 1024,
    }),
    true,
  );
  assert.equal(
    isDocumentPendingCloudUpload({
      id: "already-synced",
      local_state: "synced",
      size: 1024,
    }),
    false,
  );
  assert.equal(
    isDocumentPendingCloudUpload({
      id: "downloading",
      local_state: "downloading",
      size: 1024,
    }),
    false,
  );
  assert.equal(
    isDocumentPendingCloudUpload({
      id: "pending-dl",
      local_state: "pending_download",
      size: 1024,
    }),
    false,
  );
  assert.equal(
    isDocumentPendingCloudUpload(
      {
        id: "excluded-doc",
        local_state: "pending_upload",
        size: 1024,
      },
      new Set(["excluded-doc"]),
    ),
    false,
  );
  assert.equal(
    isDocumentPendingCloudUpload({
      id: "oversized-doc",
      local_state: "pending_upload",
      size: SYNC_CONFIG.MAX_FILE_UPLOAD_SIZE_BYTES + 1,
    }),
    false,
  );
});

test("8. isDocumentExpiredForCloud never marks incomplete local docs expired and measures retention from latest upload/updated timestamp", () => {
  const now = Date.now();
  const ninetyDaysAgoIso = new Date(
    now - 90 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const todayIso = new Date(now - 60 * 1000).toISOString();

  // Un-uploaded or errored local documents are NEVER expired regardless of age
  assert.equal(
    isDocumentExpiredForCloud(
      {
        added_at: ninetyDaysAgoIso,
        updated_at: ninetyDaysAgoIso,
        local_state: "pending_upload",
      },
      now,
    ),
    false,
  );
  assert.equal(
    isDocumentExpiredForCloud(
      {
        added_at: ninetyDaysAgoIso,
        updated_at: ninetyDaysAgoIso,
        local_state: "error",
      },
      now,
    ),
    false,
  );
  assert.equal(
    isDocumentExpiredForCloud(
      {
        added_at: ninetyDaysAgoIso,
        updated_at: ninetyDaysAgoIso,
        local_state: "queued_offline",
      },
      now,
    ),
    false,
  );

  // Old offline doc uploaded today gets a full 30-day cloud retention window
  assert.equal(
    isDocumentExpiredForCloud(
      {
        added_at: ninetyDaysAgoIso,
        updated_at: todayIso,
        local_state: "synced",
      },
      now,
    ),
    false,
  );

  // Previously synced doc whose latest timestamp is >= 30 days ago IS expired for cloud
  assert.equal(
    isDocumentExpiredForCloud(
      {
        added_at: ninetyDaysAgoIso,
        updated_at: ninetyDaysAgoIso,
        local_state: "synced",
      },
      now,
    ),
    true,
  );
});

test("9. diffFlatTableForSync always pushes metadata for newly uploaded >30-day-old docs, keeps incomplete local docs, and skips cleared expired synced docs", () => {
  const sixtyDaysAgoIso = new Date(
    Date.now() - 60 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const todayIso = new Date().toISOString();

  const justUploadedOldDoc: CaseDocument = {
    id: "doc-uploaded-after-60d",
    case_id: "case-1",
    user_id: "owner-1",
    name: "مذكرة_قديمة_مرفوعة.pdf",
    type: "application/pdf",
    size: 2048,
    added_at: sixtyDaysAgoIso,
    updated_at: todayIso,
    storage_path: "owner-1/case-1/doc-uploaded-after-60d.pdf",
    local_state: "synced",
  };

  const stillPendingOldDoc: CaseDocument = {
    id: "doc-still-pending-60d",
    case_id: "case-1",
    user_id: "owner-1",
    name: "مرفق_ينتظر_الرفع.pdf",
    type: "application/pdf",
    size: 1024,
    added_at: sixtyDaysAgoIso,
    updated_at: sixtyDaysAgoIso,
    storage_path: "",
    local_state: "pending_upload",
  };

  const errorOldDoc: CaseDocument = {
    id: "doc-error-60d",
    case_id: "case-1",
    user_id: "owner-1",
    name: "مرفق_فشل_سابقا.pdf",
    type: "application/pdf",
    size: 1024,
    added_at: sixtyDaysAgoIso,
    updated_at: sixtyDaysAgoIso,
    storage_path: "",
    local_state: "error",
  };

  const previouslyCleanedDoc: CaseDocument = {
    id: "doc-cleaned-60d",
    case_id: "case-1",
    user_id: "owner-1",
    name: "مرفق_تم_تنظيفه.pdf",
    type: "application/pdf",
    size: 1024,
    added_at: sixtyDaysAgoIso,
    updated_at: sixtyDaysAgoIso,
    storage_path: "",
    local_state: "synced",
  };

  const diff = diffFlatTableForSync({
    key: "case_documents",
    localItems: [
      justUploadedOldDoc,
      stillPendingOldDoc,
      errorOldDoc,
      previouslyCleanedDoc,
    ],
    remoteItems: [],
    remoteDeletionIdsSet: new Set(),
    uploadedDocIds: ["doc-uploaded-after-60d"],
    syncMode: "full",
  });

  // Newly uploaded >30-day doc MUST be upserted so other office users see & download it
  assert.deepEqual(
    diff.itemsToUpsert.map((d: any) => d.id),
    ["doc-uploaded-after-60d"],
  );
  // All local documents MUST remain intact locally
  assert.equal(diff.mergedItems.length, 4);
  assert.equal(
    diff.mergedItems.find((d: any) => d.id === "doc-still-pending-60d")?.local_state,
    "pending_upload",
  );
  assert.equal(
    diff.mergedItems.find((d: any) => d.id === "doc-error-60d")?.local_state,
    "error",
  );
  assert.equal(
    diff.mergedItems.find((d: any) => d.id === "doc-cleaned-60d")?.storage_path,
    "",
  );
});

test("10. cleanup_expired_cloud_documents respects excludeDocIds and ledger skips pending_upload/error docs", async () => {
  const fortyFiveDaysAgoIso = new Date(
    Date.now() - 45 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const tables: Record<string, any[]> = {
    profiles: [
      {
        id: "owner-1",
        role: "lawyer",
        is_approved: true,
        is_active: true,
      },
    ],
    case_documents: [
      {
        id: "doc-excluded-just-uploaded",
        case_id: "case-1",
        user_id: "owner-1",
        name: "حديث_الرفع.pdf",
        added_at: fortyFiveDaysAgoIso,
        updated_at: fortyFiveDaysAgoIso,
        storage_path: "owner-1/case-1/doc-excluded-just-uploaded.pdf",
        local_state: "synced",
      },
    ],
    audit_logs: [],
    sync_deletions: [],
  };

  const { client, storageRemoveCalls } = createRetentionMockSupabase(tables);
  const cleared = await cleanup_expired_cloud_documents(
    client,
    "owner-1",
    undefined,
    { excludeDocIds: new Set(["doc-excluded-just-uploaded"]) },
  );
  assert.equal(cleared.length, 0);
  assert.equal(storageRemoveCalls.length, 0);
  assert.equal(
    tables.case_documents[0].storage_path,
    "owner-1/case-1/doc-excluded-just-uploaded.pdf",
  );

  // Synced cursor ledger must skip both pending_upload and error documents
  const ledgerEntries = buildSyncedLedgerEntriesForTable(
    "case_documents",
    [
      {
        id: "doc-pending",
        case_id: "case-1",
        name: "p.pdf",
        local_state: "pending_upload",
        storage_path: "",
      },
      {
        id: "doc-error",
        case_id: "case-1",
        name: "e.pdf",
        local_state: "error",
        storage_path: "",
      },
      {
        id: "doc-ok",
        case_id: "case-1",
        name: "o.pdf",
        local_state: "synced",
        storage_path: "owner-1/case-1/doc-ok.pdf",
      },
    ],
    {},
  );
  assert.deepEqual(Object.keys(ledgerEntries), ["case_documents:doc-ok"]);
});

test("11. Source verification confirms no 30-day upload block remains and version is 22-12-2026", () => {
  const root = process.cwd();
  const useSyncSrc = fs.readFileSync(path.join(root, "hooks/useSync.ts"), "utf8");
  const useSupabaseSrc = fs.readFileSync(
    path.join(root, "hooks/useSupabaseData.ts"),
    "utf8",
  );
  const versionJson = JSON.parse(
    fs.readFileSync(path.join(root, "public/version.json"), "utf8"),
  );
  const landingSrc = fs.readFileSync(
    path.join(root, "pages/LandingPage.tsx"),
    "utf8",
  );
  const loginSrc = fs.readFileSync(
    path.join(root, "pages/LoginPage.tsx"),
    "utf8",
  );
  const settingsSrc = fs.readFileSync(
    path.join(root, "pages/SettingsPage.tsx"),
    "utf8",
  );
  const adminSrc = fs.readFileSync(
    path.join(root, "pages/AdminDashboard.tsx"),
    "utf8",
  );

  // Sync uses isDocumentPendingCloudUpload everywhere instead of age gating or only pending_upload
  assert.equal(useSyncSrc.includes("isDocumentPendingCloudUpload(d,"), true);
  assert.equal(useSupabaseSrc.includes("isDocumentPendingCloudUpload(d)"), true);
  assert.equal(useSyncSrc.includes("excludeDocIds: new Set(uploaded_doc_ids)"), true);
  assert.equal(
    useSyncSrc.includes("upsert: true"),
    true,
  );
  assert.equal(
    useSyncSrc.includes("storageBucket.list(verifyFolder"),
    true,
  );

  // Version bumped to 22-12-2026 across all active version locations
  assert.equal(versionJson.version, "22-12-2026");
  assert.equal(useSupabaseSrc.includes('APP_VERSION = "22-12-2026"'), true);
  assert.equal(landingSrc.includes("22-12-2026"), true);
  assert.equal(loginSrc.includes("22-12-2026"), true);
  assert.equal(settingsSrc.includes("22-12-2026"), true);
  assert.equal(adminSrc.includes("22-12-2026"), true);
});

